// TMDB checks before SOURCE_TMDB_ENABLED (docs/MVP.md checklist), on fixtures
// only: no request ever leaves for TMDB. Off means no request; a deployment
// without a commercial agreement stays off; only ids, titles, dates and ranks
// are kept; titles match exactly; "naik"/"turun" only from two snapshots; the
// token travels in a header and never in a URL or a log; failures never
// stop the cycle. `npm run test:tmdb`
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { test } from 'node:test';
import { createTmdbClient, fetchSnapshot, normalizeTrending } from '../src/lib/sources/tmdb/adapter.ts';
import { collectTmdbContext, composeTmdbLine, matchTitle, normalizeTitle } from '../src/lib/sources/tmdb/compose.ts';
import { readTmdbConfig } from '../src/lib/sources/tmdb/config.ts';
import { refusal } from './tmdb-check.mjs';

const root = join(import.meta.dirname, '..');
const read = (path) => readFileSync(join(root, path), 'utf8');
const TOKEN = 'eyJ.fixture-token.not-real';
const TODAY = '2026-12-02';
const WEEK_BEFORE = '2026-11-25';

// Shaped like TMDB's /trending samples, with everything Elias must never keep
const film = (id, title, extra = {}) => ({
  adult: false, backdrop_path: '/b.jpg', id, title, original_title: title, original_language: 'en', overview: 'Synopsis text',
  poster_path: '/p.jpg', media_type: 'movie', genre_ids: [18], popularity: 812.4, release_date: '2026-11-20', video: false,
  vote_average: 7.8, vote_count: 1234, ...extra,
});
const series = (id, name, extra = {}) => ({
  adult: false, backdrop_path: '/b.jpg', id, name, original_name: name, original_language: 'ko', overview: 'Synopsis text',
  poster_path: '/p.jpg', media_type: 'tv', genre_ids: [18], popularity: 300.1, first_air_date: '2026-10-01', vote_average: 8.1,
  vote_count: 99, origin_country: ['KR'], ...extra,
});
const page = (results) => ({ page: 1, results, total_pages: 500, total_results: 10000 });

const movieAnswer = page([
  film(1, 'Wicked: For Good'),
  film(2, 'Adult Title', { adult: true }),
  film(3, 'Jumbo', { release_date: '2025-08-01' }),
  film(4, 'Up', { release_date: '2009-05-28' }),
  film(5, 'Avatar: Api dan Abu', { original_title: 'Avatar: Fire and Ash' }),
  film(6, 'Softcore Title', { softcore: true }),
]);
const tvAnswer = page([series(10, '오징어 게임', { original_name: '오징어 게임' }), series(11, 'Stranger Things')]);
const tvAnswerEn = page([series(10, 'Squid Game', { original_name: '오징어 게임' }), series(11, 'Stranger Things')]);

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** A fake fetch answering by path, recording every call */
function fakeFetch(answer = (url) => json(200, url.includes('/tv/') ? (url.includes('en-US') ? tvAnswerEn : tvAnswer) : movieAnswer)) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    return answer(url, calls.length);
  };
  return { fn, calls };
}

const config = (env = {}) => readTmdbConfig({ SOURCE_TMDB_ENABLED: 'true', TMDB_ACCESS_TOKEN: TOKEN, ...env });
const noSleep = async () => {};
const silentLog = { warn: () => {}, error: () => {} };

function memoryStore(rows = []) {
  const saved = [];
  return {
    saved,
    read: async (dates) => rows.filter((row) => dates.includes(row.snapshot_date)),
    save: async (date, input, keepDays) => saved.push({ date, input, keepDays }),
  };
}

const stored = (date, row) => ({ snapshot_date: date, fetched_at: `${date}T01:00:00Z`, time_window: 'week', title_en: null, original_title: null, release_date: '2026-11-20', ...row });
const entertainment = (tags, signal = 'Penonton membahas sebuah judul') => ({ tags, signal, brandCategories: ['entertainment'] });

async function collect(trends, { store = memoryStore(), fetch = fakeFetch(), env = {}, onAuthFailure = () => {}, log = silentLog } = {}) {
  const settings = config(env);
  const client = createTmdbClient({ config: settings, fetch: fetch.fn, sleep: noSleep });
  return collectTmdbContext(trends, {
    usable: settings.usable,
    retentionDays: settings.retentionDays,
    today: TODAY,
    store,
    log,
    onAuthFailure,
    fetchSnapshot: () => fetchSnapshot(client),
  });
}

