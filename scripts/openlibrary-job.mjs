// Open Library jobs (docs/MVP.md, Open Library), one at a time, never inside a
// web route or a user request:
//   availability  works per curated Arts topic, global and Indonesian-edition,
//                 for topics older than OPENLIBRARY_REFRESH_INTERVAL_DAYS
//   trend         works rising and active per topic and scope, one snapshot;
//                 also deletes snapshots and run_log rows past retention
// Each run writes one run_log row; any outcome but "ok" (and a 30-day volume
// over OPENLIBRARY_RUN_ALERT_MONTHLY_REQUESTS) alerts: an error annotation and
// a non-zero exit, which GitHub emails to the repository owner.
// Scheduled runs (.github/workflows/openlibrary-*.yml) do nothing while
// SOURCE_OPENLIBRARY_ENABLED isn't "true". A manual run (--manual, which the
// workflows pass on workflow_dispatch) runs anyway, for calibration.
// Env: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY; optional
// SOURCE_OPENLIBRARY_ENABLED, OPENLIBRARY_* (src/lib/sources/openlibrary/config.ts).
// `npm run openlibrary:availability [-- --manual]`, `npm run openlibrary:trend [-- --manual]`,
// `npm run openlibrary:trend -- --purge` (empties both count tables: purgeOpenLibrary)

import { pathToFileURL } from 'node:url';
import { purgeOpenLibrary, runAvailabilityJob, runTrendJob } from '../src/lib/sources/openlibrary/adapter.ts';
import { readOpenLibraryConfig } from '../src/lib/sources/openlibrary/config.ts';
import { OPENLIBRARY_TOPICS } from '../src/lib/sources/openlibrary/topics.ts';

/** Runs one job; returns the exit code. */
export async function run({ job, env, manual = false, fetch: fetchImpl, store, log = console, now, sleep, throttle, alert, topics = OPENLIBRARY_TOPICS }) {
  if (job !== 'availability' && job !== 'trend') {
    log.error('Open Library: name the job, availability or trend');
    return 1;
  }
  const config = readOpenLibraryConfig(env);
  if (!config.enabled && !manual) {
    log.log(`Open Library ${job}: SOURCE_OPENLIBRARY_ENABLED is not true, nothing fetched (run it with --manual to calibrate)`);
    return 0;
  }
  const deps = { topics, config, store, fetch: fetchImpl, log, now, sleep, throttle, alert };
  const result = job === 'availability' ? await runAvailabilityJob(deps) : await runTrendJob(deps);
  log.log(`Open Library ${job}: ${result.outcome}; ${result.requests} requests (${JSON.stringify(result.status_counts)}); ${result.stored} rows stored`);
  return result.outcome === 'ok' ? 0 : 1;
}

/** The job store on Supabase, through the openlibrary_* functions (service role only). */
export function supabaseStore(admin) {
  const call = async (name, args, what) => {
    const { data, error } = await admin.rpc(name, args);
    if (error) throw new Error(`${what} failed: ${error.message}`);
    return data;
  };
  return {
    availabilityRefreshedAt: async () => {
      const data = await call('openlibrary_read', { p_topic_ids: null }, 'reading the counts');
      const oldest = {};
      for (const row of data?.availability ?? []) {
        if (!oldest[row.topic_id] || row.refreshed_at < oldest[row.topic_id]) oldest[row.topic_id] = row.refreshed_at;
      }
      // A topic with one scope missing is due
      for (const id of Object.keys(oldest)) {
        if ((data.availability ?? []).filter((row) => row.topic_id === id).length < 2) delete oldest[id];
      }
      return oldest;
    },
    upsertAvailability: (rows) => call('openlibrary_upsert_availability', { p_rows: rows }, 'storing availability'),
    insertTrend: (rows) => call('openlibrary_insert_trend', { p_rows: rows }, 'storing the snapshot'),
    cleanup: (days) => call('openlibrary_cleanup', { p_trend_days: days }, 'retention'),
    logRun: (row) => call('openlibrary_log_run', { p_row: row }, 'writing run_log'),
    requests30d: async () => Number(await call('openlibrary_requests_30d', {}, 'reading the request volume')) || 0,
    purge: () => call('openlibrary_purge_all', {}, 'purging'),
  };
}

async function main() {
  const { createClient } = await import('@supabase/supabase-js');
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!base || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY are needed');
  const admin = createClient(base, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const store = supabaseStore(admin);
  if (process.argv.includes('--purge')) {
    await purgeOpenLibrary(store);
    console.log('Open Library counts emptied');
    return process.exit(0);
  }
  const job = process.argv.slice(2).find((arg) => !arg.startsWith('--'));
  process.exit(await run({ job, env: process.env, manual: process.argv.includes('--manual'), fetch, store }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`Open Library job failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exit(1);
  });
}
