// Steam check (docs/MVP.md, Steam): run by hand on a local machine. One call
// for Counter-Strike 2 (730) prints the HTTP status and the answer's field
// names; then every curated game is counted once (a wrong app id shows as no
// count or a tiny one), and the day's stored cards are matched against the
// list as the cycle would. Writes nothing.
// `npm run steam:check [-- 2026-12-03]`

import { pathToFileURL } from 'node:url';
import { createSteamClient, takeSnapshot } from '../src/lib/sources/steam/adapter.ts';
import { composeSteamLine, matchGame } from '../src/lib/sources/steam/compose.ts';
import { readSteamConfig } from '../src/lib/sources/steam/config.ts';
import { STEAM_GAMES } from '../src/lib/sources/steam/seed.ts';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());

/** Why this run must not happen here, or null. */
export function refusal(env) {
  if (env.NODE_ENV === 'production') return 'NODE_ENV is production';
  if (env.CI || env.GITHUB_ACTIONS) return 'this looks like CI';
  return null;
}

async function main() {
  const refused = refusal(process.env);
  if (refused) throw new Error(`Not running: ${refused}.`);
  const date = process.argv[2] ?? today();
  const config = readSteamConfig({ ...process.env, SOURCE_STEAM_ENABLED: 'true', VERCEL_ENV: '' });

  const response = await fetch(`${config.base}/ISteamUserStats/GetNumberOfCurrentPlayers/v1/?appid=730`, { headers: { accept: 'application/json' } });
  const body = await response.json().catch(() => ({}));
  console.log(`HTTP ${response.status}. Answer fields: ${Object.keys(body).join(', ')}; response fields: ${Object.keys(body.response ?? {}).join(', ')}`);

  const run = await takeSnapshot(STEAM_GAMES, createSteamClient({ config, fetch }), { at: new Date(), watchlistMax: config.watchlistMax });
  console.log(`\nCounts at ${run.rows[0]?.snapshot_hour_wib ?? '?'}:00 WIB:`);
  for (const game of STEAM_GAMES) {
    const row = run.rows.find((r) => r.appid === game.appid);
    console.log(`  ${String(game.appid).padStart(8)}  ${game.name}: ${row ? row.current_players.toLocaleString('id-ID') : run.skipped.includes(game.appid) ? 'no count (check the app id)' : 'failed'}`);
  }
  if (run.stopped) console.log(`Stopped early: ${run.stopped}`);

  if (!process.env.SUPABASE_SECRET_KEY) return console.log('\nSUPABASE_SECRET_KEY is not set, so no cards were matched.');
  const { createClient } = await import('@supabase/supabase-js');
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: cards, error } = await admin.from('insights').select('signal, tags, brand_categories, verdict').eq('cycle_date', date).order('position');
  if (error) throw new Error(`reading the cards failed (${error.code})`);
  const candidates = cards.filter((card) => (card.brand_categories ?? []).some((c) => c === 'entertainment' || c === 'technology'));
  console.log(`\n${date}: ${cards.length} cards stored, ${candidates.length} Entertainment or Technology`);
  let matched = 0;
  for (const card of candidates) {
    const game = matchGame({ tags: card.tags, signal: card.signal }, STEAM_GAMES, config.minNameLength);
    if (!game) continue;
    matched++;
    const row = run.rows.find((r) => r.appid === game.appid);
    console.log(`\n[${card.verdict}] ${card.signal.slice(0, 100)}\n   → ${row ? composeSteamLine(game, { ...row, fetched_at: '' }, null) : `${game.name} (no count now)`}`);
  }
  console.log(`\n${matched} of ${candidates.length} cards would get a Steam line.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`Steam check failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exit(1);
  });
}