test('flag off: no request, no snapshot, no line', async () => {
  const fetch = fakeFetch();
  const store = memoryStore();
  const lines = await collect([entertainment(['wicked for good'])], { fetch, store, env: { SOURCE_TMDB_ENABLED: undefined } });
  assert.equal(lines.size, 0);
  assert.equal(fetch.calls.length, 0);
  assert.equal(store.saved.length, 0);
  assert.equal(readTmdbConfig({}).enabled, false);
});

test('licence gate: a deployment with the flag on and no recorded basis stays off', async () => {
  const deployed = config({ VERCEL_ENV: 'production' });
  assert.equal(deployed.usable, false);
  assert.match(deployed.problems.join(' '), /TMDB_USE_BASIS/);
  assert.equal(config({ VERCEL_ENV: 'production', TMDB_USE_BASIS: 'yes' }).usable, false, 'a basis must say which one');
  assert.equal(config({ VERCEL_ENV: 'production', TMDB_USE_BASIS: 'non-commercial:' }).usable, false, 'and say something');
  assert.equal(config({ VERCEL_ENV: 'production', TMDB_USE_BASIS: 'non-commercial: product owner, 2 Dec 2026' }).usable, true);
  assert.equal(config({ VERCEL_ENV: 'production', TMDB_USE_BASIS: 'agreement: TMDB-2027-001' }).usable, true);
  assert.equal(config().usable, true, 'a local run needs no basis');
  assert.equal(config({ TMDB_ACCESS_TOKEN: '' }).usable, false);
  const fetch = fakeFetch();
  await collect([entertainment(['wicked for good'])], { fetch, env: { VERCEL_ENV: 'preview' } });
  assert.equal(fetch.calls.length, 0);
});

test('only rank, id, titles and release date are kept; adult and softcore titles are dropped, their place stays empty', () => {
  const items = normalizeTrending(movieAnswer, 'movie', 20);
  assert.deepEqual(items.map((item) => item.rank), [1, 3, 4, 5]);
  assert.deepEqual(items[0], { rank: 1, tmdbId: 1, title: 'Wicked: For Good', originalTitle: 'Wicked: For Good', releaseDate: '2026-11-20' });
  const kept = JSON.stringify(items);
  for (const leak of ['Adult Title', 'Softcore Title', 'Synopsis', '.jpg', 'popularity', '812', '7.8', '1234', 'genre', 'overview']) assert.ok(!kept.includes(leak), leak);
  assert.equal(normalizeTrending({ status_message: 'x' }, 'movie', 20), null);
  assert.equal(normalizeTrending(movieAnswer, 'movie', 2).length, 1, 'cut to the first TMDB_TOP_N places');
});

test('the schema holds no synopsis, image, rating, vote, popularity or crew column, and retention runs on every write', () => {
  const sql = read('supabase/migrations/20261202090000_tmdb.sql').replace(/--.*$/gm, '');
  const table = sql.match(/create table tmdb_derived\.trending_snapshot \(([\s\S]*?)\n\);/)[1];
  for (const banned of ['overview', 'synopsis', 'poster', 'backdrop', 'path', 'vote', 'rating', 'popularity', 'crew', 'cast', 'brand', 'user']) {
    assert.ok(!table.includes(banned), banned);
  }
  assert.match(sql, /delete from tmdb_derived\.trending_snapshot where snapshot_date < p_date - greatest\(p_keep_days, 8\)/);
  assert.match(sql, /revoke all on tmdb_derived\.trending_snapshot from public, anon, authenticated/);
  const joins = [...sql.matchAll(/from tmdb_derived\.\w+[^;]*?\bjoin\b/g)];
  assert.equal(joins.length, 0, 'never joined with another schema');
});

test('stored rows carry only the allowed fields, with the English title beside the Indonesian one', async () => {
  const store = memoryStore();
  await collect([], { store });
  assert.equal(store.saved.length, 1);
  const { date, input, keepDays } = store.saved[0];
  assert.equal(date, TODAY);
  assert.equal(keepDays, 30);
  for (const row of input) {
    assert.deepEqual(Object.keys(row).sort(), ['media_type', 'original_title', 'rank', 'release_date', 'time_window', 'title', 'title_en', 'tmdb_id']);
  }
  assert.equal(input.find((row) => row.tmdb_id === 10).title_en, 'Squid Game');
});

