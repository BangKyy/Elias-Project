// Steam checks before SOURCE_STEAM_ENABLED (docs/MVP.md checklist), on
// fixtures only: no request ever leaves for Steam. Off means no request; a
// deployment without the risk decision stays off; only app ids, dates and
// counts are kept; games match exactly; "naik"/"turun" only from two of
// Elias's snapshots seven days apart at the same hour; failures never stop
// the cycle. `npm run test:steam`
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { test } from 'node:test';
import { createSteamClient, parsePlayers, takeSnapshot, wibStamp } from '../src/lib/sources/steam/adapter.ts';
import { collectSteamContext, composeSteamLine, matchGame, normalizeName } from '../src/lib/sources/steam/compose.ts';
import { readSteamConfig, STEAM_ATTRIBUTION } from '../src/lib/sources/steam/config.ts';
import { STEAM_GAMES } from '../src/lib/sources/steam/seed.ts';
import { refusal } from './steam-check.mjs';
import { run } from './steam-snapshot.mjs';

const root = join(import.meta.dirname, '..');
const read = (path) => readFileSync(join(root, path), 'utf8');
const TODAY = '2026-12-03';

// Shaped like the Steamworks GetNumberOfCurrentPlayers answers
const ok = (count) => ({ response: { player_count: count, result: 1 } });
const noData = { response: { result: 42 } };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeFetch(answer = () => json(200, ok(1000))) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    return answer(url, calls.length);
  };
  return { fn, calls };
}

const env = (extra = {}) => ({ SOURCE_STEAM_ENABLED: 'true', ...extra });
const quiet = { log: () => {}, error: () => {}, warn: () => {} };
const noSleep = async () => {};
const game = (appid, name, names) => ({ appid, name, names });
const dota = STEAM_GAMES.find((g) => g.appid === 570);
const row = (date, hour, players, appid = 570) => ({ snapshot_date: date, snapshot_hour_wib: hour, appid, current_players: players, fetched_at: `${date}T13:00:00Z` });
const gameTrend = (tags, signal = 'Turnamen ramai ditonton', categories = ['entertainment']) => ({ tags, signal, brandCategories: categories });

async function collect(trends, rows, extra = {}) {
  const config = readSteamConfig(env(extra.env));
  return collectSteamContext(trends, {
    usable: config.usable,
    games: STEAM_GAMES,
    minNameLength: config.minNameLength,
    today: extra.today ?? TODAY,
    log: quiet,
    read: extra.read ?? (async (appids, since) => rows.filter((r) => appids.includes(r.appid) && r.snapshot_date >= since)),
  });
}

test('flag off: the job sends no request and cards get no line', async () => {
  const fetch = fakeFetch();
  const stored = [];
  const code = await run({ env: {}, fetch: fetch.fn, store: async (rows) => stored.push(rows), log: quiet, sleep: noSleep });
  assert.equal(code, 0);
  assert.equal(fetch.calls.length, 0);
  assert.equal(stored.length, 0);
  const lines = await collect([gameTrend(['dota 2'])], [row(TODAY, 20, 500_000)], { env: { SOURCE_STEAM_ENABLED: 'false' } });
  assert.equal(lines.size, 0);
  assert.equal(readSteamConfig({}).enabled, false);
});

test('licence gate: a deployment or the Actions job with the flag on and no risk decision stays off', async () => {
  for (const marker of [{ VERCEL_ENV: 'production' }, { GITHUB_ACTIONS: 'true' }]) {
    const config = readSteamConfig(env(marker));
    assert.equal(config.usable, false);
    assert.match(config.problems.join(' '), /STEAM_TERMS_ACK_REF/);
    assert.equal(readSteamConfig(env({ ...marker, STEAM_TERMS_ACK_REF: 'risk accepted, product owner, 3 Dec 2026' })).usable, true);
  }
  assert.equal(readSteamConfig(env()).usable, true, 'a local run needs no decision');
  const fetch = fakeFetch();
  await run({ env: env({ GITHUB_ACTIONS: 'true' }), fetch: fetch.fn, store: async () => {}, log: quiet, sleep: noSleep });
  assert.equal(fetch.calls.length, 0);
});

test('requests carry only a curated app id: no key, no brand, no user input', async () => {
  const fetch = fakeFetch();
  await run({ env: env(), fetch: fetch.fn, store: async () => {}, log: quiet, sleep: noSleep });
  assert.equal(fetch.calls.length, STEAM_GAMES.length);
  const ids = new Set(STEAM_GAMES.map((g) => String(g.appid)));
  for (const { url, init } of fetch.calls) {
    const match = url.match(/^https:\/\/api\.steampowered\.com\/ISteamUserStats\/GetNumberOfCurrentPlayers\/v1\/\?appid=(\d+)$/);
    assert.ok(match && ids.has(match[1]), url);
    assert.deepEqual(Object.keys(init.headers), ['accept'], 'no key header');
  }
  // The job takes no trends or brands at all: what it asks for comes from the curated list only
  assert.doesNotMatch(read('scripts/steam-snapshot.mjs'), /brand|insights|profile/i);
});

