// CoinMarketCap daily ingest (docs/MVP.md, CoinMarketCap): one listings
// request at 04:30 WIB (Supabase pg_cron starts .github/workflows/cmc-ingest.yml),
// stored in cmc_derived with Elias's own top-100 aggregate and a fetch_run
// row. The app only reads what it stored. While SOURCE_CMC_ENABLED isn't
// "true" a run sends no request. Alerts (src/lib/sources/cmc/adapter.ts
// runCmcIngest) are `::error` annotations and a failed run, which GitHub
// emails to the owner; they carry the kind and counts only.
// Env: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, SOURCE_CMC_ENABLED,
// CMC_API_KEY (secret), CMC_LICENSE_REF; optional CMC_API_BASE, CMC_MAX_RPM,
// CMC_TOP_N, CMC_SNAPSHOT_RETENTION_DAYS, CMC_SNAPSHOT_MAX_AGE_DAYS,
// CMC_MONTHLY_CREDIT_CAP.

import { pathToFileURL } from 'node:url';
import { alertLine, runCmcIngest } from '../src/lib/sources/cmc/adapter.ts';
import { readCmcConfig } from '../src/lib/sources/cmc/config.ts';

/** The cmc_derived calls a run makes, through the project's secret key */
export async function supabaseStore(env) {
  const { createClient } = await import('@supabase/supabase-js');
  const base = env.NEXT_PUBLIC_SUPABASE_URL;
  const key = env.SUPABASE_SECRET_KEY;
  if (!base || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY are needed');
  const admin = createClient(base, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const call = async (fn, args) => {
    const { data, error } = await admin.rpc(fn, args);
    if (error) throw new Error(`${fn} failed: ${error.message}`);
    return data;
  };
  return {
    state: async (environment, monthStart) => {
      const data = (await call('cmc_job_state', { p_environment: environment, p_month_start: monthStart })) ?? {};
      return { monthCredits: Number(data.monthCredits ?? 0), recent: data.recent ?? [], lastSuccessAt: data.lastSuccessAt ?? null };
    },
    saveSnapshot: (date, assets, aggregate, keepDays) => call('cmc_store_snapshot', { p_date: date, p_assets: assets, p_aggregate: aggregate, p_keep_days: keepDays }),
    recordRun: (row) => call('cmc_record_run', { p_run: row }),
    verify: (environment, monthStart) => call('cmc_verify', { p_environment: environment, p_month_start: monthStart }),
    readContext: () => call('cmc_read_context', {}),
  };
}

/** Runs one ingest; returns the exit code (1 when anything alerted). Never prints a value, body, header or the key. */
export async function run({ env, fetch: fetchImpl, store, log = console }) {
  const config = readCmcConfig(env);
  const result = await runCmcIngest({
    config,
    apiKey: env.CMC_API_KEY ?? '',
    fetch: fetchImpl,
    state: store.state,
    saveSnapshot: store.saveSnapshot,
    recordRun: store.recordRun,
    alert: (alert) => log.error(alertLine(alert)),
    log,
  });
  log.log(
    `CoinMarketCap run: status ${result.status}, snapshot ${result.snapshotDate ?? 'none'}, assets stored ${result.assetsStored}, aggregate ${result.aggregateComputed ? 'computed' : 'not computed'}, credit_count ${result.creditCount ?? 'none'}`,
  );
  return result.alerts.length ? 1 : 0;
}

async function main() {
  const config = readCmcConfig(process.env);
  // Off: no request and no database call at all
  if (!config.enabled) {
    console.log('CoinMarketCap: SOURCE_CMC_ENABLED is not true, nothing fetched');
    process.exit(0);
  }
  const store = await supabaseStore(process.env);
  process.exit(await run({ env: process.env, fetch, store }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`CoinMarketCap ingest failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exit(1);
  });
}