test('the token travels in the Authorization header; no api_key, brand or user input in any URL', async () => {
  const fetch = fakeFetch();
  // Two brands with the same name and different profiles: nothing about either reaches TMDB
  const trends = [
    { ...entertainment(['wicked for good']), brand: 'Kopi Senja', profile: 'coffee' },
    { ...entertainment(['wicked for good']), brand: 'Kopi Senja', profile: 'fashion' },
  ];
  await collect(trends, { fetch });
  assert.equal(fetch.calls.length, 4, 'four requests per run');
  for (const { url, init } of fetch.calls) {
    assert.match(url, /^https:\/\/api\.themoviedb\.org\/3\/trending\/(movie|tv)\/week\?language=(id-ID|en-US)$/);
    assert.ok(!url.includes('api_key') && !url.includes(TOKEN) && !/kopi|senja|coffee|fashion|wicked/i.test(url));
    assert.equal(init.headers.Authorization, `Bearer ${TOKEN}`);
  }
});

test('the token never reaches a log, even when TMDB fails', async () => {
  const logged = [];
  const log = { warn: (...args) => logged.push(args.join(' ')), error: (...args) => logged.push(args.join(' ')) };
  for (const status of [401, 429, 500, 404]) {
    await collect([entertainment(['wicked for good'])], { fetch: fakeFetch(() => json(status, { status_message: 'x' })), log, onAuthFailure: (reason) => logged.push(reason) });
  }
  assert.ok(logged.length >= 4);
  assert.ok(logged.every((line) => !line.includes(TOKEN) && !line.includes('Bearer')));
});

test('a title matches exactly after normalising, never fuzzy', () => {
  const rows = normalizeTrending(movieAnswer, 'movie', 20).map((item) =>
    stored(TODAY, { media_type: 'movie', rank: item.rank, tmdb_id: item.tmdbId, title: item.title, original_title: item.originalTitle, release_date: item.releaseDate }),
  );
  assert.equal(normalizeTitle('Wicked: For Good!'), 'wicked for good');
  assert.equal(matchTitle(entertainment(['Wicked: For Good']), rows, TODAY)?.tmdb_id, 1);
  assert.equal(matchTitle(entertainment(['film'], 'Antrean panjang di bioskop untuk Wicked For Good akhir pekan ini'), rows, TODAY)?.tmdb_id, 1);
  assert.equal(matchTitle(entertainment(['wicked for god']), rows, TODAY), null, 'a typo is not a match');
  assert.equal(matchTitle(entertainment(['wicked']), rows, TODAY), null, 'part of a title is not a match');
  assert.equal(matchTitle(entertainment(['avatar fire and ash']), rows, TODAY)?.tmdb_id, 5, 'the original title counts');
  assert.equal(matchTitle(entertainment(['tren film']), rows, TODAY), null);
});

test('a one-word or short title matches only as a whole tag and only when released in the last 18 months', () => {
  const rows = [
    stored(TODAY, { media_type: 'movie', rank: 3, tmdb_id: 3, title: 'Jumbo', release_date: '2025-08-01' }),
    stored(TODAY, { media_type: 'movie', rank: 4, tmdb_id: 4, title: 'Up', release_date: '2009-05-28' }),
    stored(TODAY, { media_type: 'movie', rank: 6, tmdb_id: 6, title: 'Jumbo', release_date: null }),
  ];
  assert.equal(matchTitle(entertainment(['jumbo']), rows.slice(0, 1), TODAY)?.tmdb_id, 3);
  assert.equal(matchTitle(entertainment(['up']), rows, TODAY), null, 'an old common-word title');
  assert.equal(matchTitle(entertainment(['promo'], 'Harga naik jumbo minggu ini'), rows, TODAY), null, 'not from the claim');
  assert.equal(matchTitle(entertainment(['jumbo']), rows.slice(2), TODAY), null, 'no release date, no match');
  const generic = [stored(TODAY, { media_type: 'tv', rank: 1, tmdb_id: 9, title: 'Family', release_date: '2026-11-01' })];
  assert.equal(matchTitle(entertainment(['family']), generic, TODAY), null);
});

test('no match means no line, and the card goes on without it', async () => {
  const lines = await collect([entertainment(['dangdut', 'konser']), entertainment(['wicked for good'])]);
  assert.deepEqual([...lines.keys()], [1]);
});

test('only Entertainment trends get a line', async () => {
  const lines = await collect([{ tags: ['wicked for good'], signal: 'x', brandCategories: ['fashion'] }]);
  assert.equal(lines.size, 0);
});