test('the parser reads a count, skips an app with no data, and refuses anything else', () => {
  assert.equal(parsePlayers(ok(85_000)), 85_000);
  assert.equal(parsePlayers(noData), null);
  assert.equal(parsePlayers({ response: { result: 1 } }), undefined);
  assert.equal(parsePlayers({ error: 'x' }), undefined);
  assert.equal(parsePlayers(null), undefined);
});

test('a game matches exactly after normalising; short, ambiguous, single-word-in-claim and fuzzy names never do', () => {
  assert.equal(normalizeName("Baldur's Gate 3!"), 'baldur s gate 3');
  assert.equal(matchGame(gameTrend(['Dota 2']), STEAM_GAMES, 5)?.appid, 570);
  assert.equal(matchGame(gameTrend(['esports'], 'Final turnamen Dota 2 ditonton ramai'), STEAM_GAMES, 5)?.appid, 570);
  assert.equal(matchGame(gameTrend(['dota 3']), STEAM_GAMES, 5), null, 'no fuzzy match');
  assert.equal(matchGame(gameTrend(['gta 6']), STEAM_GAMES, 5), null, 'GTA 6 is not GTA V');
  assert.equal(matchGame(gameTrend(['pubg']), STEAM_GAMES, 5), null, 'a bare "pubg" is PUBG Mobile in Indonesia');
  assert.equal(matchGame(gameTrend(['palworld']), STEAM_GAMES, 5)?.appid, 1623730);
  assert.equal(matchGame(gameTrend(['game'], 'Palworld dibahas lagi'), STEAM_GAMES, 5), null, 'a single word matches a tag only');
  assert.equal(matchGame(gameTrend(['csgo']), STEAM_GAMES, 5), null, 'shorter than STEAM_MIN_NAME_LEN');
  assert.equal(matchGame(gameTrend(['csgo']), STEAM_GAMES, 4)?.appid, 730);
  const twins = [game(1, 'Alpha Strike', ['alpha strike']), game(2, 'Alpha Strike', ['alpha strike'])];
  assert.equal(matchGame(gameTrend(['alpha strike']), twins, 5), null, 'two app ids: never guess');
  const both = matchGame(gameTrend(['dota 2', 'elden ring']), STEAM_GAMES, 5);
  assert.equal(both, null, 'a trend naming two games gets neither');
});

test('the curated list has unique app ids and names, and no mobile-only game', () => {
  assert.equal(new Set(STEAM_GAMES.map((g) => g.appid)).size, STEAM_GAMES.length);
  const names = STEAM_GAMES.flatMap((g) => g.names.map(normalizeName));
  assert.equal(new Set(names).size, names.length);
  for (const mobile of ['mobile legends', 'mlbb', 'free fire', 'pubg mobile', 'roblox', 'genshin impact', 'pubg']) assert.ok(!names.includes(mobile), mobile);
});

test('change: only against exactly seven days earlier at the same hour; nothing older than two days', async () => {
  const trend = [gameTrend(['dota 2'])];
  // No week-old count: the count alone, with when it was taken
  let lines = await collect(trend, [row('2026-12-02', 20, 85_000)]);
  assert.equal(lines.get(0).line, 'Pemain serempak Dota 2 di Steam tercatat 85.000 pada Rabu, 2 Des, pukul 20.00 WIB.');
  // Seven days earlier but at another hour: no change
  lines = await collect(trend, [row('2026-12-02', 20, 85_000), row('2026-11-25', 21, 35_000)]);
  assert.doesNotMatch(lines.get(0).line, /naik|turun/);
  // Six days earlier: no change
  lines = await collect(trend, [row('2026-12-02', 20, 85_000), row('2026-11-26', 20, 35_000)]);
  assert.doesNotMatch(lines.get(0).line, /naik|turun/);
  // Seven days earlier at the same hour
  lines = await collect(trend, [row('2026-12-02', 20, 85_000), row('2026-11-25', 20, 35_000)]);
  assert.equal(lines.get(0).line, 'Pemain serempak Dota 2 di Steam naik 2,4x dibanding tujuh hari lalu pada jam yang sama, ke 85.000.');
  // The newest count is three days old: no line
  lines = await collect(trend, [row('2026-11-30', 20, 85_000)]);
  assert.equal(lines.size, 0);
  // A failed read: no line, no throw
  lines = await collect(trend, [], { read: async () => { throw new Error('relation does not exist'); } });
  assert.equal(lines.size, 0);
});

