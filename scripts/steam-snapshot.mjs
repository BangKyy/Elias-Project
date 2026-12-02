// Steam daily snapshot (docs/MVP.md, Steam): counts the concurrent players of
// each curated game (src/lib/sources/steam/seed.ts) once, at 20:00 WIB
// (the workflow's schedule), and stores them in steam_derived.player_snapshot.
// Runs in GitHub Actions (.github/workflows/steam-snapshot.yml); the app only
// reads what it stored. The endpoint needs no key, so none is sent. While the
// source isn't usable the run sends no request at all. A 429 stops the run; a
// 403 stops it and fails the job, which emails the owner (the operator alert).
// Env: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY, SOURCE_STEAM_ENABLED,
// STEAM_TERMS_ACK_REF; optional STEAM_API_BASE, STEAM_MAX_RPS,
// STEAM_WATCHLIST_MAX, STEAM_SNAPSHOT_RETENTION_DAYS.
// `npm run steam:snapshot [-- --dry-run]` (--dry-run counts and prints without storing)

import { pathToFileURL } from 'node:url';
import { createSteamClient, takeSnapshot } from '../src/lib/sources/steam/adapter.ts';
import { readSteamConfig } from '../src/lib/sources/steam/config.ts';
import { STEAM_GAMES } from '../src/lib/sources/steam/seed.ts';

/** Takes and stores one snapshot; returns the exit code. */
export async function run({ env, fetch: fetchImpl, store, log = console, at = new Date(), dryRun = false, sleep }) {
  const config = readSteamConfig(env);
  if (!config.usable) {
    log.log(config.enabled ? `Steam: not run, ${config.problems.join('; ')}` : 'Steam: SOURCE_STEAM_ENABLED is not true, nothing fetched');
    return 0;
  }
  const client = createSteamClient({ config, fetch: fetchImpl, sleep });
  const result = await takeSnapshot(STEAM_GAMES, client, { at, watchlistMax: config.watchlistMax });
  const names = new Map(STEAM_GAMES.map((game) => [game.appid, game.name]));
  for (const row of result.rows) log.log(`${row.snapshot_date} ${row.snapshot_hour_wib}:00 WIB  ${names.get(row.appid)}: ${row.current_players}`);
  if (result.skipped.length) log.log(`No count from Steam (skipped): ${result.skipped.map((id) => names.get(id)).join(', ')}`);
  if (result.failed.length) log.error(`Failed after retries: ${result.failed.map((id) => names.get(id)).join(', ')}`);

  if (!dryRun && result.rows.length) {
    await store(result.rows, config.retentionDays);
    log.log(`Stored ${result.rows.length} counts`);
  }
  if (result.stopped === 'forbidden') {
    log.error('Steam: source unavailable, operator action needed', JSON.stringify({ event: 'steam_source_unavailable', reason: 'HTTP 403' }));
    return 1;
  }
  if (result.stopped === 'rate_limited') log.error('Steam: rate limited (429), the run stopped early');
  return result.rows.length || !STEAM_GAMES.length ? 0 : 1;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  let store = async () => {};
  if (!dryRun) {
    const { createClient } = await import('@supabase/supabase-js');
    const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SECRET_KEY;
    if (!base || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY are needed to store the snapshot');
    const admin = createClient(base, key, { auth: { persistSession: false, autoRefreshToken: false } });
    store = async (rows, keepDays) => {
      const { error } = await admin.rpc('steam_store_snapshot', { p_rows: rows, p_keep_days: keepDays });
      if (error) throw new Error(`storing the snapshot failed: ${error.message}`);
    };
  }
  process.exit(await run({ env: process.env, fetch, store, dryRun }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`Steam snapshot failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exit(1);
  });
}