test('rank change only from Elias\'s own snapshot seven days earlier; never "baru masuk"', async () => {
  const today = stored(TODAY, { media_type: 'movie', rank: 3, tmdb_id: 1, title: 'Wicked: For Good' });
  // No snapshot from seven days earlier: rank only
  let lines = await collect([entertainment(['wicked for good'])], { store: memoryStore([today]) });
  assert.equal(lines.get(0).line, 'Wicked: For Good di peringkat 3 tren film mingguan TMDB (global).');
  // A snapshot six days earlier doesn't count
  lines = await collect([entertainment(['wicked for good'])], { store: memoryStore([today, stored('2026-11-26', { media_type: 'movie', rank: 9, tmdb_id: 1, title: 'Wicked: For Good' })]) });
  assert.doesNotMatch(lines.get(0).line, /naik|turun/);
  // On last week's list at 9: up
  lines = await collect([entertainment(['wicked for good'])], { store: memoryStore([today, stored(WEEK_BEFORE, { media_type: 'movie', rank: 9, tmdb_id: 1, title: 'Wicked: For Good' })]) });
  assert.equal(lines.get(0).line, 'Wicked: For Good di peringkat 3 tren film mingguan TMDB (global), naik dari peringkat 9 sepekan sebelumnya.');
  // Last week's snapshot exists but the title wasn't on it: rank only, never "baru masuk"
  lines = await collect([entertainment(['wicked for good'])], { store: memoryStore([today, stored(WEEK_BEFORE, { media_type: 'movie', rank: 1, tmdb_id: 77, title: 'Other' })]) });
  assert.equal(lines.get(0).line, 'Wicked: For Good di peringkat 3 tren film mingguan TMDB (global).');
  assert.match(composeTmdbLine({ ...today, media_type: 'tv' }, 1), /tren serial mingguan TMDB \(global\), turun dari peringkat 1/);
});

test('a retried cycle reuses today\'s snapshot instead of calling TMDB again', async () => {
  const fetch = fakeFetch();
  await collect([entertainment(['wicked for good'])], { fetch, store: memoryStore([stored(TODAY, { media_type: 'movie', rank: 1, tmdb_id: 1, title: 'Wicked: For Good' })]) });
  assert.equal(fetch.calls.length, 0);
});

test('a non-Latin title is shown in English', async () => {
  const lines = await collect([entertainment(['squid game'])]);
  assert.equal(lines.get(0).line, 'Squid Game di peringkat 1 tren serial mingguan TMDB (global).');
});

test('failures: 401 raises the alert, 429 stops at once, 5xx and malformed answers retry, and the cycle still gets an answer', async () => {
  let alerts = 0;
  let fetch = fakeFetch(() => json(401, { status_code: 7 }));
  assert.equal((await collect([entertainment(['wicked for good'])], { fetch, onAuthFailure: () => alerts++ })).size, 0);
  assert.equal(alerts, 1);
  assert.equal(fetch.calls.length, 1, '401 is never retried');

  fetch = fakeFetch(() => json(429, { status_code: 25 }));
  assert.equal((await collect([entertainment(['wicked for good'])], { fetch })).size, 0);
  assert.equal(fetch.calls.length, 1, '429 stops the run with no retry');

  fetch = fakeFetch((url, n) => (n === 1 ? json(503, {}) : n === 2 ? new Response('not json', { status: 200 }) : json(200, url.includes('/tv/') ? tvAnswer : movieAnswer)));
  assert.equal((await collect([entertainment(['wicked for good'])], { fetch })).size, 1);
  assert.equal(fetch.calls.length, 6, 'two retries, then the other three lists');

  fetch = fakeFetch(() => Promise.reject(Object.assign(new Error('timed out'), { name: 'TimeoutError' })));
  assert.equal((await collect([entertainment(['wicked for good'])], { fetch })).size, 0);
  assert.equal(fetch.calls.length, 3, 'a timeout retries twice, then gives up');

  const broken = { read: async () => { throw new Error('relation does not exist'); }, save: async () => {} };
  assert.equal((await collect([entertainment(['wicked for good'])], { store: broken })).size, 0);
});

test('requests keep to TMDB_MAX_RPS', async () => {
  let clock = 0;
  const starts = [];
  const settings = config({ TMDB_MAX_RPS: '2' });
  const client = createTmdbClient({
    config: settings,
    fetch: async (url) => {
      starts.push(clock);
      return json(200, url.includes('/tv/') ? tvAnswer : movieAnswer);
    },
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
  });
  await fetchSnapshot(client);
  assert.equal(starts.length, 4);
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 500, `gap ${starts[i] - starts[i - 1]} ms`);
});