test('the line: always "pemain serempak … di Steam", Indonesian decimal comma, no audience, cause, sales or total claim', () => {
  const latest = row('2026-12-02', 20, 85_000);
  const cases = [
    [null, /tercatat 85\.000 pada Rabu, 2 Des, pukul 20\.00 WIB\.$/],
    [row('2026-11-25', 20, 35_000), /naik 2,4x .* ke 85\.000\.$/],
    [row('2026-11-25', 20, 70_000), /naik 21% /],
    [row('2026-11-25', 20, 170_000), /turun 50% /],
    [row('2026-11-25', 20, 84_000), /85\.000, hampir sama dibanding tujuh hari lalu pada jam yang sama\.$/],
  ];
  for (const [before, expected] of cases) {
    const line = composeSteamLine(dota, latest, before);
    assert.match(line, expected);
    assert.match(line, /^Pemain serempak Dota 2 di Steam /);
    assert.doesNotMatch(line, /indonesia|total|penjualan|terjual|unduh|karena|konsol|mobile|playstation|xbox|!/i);
    assert.doesNotMatch(line, /\p{Extended_Pictographic}/u);
  }
});

test('only Entertainment or Technology trends get a line', async () => {
  const lines = await collect([gameTrend(['dota 2'], 'x', ['sports'])], [row('2026-12-02', 20, 85_000)]);
  assert.equal(lines.size, 0);
});

test('timezone: the snapshot date and hour are Asia/Jakarta, across UTC midnight', () => {
  assert.deepEqual(wibStamp(new Date('2026-12-02T16:59:00Z')), { date: '2026-12-02', hour: 23 });
  assert.deepEqual(wibStamp(new Date('2026-12-02T17:00:00Z')), { date: '2026-12-03', hour: 0 });
  assert.deepEqual(wibStamp(new Date('2026-12-02T13:00:00Z')), { date: '2026-12-02', hour: 20 });
});

test('the schema keeps app ids, dates and counts only, retention runs on every write, nothing is joined', () => {
  const sql = read('supabase/migrations/20261203090000_steam.sql').replace(/--.*$/gm, '');
  const table = sql.match(/create table steam_derived\.player_snapshot \(([\s\S]*?)\n\);/)[1];
  for (const banned of ['name', 'steamid', 'user', 'price', 'review', 'tag', 'image', 'raw', 'brand', 'json']) assert.ok(!table.includes(banned), banned);
  assert.match(sql, /delete from steam_derived\.player_snapshot\s+where snapshot_date < /);
  assert.match(sql, /revoke all on steam_derived\.player_snapshot from public, anon, authenticated/);
  assert.equal([...sql.matchAll(/from steam_derived\.\w+[^;]*?\bjoin\b/g)].length, 0);
});

test('stored rows carry only date, hour, app id and count, in WIB', async () => {
  const stored = [];
  await run({ env: env(), fetch: fakeFetch().fn, store: async (rows, keepDays) => stored.push({ rows, keepDays }), log: quiet, sleep: noSleep, at: new Date('2026-12-03T13:00:00Z') });
  assert.equal(stored.length, 1);
  assert.equal(stored[0].keepDays, 30);
  for (const r of stored[0].rows) {
    assert.deepEqual(Object.keys(r).sort(), ['appid', 'current_players', 'snapshot_date', 'snapshot_hour_wib']);
    assert.equal(r.snapshot_date, '2026-12-03');
    assert.equal(r.snapshot_hour_wib, 20);
  }
});

test('failures: 429 stops at once, 403 stops and alerts, 5xx and malformed answers get 3 attempts, the rest go on', async () => {
  let fetch = fakeFetch(() => json(429, {}));
  let stored = [];
  assert.equal(await run({ env: env(), fetch: fetch.fn, store: async (rows) => stored.push(rows), log: quiet, sleep: noSleep }), 1);
  assert.equal(fetch.calls.length, 1, '429 is never retried and stops the run');

  const logged = [];
  fetch = fakeFetch((url, n) => (n === 1 ? json(200, ok(10)) : json(403, {})));
  stored = [];
  const code = await run({ env: env(), fetch: fetch.fn, store: async (rows) => stored.push(rows), log: { log: () => {}, error: (...a) => logged.push(a.join(' ')) }, sleep: noSleep });
  assert.equal(code, 1, 'a 403 fails the job, which emails the owner');
  assert.equal(fetch.calls.length, 2);
  assert.equal(stored[0].length, 1, 'what was counted before the 403 is kept');
  assert.ok(logged.some((line) => line.includes('steam_source_unavailable')));

  fetch = fakeFetch((url, n) => (n <= 2 ? json(503, {}) : n === 3 ? new Response('not json', { status: 200 }) : json(200, ok(5))));
  const result = await takeSnapshot(STEAM_GAMES.slice(0, 2), createSteamClient({ config: readSteamConfig(env()), fetch: fetch.fn, sleep: noSleep }), { at: new Date(), watchlistMax: 50 });
  assert.deepEqual(result.failed, [570], 'three attempts, then that game is left out');
  assert.equal(result.rows.length, 1, 'the next game is still counted');
  assert.equal(fetch.calls.length, 4);

  fetch = fakeFetch(() => json(404, noData));
  const skipped = await takeSnapshot(STEAM_GAMES.slice(0, 1), createSteamClient({ config: readSteamConfig(env()), fetch: fetch.fn, sleep: noSleep }), { at: new Date(), watchlistMax: 50 });
  assert.deepEqual(skipped.skipped, [570], 'no data for an app is a skip, not an error');
  assert.equal(fetch.calls.length, 1);
});

