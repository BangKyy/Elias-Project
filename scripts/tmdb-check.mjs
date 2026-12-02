// TMDB check (docs/MVP.md, TMDB): run by hand on a local machine. Reads the
// four weekly trending lists Elias uses, prints how many places each has and
// the field names of the first one (names only, never values or the token),
// then the day's stored cards matched against them exactly as the cycle
// would, with the line a card would get. Writes nothing.
// `npm run tmdb:check [-- 2026-12-02]`

import { pathToFileURL } from 'node:url';
import { createTmdbClient, fetchSnapshot } from '../src/lib/sources/tmdb/adapter.ts';
import { composeTmdbLine, daysBefore, matchTitle } from '../src/lib/sources/tmdb/compose.ts';
import { readTmdbConfig } from '../src/lib/sources/tmdb/config.ts';

const BASE = 'https://api.themoviedb.org/3';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());

/** Why this run must not happen here, or null. */
export function refusal(env) {
  if (env.NODE_ENV === 'production') return 'NODE_ENV is production';
  if (env.CI || env.GITHUB_ACTIONS) return 'this looks like CI';
  if (!env.TMDB_ACCESS_TOKEN?.trim()) return 'TMDB_ACCESS_TOKEN is empty in .env.local';
  return null;
}

async function main() {
  const refused = refusal(process.env);
  if (refused) throw new Error(`Not running: ${refused}.`);
  const date = process.argv[2] ?? today();
  // Asked for by hand on a local machine, so it runs whatever the flag says
  const config = readTmdbConfig({ ...process.env, SOURCE_TMDB_ENABLED: 'true', VERCEL_ENV: '' });

  // The raw answer once, for its field names (checks the parser's assumptions)
  const response = await fetch(`${BASE}/trending/movie/week?language=id-ID`, {
    headers: { Authorization: `Bearer ${config.token}`, accept: 'application/json' },
  });
  if (!response.ok) throw new Error(`TMDB answered HTTP ${response.status}${response.status === 401 ? ': check TMDB_ACCESS_TOKEN (the API Read Access Token, not the API Key)' : ''}`);
  const body = await response.json();
  console.log(`Answer fields: ${Object.keys(body).join(', ')}`);
  console.log(`Film fields: ${Object.keys(body.results?.[0] ?? {}).join(', ')}`);

  const client = createTmdbClient({ config, fetch });
  const tvRaw = await fetch(`${BASE}/trending/tv/week?language=id-ID`, { headers: { Authorization: `Bearer ${config.token}`, accept: 'application/json' } });
  console.log(`Series fields: ${Object.keys((await tvRaw.json()).results?.[0] ?? {}).join(', ')}`);

  const rows = await fetchSnapshot(client);
  const fetchedAt = new Date().toISOString();
  const current = rows.map((row) => ({ ...row, snapshot_date: date, fetched_at: fetchedAt }));
  for (const type of ['movie', 'tv']) {
    const places = current.filter((row) => row.media_type === type);
    console.log(`\n${type === 'movie' ? 'Films' : 'Series'}: ${places.length} places kept`);
    for (const row of places.slice(0, 10)) console.log(`  ${row.rank}. ${row.title}${row.title_en && row.title_en !== row.title ? ` / ${row.title_en}` : ''} (${row.release_date ?? 'no date'})`);
  }

  if (!process.env.SUPABASE_SECRET_KEY) return console.log('\nSUPABASE_SECRET_KEY is not set, so no cards were matched.');
  const { createClient } = await import('@supabase/supabase-js');
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: cards, error } = await admin.from('insights').select('signal, tags, brand_categories, verdict').eq('cycle_date', date).order('position');
  if (error) throw new Error(`reading the cards failed (${error.code})`);
  // Last week's stored places, when the migration is applied and Elias kept them
  const { data: stored } = await admin.rpc('tmdb_read', { p_dates: [daysBefore(date, 7)] });
  const previous = Array.isArray(stored) ? stored : [];

  const entertainment = cards.filter((card) => (card.brand_categories ?? []).includes('entertainment'));
  console.log(`\n${date}: ${cards.length} cards stored, ${entertainment.length} Entertainment`);
  let matched = 0;
  for (const card of entertainment) {
    const row = matchTitle({ tags: card.tags, signal: card.signal }, current, date);
    console.log(`\n[${card.verdict}] ${card.signal.slice(0, 100)}\n   tags: ${card.tags.join(', ')}`);
    if (!row) continue;
    matched++;
    const before = previous.find((old) => old.media_type === row.media_type && old.tmdb_id === row.tmdb_id);
    console.log(`   → ${composeTmdbLine(row, before?.rank ?? null)}`);
  }
  console.log(`\n${matched} of ${entertainment.length} Entertainment cards would get a TMDB line.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`TMDB check failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exit(1);
  });
}
