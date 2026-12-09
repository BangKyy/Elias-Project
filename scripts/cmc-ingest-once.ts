// Runs the CoinMarketCap ingest once, by hand, on a person's machine
// (docs/runbooks/cmc-enable.md). Refuses in production, in CI, with the flag
// off, with an empty CMC_LICENSE_REF or an empty key. Prints only the
// snapshot date, assets stored, whether the aggregate was computed, the run
// status and status.credit_count: never a value, a body, a header or the key.
// Uses one credit-bearing request of the shared Basic quota, counted under
// environment "local". Claude Code never runs this.
// `npm run cmc:ingest-once`

import { pathToFileURL } from 'node:url';
import { alertLine, runCmcIngest } from '../src/lib/sources/cmc/adapter.ts';
import { readCmcConfig } from '../src/lib/sources/cmc/config.ts';

/** Why this script must not run here, or null */
export function ingestOnceRefusal(env: Record<string, string | undefined>): string | null {
  if (env.NODE_ENV === 'production') return 'refused: NODE_ENV=production (production only ingests through the scheduled job)';
  if (env.CI || env.GITHUB_ACTIONS) return 'refused: CI detected';
  if (env.SOURCE_CMC_ENABLED !== 'true') return 'refused: SOURCE_CMC_ENABLED is not true';
  if (!env.CMC_LICENSE_REF?.trim()) return 'refused: CMC_LICENSE_REF is empty';
  if (!env.CMC_API_KEY?.trim()) return 'refused: CMC_API_KEY is empty';
  return null;
}

async function main() {
  const refusal = ingestOnceRefusal(process.env);
  if (refusal) {
    console.error(refusal);
    process.exit(1);
  }
  const { supabaseStore } = await import('./cmc-job.mjs');
  const store = await supabaseStore(process.env);
  const result = await runCmcIngest({
    config: readCmcConfig(process.env),
    apiKey: process.env.CMC_API_KEY ?? '',
    fetch,
    state: store.state,
    saveSnapshot: store.saveSnapshot,
    recordRun: store.recordRun,
    alert: (alert) => console.error(alertLine(alert)),
    log: { log: () => {}, warn: () => {} },
  });
  console.log(`snapshot date: ${result.snapshotDate ?? 'none'}`);
  console.log(`assets stored: ${result.assetsStored}`);
  console.log(`aggregate computed: ${result.aggregateComputed ? 'yes' : 'no'}`);
  console.log(`run status: ${result.status}`);
  console.log(`status.credit_count: ${result.creditCount ?? 'none'}`);
  process.exit(result.status === 'ok' ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`CoinMarketCap ingest failed: ${error instanceof Error ? error.name : 'unknown error'}`);
    process.exit(1);
  });
}
