// OpenAlex refresh (docs/MVP.md, OpenAlex): the four counts of each curated
// topic that is due (src/lib/sources/openalex/topics.ts), stored in
// openalex_derived.topic_stats. Runs daily in GitHub Actions
// (.github/workflows/openalex-refresh.yml); only topics older than
// OPENALEX_REFRESH_INTERVAL_DAYS are counted, so a run cut short by the
// budget or pacing resumes on the next one. The app only reads what it
// stored. While SOURCE_OPENALEX_ENABLED isn't "true" the run sends no request
// at all, not even to /rate-limit. A refused key fails the job, which emails
// the owner.
// Env: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, SOURCE_OPENALEX_ENABLED,
// OPENALEX_API_KEY (secret); optional OPENALEX_API_BASE, OPENALEX_MAX_RPS,
// OPENALEX_BUDGET_FLOOR_USD, OPENALEX_REFRESH_INTERVAL_DAYS.
// `npm run openalex:refresh [-- --purge]` (--purge only empties the table: purgeOpenAlex)

import { pathToFileURL } from 'node:url';
import { createOpenAlexClient, refreshTopics } from '../src/lib/sources/openalex/adapter.ts';
import { readOpenAlexConfig } from '../src/lib/sources/openalex/config.ts';
import { OPENALEX_TOPICS } from '../src/lib/sources/openalex/topics.ts';

/** Runs one refresh; returns the exit code. */
export async function run({ env, fetch: fetchImpl, store, log = console, now = Date.now(), sleep }) {
  const config = readOpenAlexConfig(env);
  if (!config.enabled) {
    log.log('OpenAlex: SOURCE_OPENALEX_ENABLED is not true, nothing fetched');
    return 0;
  }
  if (!config.key) {
    log.error('OpenAlex: OPENALEX_API_KEY is empty, nothing fetched');
    return 1;
  }
  const client = createOpenAlexClient({ config, fetch: fetchImpl, sleep });
  try {
    const result = await refreshTopics(OPENALEX_TOPICS, { client, store, config, now, log });
    log.log(`OpenAlex: ${result.refreshed.length} refreshed, ${result.failed.length} failed${result.stopped ? `, stopped (${result.stopped})` : ''}; ${client.calls()} requests`);
    return result.failed.length && !result.refreshed.length ? 1 : 0;
  } catch (error) {
    // Only the error's own message: it never holds the key, a URL or a header
    log.error(`OpenAlex: ${error instanceof Error ? error.message : 'unknown error'}`);
    return 1;
  }
}

async function main() {
  const { createClient } = await import('@supabase/supabase-js');
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!base || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY are needed');
  const admin = createClient(base, key, { auth: { persistSession: false, autoRefreshToken: false } });
  if (process.argv.includes('--purge')) {
    const { error } = await admin.rpc('openalex_purge_all');
    if (error) throw new Error(`purging failed: ${error.message}`);
    console.log('OpenAlex counts emptied');
    return process.exit(0);
  }
  const store = {
    refreshedAt: async () => {
      const { data, error } = await admin.rpc('openalex_read', { p_topic_ids: null });
      if (error) throw new Error(`reading the counts failed: ${error.message}`);
      return Object.fromEntries((data ?? []).map((row) => [row.topic_id, row.refreshed_at]));
    },
    upsert: async (row) => {
      const { error } = await admin.rpc('openalex_upsert_topic', { p_row: row });
      if (error) throw new Error(`storing ${row.topic_id} failed: ${error.message}`);
    },
  };
  process.exit(await run({ env: process.env, fetch, store }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`OpenAlex refresh failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exit(1);
  });
}
