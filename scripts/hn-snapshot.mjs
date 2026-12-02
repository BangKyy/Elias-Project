// Hacker News snapshot (docs/MVP.md, Hacker News): the front page and each
// watchlist topic's story counts (src/lib/sources/hn/watchlist.ts), stored in
// source_hn every 6 hours by GitHub Actions (.github/workflows/hn-snapshot.yml);
// the app only reads what it stored. While SOURCE_HN_ENABLED isn't "true" the
// run sends no request. A 429 stops the run and keeps nothing.
// Env: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, SOURCE_HN_ENABLED;
// optional HN_FIREBASE_BASE, HN_ALGOLIA_BASE, HN_USER_AGENT, HN_TOP_LIMIT,
// HN_CONCURRENCY, HN_MIN_POINTS, HN_TIMEOUT_MS, HN_RETENTION_DAYS.
// `npm run hn:snapshot [-- --dry-run | --purge]` (--dry-run prints counts
// without storing, --purge only empties both tables: purgeHn)

import { pathToFileURL } from 'node:url';
import { takeSnapshot } from '../src/lib/sources/hn/adapter.ts';
import { readHnConfig } from '../src/lib/sources/hn/config.ts';
import { HN_TOPICS } from '../src/lib/sources/hn/watchlist.ts';

/** Takes and stores one snapshot; returns the exit code. */
export async function run({ env, fetch: fetchImpl, store, log = console, now = Date.now(), dryRun = false }) {
  const config = readHnConfig(env);
  if (!config.enabled) {
    log.log('Hacker News: SOURCE_HN_ENABLED is not true, nothing fetched');
    return 0;
  }
  const snapshot = await takeSnapshot(HN_TOPICS, { config, fetch: fetchImpl, now });
  if (snapshot.stopped) {
    log.error('Hacker News: rate limited (429), the run stopped and nothing was kept');
    return 1;
  }
  log.log(`${snapshot.stories.length} front-page stories; topics: ${snapshot.counts.map((c) => `${c.topic_id} ${c.recent}/${c.previous}`).join(', ')}`);
  if (snapshot.failedTopics.length) log.error(`Topic counts failed: ${snapshot.failedTopics.join(', ')}`);
  if (!dryRun) {
    await store(snapshot.stories, snapshot.counts, config.retentionDays);
    log.log('Stored');
  }
  return 0;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const purgeOnly = process.argv.includes('--purge');
  let admin = null;
  if (!dryRun) {
    const { createClient } = await import('@supabase/supabase-js');
    const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SECRET_KEY;
    if (!base || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY are needed to store or purge the snapshot');
    admin = createClient(base, key, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  if (purgeOnly) {
    const { error } = await admin.rpc('hn_purge_all');
    if (error) throw new Error(`purging failed: ${error.message}`);
    console.log('Both tables emptied');
    return process.exit(0);
  }
  const store = async (stories, counts, keepDays) => {
    const { error } = await admin.rpc('hn_store_snapshot', { p_stories: stories, p_counts: counts, p_keep_days: keepDays });
    if (error) throw new Error(`storing the snapshot failed: ${error.message}`);
  };
  process.exit(await run({ env: process.env, fetch, store, dryRun }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`Hacker News snapshot failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exit(1);
  });
}