test('the line names TMDB and a worldwide list, with no Indonesian audience, cause, quality or size claim', () => {
  const row = stored(TODAY, { media_type: 'movie', rank: 2, tmdb_id: 1, title: 'Wicked: For Good' });
  for (const line of [composeTmdbLine(row, null), composeTmdbLine(row, 5), composeTmdbLine(row, 1), composeTmdbLine(row, 2)]) {
    assert.match(line, /TMDB \(global\)/);
    assert.doesNotMatch(line, /indonesia|penonton|karena|terbaik|terlaris|box office|juta|rating|populer|baru masuk|!/i);
    assert.doesNotMatch(line, /\p{Extended_Pictographic}/u);
  }
});

test('the TMDB line never reaches a model (TMDB terms §1.C)', () => {
  const live = read('src/lib/insights/live.ts');
  assert.doesNotMatch(live, /<tmdb>/i);
  // Only taken from the TMDB step and kept on the draft: never in a prompt
  assert.deepEqual([...live.matchAll(/tmdbContext\b[^\n]*/g)].map(([line]) => line.trim()), ['tmdbContext = tmdb.get(i);', 'tmdbContext && { tmdbContext }),']);
  // Chat and the Elias analysis build their prompts from named fields, never the TMDB line
  for (const path of ['src/app/api/chat/route.ts', 'src/app/api/elias/insight/route.ts', 'src/components/beranda/EliasTrendCard.tsx']) {
    assert.doesNotMatch(read(path), /tmdb/i, path);
  }
});

test('opening a card never calls TMDB or a model: only the cycle imports the TMDB context', () => {
  const files = [];
  const walk = (dir) => {
    for (const name of readdirSync(join(root, dir))) {
      const path = join(dir, name);
      if (statSync(join(root, path)).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name)) files.push(path.split(sep).join('/'));
    }
  };
  walk('src');
  const importers = files.filter((path) => /from '[^']*sources\/tmdb\/(context|adapter)'/.test(read(path)) &&!path.startsWith('src/lib/sources/tmdb/'));
  assert.deepEqual(importers, ['src/lib/insights/live.ts']);
  // The card and Arsip read the stored line with the card
  assert.match(read('src/lib/insights/store.ts'), /'tmdb'/);
});

test('guests never get the line, and TMDB is no source of a card, picker or coverage claim', () => {
  assert.match(read('src/app/page.tsx'), /tmdbContext: _tmdbContext/);
  assert.doesNotMatch(read('src/lib/insights/types.ts').match(/export type SourceId = [^;]+;/)[0], /tmdb/i);
  const card = read('src/components/beranda/InsightCard.tsx');
  assert.match(card, /flavour && insight\.tmdbContext/);
  assert.match(card, /This product uses the TMDB API but is not endorsed or certified by TMDB\./);
  const terms = read('src/components/legal/termsContent.tsx');
  assert.match(terms, /tmdbEnabled\(\) &&[\s\S]*This product uses the TMDB API but is not endorsed or certified by TMDB\.[\s\S]*src="\/images\/tmdb-logo\.svg"/);
  // TMDB's approved short logo, unmodified, and smaller than Elias's 69×60 logo
  assert.equal(createHash('sha256').update(readFileSync(join(root, 'public/images/tmdb-logo.svg'))).digest('hex').slice(0, 16), '8e7b30f73a402069');
  const [, width, height] = terms.match(/tmdb-logo\.svg" alt="TMDB" width=\{(\d+)\} height=\{(\d+)\}/);
  assert.ok(Number(width) * Number(height) < (69 * 60) / 2, 'under half the area of Elias\'s logo');
  assert.ok(!existsRoute('tmdb'), 'no new route');
});

function existsRoute(name) {
  const walk = (dir) => readdirSync(join(root, dir)).some((entry) => entry.toLowerCase().includes(name) || (statSync(join(root, dir, entry)).isDirectory() && walk(join(dir, entry))));
  return walk('src/app');
}

test('the check script refuses production, CI and an empty token', () => {
  assert.match(refusal({ NODE_ENV: 'production', TMDB_ACCESS_TOKEN: TOKEN }), /production/);
  assert.match(refusal({ CI: 'true', TMDB_ACCESS_TOKEN: TOKEN }), /CI/);
  assert.match(refusal({ GITHUB_ACTIONS: 'true', TMDB_ACCESS_TOKEN: TOKEN }), /CI/);
  assert.match(refusal({ TMDB_ACCESS_TOKEN: ' ' }), /empty/);
  assert.equal(refusal({ TMDB_ACCESS_TOKEN: TOKEN }), null);
});