test('rate: requests keep to STEAM_MAX_RPS and never exceed STEAM_WATCHLIST_MAX', async () => {
  let clock = 0;
  const starts = [];
  const client = createSteamClient({
    config: readSteamConfig(env()),
    fetch: async () => {
      starts.push(clock);
      return json(200, ok(1));
    },
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
  });
  await takeSnapshot(STEAM_GAMES, client, { at: new Date(), watchlistMax: 5 });
  assert.equal(starts.length, 5);
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 1000);
});

/** Every .ts/.tsx under src, as repository paths */
function sourceFiles() {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(join(root, dir))) {
      const path = join(dir, name);
      if (statSync(join(root, path)).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name)) files.push(path.split(sep).join('/'));
    }
  };
  walk('src');
  return files;
}

test('opening a card never calls Steam or a model: only the cycle imports the Steam context, and the app never imports the client', () => {
  const files = sourceFiles();
  const importing = (pattern) => files.filter((path) => pattern.test(read(path)) && !path.startsWith('src/lib/sources/steam/'));
  assert.deepEqual(importing(/from '[^']*sources\/steam\/context'/), ['src/lib/insights/live.ts']);
  assert.deepEqual(importing(/from '[^']*sources\/steam\/adapter'/), []);
  // Inside the source module only type imports of the client
  for (const path of files.filter((p) => p.startsWith('src/lib/sources/steam/'))) {
    assert.doesNotMatch(read(path), /^import (?!type)[^;]*'\.\/adapter'/m, path);
  }
  // The stored line is read with the card, whatever the flag: switching off keeps published cards whole
  const store = read('src/lib/insights/store.ts');
  assert.match(store, /'steam'/);
  assert.doesNotMatch(store, /steamEnabled|SOURCE_STEAM_ENABLED/);
});

test('the model gets only the composed line: game, count and change', () => {
  const live = read('src/lib/insights/live.ts');
  assert.match(live, /<steam>\$\{draft\.steamContext\.line\}<\/steam>/);
  assert.equal([...live.matchAll(/steamContext\./g)].length, 1, 'only .line, in the prompt');
});

test('guests never get the line; attribution is text only; Steam is no source, picker, route or logo', () => {
  assert.match(read('src/app/page.tsx'), /steamContext: _steamContext/);
  assert.doesNotMatch(read('src/lib/insights/types.ts').match(/export type SourceId = [^;]+;/)[0], /steam/i);
  const card = read('src/components/beranda/InsightCard.tsx');
  assert.match(card, /flavour && insight\.steamContext && <p[^>]*>\{STEAM_ATTRIBUTION\}<\/p>/);
  assert.equal(STEAM_ATTRIBUTION, 'Data pemain dari Steam (steampowered.com)');
  assert.match(read('src/components/legal/termsContent.tsx'), /steamEnabled\(\) &&[\s\S]*\{STEAM_ATTRIBUTION\}/);
  const images = readdirSync(join(root, 'public/images'));
  assert.ok(!images.some((name) => /steam|valve/i.test(name)), 'no Steam or Valve logo');
  const routes = (dir) => readdirSync(join(root, dir)).some((entry) => /steam/i.test(entry) || (statSync(join(root, dir, entry)).isDirectory() && routes(join(dir, entry))));
  assert.ok(!routes('src/app'), 'no new route');
});

test('the check script refuses production and CI', () => {
  assert.match(refusal({ NODE_ENV: 'production' }), /production/);
  assert.match(refusal({ CI: 'true' }), /CI/);
  assert.match(refusal({ GITHUB_ACTIONS: 'true' }), /CI/);
  assert.equal(refusal({}), null);
});
