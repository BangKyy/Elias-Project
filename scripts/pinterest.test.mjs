// Pinterest Trends acceptance checks (docs/MVP.md, Pinterest Trends; the 14
// criteria of the integration brief). Fake credentials and fake answers only:
// nothing here reaches Pinterest or the database. `npm run test:pinterest`
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { test } from 'node:test';
import {
  collectPinterestSignals,
  composePinterestLine,
  createRequestCounter,
  createTrendsClient,
  expectedCallsPerCycle,
  matchesTags,
  normalizeTrends,
  storedSignal,
} from '../src/lib/sources/pinterest/adapter.ts';
import {
  authorizationUrl,
  decryptToken,
  ensureValidAccessToken,
  parseTokenResponse,
  refreshTokens,
  runOAuthBootstrap,
  sealTokens,
  supabaseTokenStore,
} from '../src/lib/sources/pinterest/auth.ts';
import { INTERESTS, OAUTH_SCOPE, readPinterestConfig, SUPPORTED_REGIONS } from '../src/lib/sources/pinterest/config.ts';
import { pinterestAttribution, pinterestAttributionText, pinterestLine, pinterestRows, rankWithPinterest } from '../src/lib/sources/pinterest/display.ts';
import { PINTEREST_INTERESTS } from '../src/lib/sources/pinterest/interestMap.ts';
import { refreshJob } from './pinterest-token-refresh.mjs';

const root = join(import.meta.dirname, '..');
const rel = (path) => relative(root, path).split(sep).join('/');
const read = (path) => readFileSync(join(root, path), 'utf8');
function files(dir, pattern = /\.(tsx?|mjs|js)$/) {
  const out = [];
  const walk = (current) => {
    for (const name of readdirSync(current)) {
      if (['node_modules', '.git', '.vercel'].includes(name)) continue;
      const path = join(current, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (pattern.test(name)) out.push(path);
    }
  };
  if (existsSync(join(root, dir))) walk(join(root, dir));
  return out;
}

// Fake values only, each unique so a leak is easy to spot
const DAY = 86_400_000;
const KEY = Buffer.alloc(32, 9).toString('base64');
const SECRET = 'fake-app-secret-S3CR3T';
const ACCESS = 'fake-access-token-ACC355';
const REFRESH = 'fake-refresh-token-R3FR35H';
const NEW_ACCESS = 'fake-new-access-N3WACC';
const NEW_REFRESH = 'fake-new-refresh-N3WR3F';
const secrets = [KEY, SECRET, ACCESS, REFRESH, NEW_ACCESS, NEW_REFRESH];

const onEnv = { SOURCE_PINTEREST_ENABLED: 'true', PINTEREST_APP_ID: '1234567', PINTEREST_APP_SECRET: SECRET, PINTEREST_TOKEN_ENCRYPTION_KEY: KEY, PINTEREST_REGION: 'US' };
const config = (extra = {}) => readPinterestConfig({ ...onEnv, ...extra });
const quiet = { info() {}, warn() {}, error() {} };

// Shaped like the v5.32.0 TrendingKeywordsResponse, with the parts Elias must drop
const keyword = (text, mom = 120, extra = {}) => ({
  keyword: text,
  pct_growth_wow: 40,
  pct_growth_mom: mom,
  pct_growth_yoy: 300,
  time_series: { '2026-11-01': 40, '2026-11-08': 80, '2026-11-15': 95 },
  predicted_time_series: { '2026-12-01': 99 },
  demographics: { age: { '18-24': 0.4 } },
  has_prediction: false,
  ...extra,
});
const answer = (...trends) => Response.json({ trends });

/** A fetch that records every request and answers with `respond(url, call)`. */
function fakeFetch(respond = () => answer(keyword('kebaya modern'))) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: new URL(url), init });
    return respond(String(url), calls.length);
  };
  return { fetch: fetchImpl, calls };
}

function collectDeps(over = {}) {
  return {
    config: config(),
    interestMap: PINTEREST_INTERESTS,
    getAccessToken: async () => ACCESS,
    fetch: fakeFetch().fetch,
    counter: createRequestCounter(800),
    onAuthFailure: async () => {},
    deployed: false,
    live: false,
    log: quiet,
    sleep: async () => {},
    ...over,
  };
}

const fashionCard = { tags: ['kebaya', 'lebaran'], brandCategories: ['fashion'] };
const newsCard = { tags: ['harga beras'], brandCategories: [] };

/** The token row in memory, with the database's lock semantics. */
function memoryStore(tokens) {
  let row = tokens ? { ...tokens, unavailableSince: null, unavailableReason: null, updatedAt: 'v0', lockOwner: null, lockUntil: 0 } : null;
  let version = 0;
  const calls = { lock: 0, save: 0, bootstrap: 0, unavailable: [] };
  return {
    calls,
    row: () => row,
    async read() {
      return row && { ...row };
    },
    async lock(owner, seconds) {
      calls.lock++;
      if (!row || (row.lockOwner && row.lockUntil > Date.now())) return false;
      Object.assign(row, { lockOwner: owner, lockUntil: Date.now() + seconds * 1000 });
      return true;
    },
    async save(owner, sealed) {
      calls.save++;
      if (!row || row.lockOwner !== owner) return false;
      row = { ...row, ...sealed, lockOwner: null, lockUntil: 0, unavailableSince: null, unavailableReason: null, updatedAt: `v${++version}` };
      return true;
    },
    async unlock(owner) {
      if (row?.lockOwner === owner) Object.assign(row, { lockOwner: null, lockUntil: 0 });
    },
    async bootstrap(sealed) {
      calls.bootstrap++;
      row = { ...sealed, unavailableSince: null, unavailableReason: null, updatedAt: `v${++version}`, lockOwner: null, lockUntil: 0 };
    },
    async markUnavailable(reason) {
      calls.unavailable.push(reason);
      if (row) Object.assign(row, { unavailableSince: row.unavailableSince ?? new Date().toISOString(), unavailableReason: reason });
    },
  };
}

const sealed = (accessDaysLeft, refreshDaysLeft = 50) =>
  sealTokens(
    {
      accessToken: ACCESS,
      refreshToken: REFRESH,
      accessExpiresAt: new Date(Date.now() + accessDaysLeft * DAY).toISOString(),
      refreshExpiresAt: new Date(Date.now() + refreshDaysLeft * DAY).toISOString(),
      scopes: OAUTH_SCOPE,
    },
    KEY,
  );
const freshPair = () => ({
  accessToken: NEW_ACCESS,
  refreshToken: NEW_REFRESH,
  accessExpiresAt: new Date(Date.now() + 30 * DAY).toISOString(),
  refreshExpiresAt: new Date(Date.now() + 60 * DAY).toISOString(),
  scopes: OAUTH_SCOPE,
});

/** Everything console prints while `run` runs. */
async function captureConsole(run) {
  const lines = [];
  const saved = {};
  for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
    saved[level] = console[level];
    console[level] = (...args) => lines.push(args.map((arg) => (typeof arg === 'string' ? arg : JSON.stringify(arg) ?? String(arg))).join(' '));
  }
  try {
    await run();
  } finally {
    Object.assign(console, saved);
  }
  return lines.join('\n');
}

const assertNoSecret = (text, where) => {
  for (const secret of secrets) assert.ok(!text.includes(secret), `${where} holds a secret`);
};

// 1 ------------------------------------------------------------------------
test('1. flags off: no network call, no token read, cards without any Pinterest trace', async () => {
  const net = fakeFetch();
  let tokenRead = false;
  for (const env of [{}, { ...onEnv, SOURCE_PINTEREST_ENABLED: 'false' }, { PINTEREST_KEYWORDS_IN_CARDS: 'true' }]) {
    const signals = await collectPinterestSignals([fashionCard], collectDeps({ config: readPinterestConfig(env), fetch: net.fetch, getAccessToken: async () => ((tokenRead = true), ACCESS) }));
    assert.equal(signals.size, 0);
  }
  // Missing settings with the source off never throw
  assert.doesNotThrow(() => readPinterestConfig({}));
  assert.equal(readPinterestConfig({}).enabled, false);
  assert.equal(readPinterestConfig({}).keywordsInCards, false);
  // The weekly job calls nothing while the source is off
  assert.equal(await refreshJob({ env: {}, store: null, fetch: net.fetch, log: () => {} }), 'off');
  // The cycle reads nothing, local runs included, while the integration isn't live: a local cycle writes to the production database
  const context = read('src/lib/sources/pinterest/context.ts');
  const beforeAdmin = context.slice(context.indexOf('export async function pinterestSignalsFor'), context.indexOf('createAdminClient();'));
  assert.match(beforeAdmin, /if \(!PINTEREST_INTEGRATION_LIVE\) \{[\s\S]*?return kept;/);
  // A deployment while the integration isn't live reads nothing either
  await collectPinterestSignals([fashionCard], collectDeps({ fetch: net.fetch, deployed: true, live: false }));
  assert.equal(net.calls.length, 0);
  assert.equal(tokenRead, false);
  // A card without a signal stores and shows nothing of Pinterest
  const card = { id: 'live-1', verdict: 'act' };
  assert.deepEqual(pinterestRows([card]), []);
  assert.equal(pinterestAttribution(card, true, 'Malaysia'), null);
  assert.equal(pinterestLine(card, true), null);
});

// 2 ------------------------------------------------------------------------
test('2. opening a card or its detail makes no Pinterest call: only the cycle reaches the adapter (BR-6)', () => {
  const importers = files('src').filter((path) => /sources\/pinterest\/(context|adapter|auth)['"]/.test(read(rel(path)))).map(rel);
  assert.deepEqual(importers.filter((path) => !path.startsWith('src/lib/sources/pinterest/')), ['src/lib/insights/live.ts']);
  const live = read('src/lib/insights/live.ts');
  assert.equal(live.match(/pinterestSignalsFor\(/g)?.length, 1, 'one call site');
  const generate = live.slice(live.indexOf('async function generate('), live.indexOf('// The database holds each saved day'));
  assert.ok(generate.includes('pinterestSignalsFor(parsed)'), 'inside the generation step, after the trends are parsed');
  // The card and the store use only the display helpers, which make no requests and call no model
  const displayModule = read('src/lib/sources/pinterest/display.ts');
  assert.doesNotMatch(displayModule, /fetch\(|requestCompletion|^import (?!type)/m);
  for (const path of ['src/components/beranda/InsightCard.tsx', 'src/lib/insights/store.ts', 'src/app/api/chat/route.ts']) {
    assert.doesNotMatch(read(path), /from ['"][^'"]*sources\/pinterest\/(context|adapter|auth)['"]/, path);
  }
});

// 3 ------------------------------------------------------------------------
test('3. requests carry region, trend type, interests and limit only: never a brand (DM-5)', async () => {
  // Two brands with the same name and different profiles, attached where a careless caller might put them
  const brandA = { name: 'Kopi Senja', archetype: 'jester', location: 'Bandung', persona: 'mahasiswa' };
  const brandB = { name: 'Kopi Senja', archetype: 'sage', location: 'Medan', persona: 'eksekutif' };
  const sent = [];
  for (const brand of [brandA, brandB]) {
    const net = fakeFetch();
    await collectPinterestSignals([{ ...fashionCard, brand }, { tags: ['skincare'], brandCategories: ['beauty'], brand }], collectDeps({ fetch: net.fetch }));
    sent.push(net.calls.map(({ url }) => `${url.pathname}${url.search}`));
    for (const { url, init } of net.calls) {
      assert.match(url.pathname, /^\/v5\/trends\/keywords\/US\/top\/growing$/);
      assert.deepEqual([...url.searchParams.keys()].sort(), ['interests', 'limit']);
      const outbound = `${url} ${JSON.stringify({ ...init.headers, Authorization: undefined })}`;
      for (const value of [...Object.values(brandA), ...Object.values(brandB)]) assert.ok(!outbound.includes(value), value);
    }
  }
  assert.deepEqual(sent[0], sent[1], 'both brands send the same requests');
  // The adapter cannot even see a brand: nothing in it reads profiles
  for (const path of files('src/lib/sources/pinterest')) {
    assert.doesNotMatch(read(rel(path)), /brandProfile|brand_profile_id|fetchProfile|profiles/, rel(path));
  }
});

// 4 ------------------------------------------------------------------------
test('4. a refresh saves the new access and refresh tokens together; a failed one leaves both as they were', async () => {
  const store = memoryStore(sealed(2));
  const token = await ensureValidAccessToken({ store, key: KEY, minDaysLeft: 5, alert: () => {}, refresh: async (refreshToken) => (assert.equal(refreshToken, REFRESH), freshPair()) });
  assert.equal(token, NEW_ACCESS);
  assert.equal(decryptToken(store.row().accessTokenEnc, KEY), NEW_ACCESS);
  assert.equal(decryptToken(store.row().refreshTokenEnc, KEY), NEW_REFRESH);
  assert.equal(store.row().lockOwner, null, 'the save released the lock');

  for (const refresh of [
    async () => {
      throw new Error('boom');
    },
    // A partial answer, without the new refresh token, is never taken
    (refreshToken) => refreshTokens({ fetch: async () => Response.json({ access_token: NEW_ACCESS, expires_in: 2_592_000 }), appId: '1', appSecret: SECRET, refreshToken }),
  ]) {
    const failing = memoryStore(sealed(2));
    const before = { ...failing.row() };
    const alerts = [];
    await assert.rejects(ensureValidAccessToken({ store: failing, key: KEY, minDaysLeft: 5, alert: (reason) => alerts.push(reason), refresh }));
    assert.equal(failing.row().accessTokenEnc, before.accessTokenEnc);
    assert.equal(failing.row().refreshTokenEnc, before.refreshTokenEnc);
    assert.equal(failing.calls.save, 0);
    assert.equal(failing.row().lockOwner, null);
    assert.equal(failing.calls.unavailable.length, 1);
    assert.equal(alerts.length, 1);
  }
  assert.throws(() => parseTokenResponse({ access_token: 'a', expires_in: 10, refresh_token_expires_in: 10 }, Date.now()));
  // The SQL save writes both columns in one statement, only for the lock holder
  const sql = read('supabase/migrations/20261130090000_pinterest.sql');
  const save = sql.slice(sql.indexOf('create function public.pinterest_token_save'), sql.indexOf('create function public.pinterest_token_unlock'));
  assert.match(save, /set access_token_enc = p_access_token_enc, refresh_token_enc = p_refresh_token_enc/);
  assert.match(save, /where id = 1 and lock_owner = p_owner and lock_until >= now\(\)/);
});

// 5 ------------------------------------------------------------------------
test('5. two runs never refresh at once: the second waits for the first one\'s tokens', async () => {
  const store = memoryStore(sealed(1));
  let refreshes = 0;
  const deps = {
    store,
    key: KEY,
    minDaysLeft: 5,
    alert: () => {},
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, Math.min(ms, 5))),
    refresh: async () => {
      refreshes++;
      await new Promise((resolve) => setTimeout(resolve, 30));
      return freshPair();
    },
  };
  const [a, b] = await Promise.all([ensureValidAccessToken(deps), ensureValidAccessToken(deps)]);
  assert.equal(refreshes, 1);
  assert.deepEqual([a, b], [NEW_ACCESS, NEW_ACCESS]);
  assert.equal(store.calls.save, 1);
  // A run whose lock lapsed cannot save over another's tokens
  const lapsed = memoryStore(sealed(1));
  assert.equal(await lapsed.lock('first', 60), true);
  assert.equal(await lapsed.lock('second', 60), false);
  assert.equal(await lapsed.save('second', sealed(30)), false);
});

// 6 ------------------------------------------------------------------------
test('6. 401 and 403 are not retried, mark the source unavailable and alert, and the cycle goes on', async () => {
  for (const status of [401, 403]) {
    const net = fakeFetch(() => Response.json({ code: 2, message: 'Authentication failed.' }, { status }));
    const failures = [];
    const signals = await collectPinterestSignals([fashionCard, { tags: ['skincare'], brandCategories: ['beauty'] }], collectDeps({ fetch: net.fetch, onAuthFailure: async (reason) => failures.push(reason) }));
    assert.equal(net.calls.length, 1, `${status}: one call, no retry, no further interests`);
    assert.equal(signals.size, 0);
    assert.deepEqual(failures, [`Trends answered ${status} (code 2)`]);
  }
  // In the app the hook marks the token row and raises the alert (src/lib/sources/pinterest/context.ts)
  const context = read('src/lib/sources/pinterest/context.ts');
  assert.match(context, /onAuthFailure: async \(reason\) => \{\s*await store\.markUnavailable\(reason\)[^\n]*\n\s*alert\(reason\);/);
  // A later cycle skips a source marked unavailable without calling anything
  const store = memoryStore(sealed(20));
  await store.markUnavailable('Trends answered 401');
  await assert.rejects(ensureValidAccessToken({ store, key: KEY, minDaysLeft: 5, alert: () => {}, refresh: async () => assert.fail('no refresh') }), /marked unavailable/);
});

// 7 ------------------------------------------------------------------------
test('7. 429 waits its Retry-After; calls keep to PINTEREST_RPS and PINTEREST_DAILY_REQUEST_CAP', async () => {
  let clock = 0;
  const sleeps = [];
  const timing = { now: () => clock, sleep: async (ms) => (sleeps.push(ms), (clock += ms)) };
  let first = true;
  const limited = fakeFetch(() => (first ? ((first = false), new Response('{"code":8}', { status: 429, headers: { 'Retry-After': '2' } })) : answer(keyword('kebaya'))));
  const client = createTrendsClient({ fetch: limited.fetch, accessToken: ACCESS, rps: 100, counter: createRequestCounter(10), ...timing });
  assert.equal((await client.trends({ region: 'US', trendType: 'growing', interest: 'beauty', limit: 50 })).length, 1);
  assert.ok(sleeps.includes(2000), 'waited the 2 s Retry-After');
  assert.equal(limited.calls.length, 2);
  // A Retry-After too long to wait gives up instead of holding the cycle
  const long = createTrendsClient({ fetch: fakeFetch(() => new Response('', { status: 429, headers: { 'Retry-After': '600' } })).fetch, accessToken: ACCESS, rps: 100, counter: createRequestCounter(10), ...timing });
  await assert.rejects(long.trends({ region: 'US', trendType: 'growing', limit: 50 }), (error) => error.kind === 'rate');

  // A surge: every mapped interest at 2 requests a second, under a cap of 5
  clock = 0;
  const starts = [];
  const surge = fakeFetch(() => (starts.push(clock), answer(keyword('kebaya'))));
  const everything = Object.keys(PINTEREST_INTERESTS).map((category) => ({ tags: ['kebaya'], brandCategories: [category] }));
  const errors = [];
  await collectPinterestSignals(everything, collectDeps({ fetch: surge.fetch, config: config({ PINTEREST_RPS: '2', PINTEREST_DAILY_REQUEST_CAP: '800' }), counter: createRequestCounter(5), log: { ...quiet, error: (line) => errors.push(line) }, ...timing }));
  assert.equal(surge.calls.length, 5, 'never past the cap');
  assert.match(errors[0], /cap failure/);
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 500, 'at most 2 a second');
  // A cap below what a cycle can need keeps the source off
  const capped = fakeFetch();
  await collectPinterestSignals([fashionCard], collectDeps({ fetch: capped.fetch, config: config({ PINTEREST_DAILY_REQUEST_CAP: '3' }) }));
  assert.equal(capped.calls.length, 0);
  assert.ok(expectedCallsPerCycle(PINTEREST_INTERESTS, ['growing']) <= 800);
});

// 8 ------------------------------------------------------------------------
test('8. only Elias\'s own numbers leave the adapter: no raw body, no time series, nothing raw stored', async () => {
  const trends = normalizeTrends({ trends: [keyword('kebaya modern'), { keyword: '' }, 'junk'], extra: 'dropped' });
  assert.deepEqual(trends, [{ topic: 'kebaya modern', growth: { wow: 40, mom: 120, yoy: 300 }, relativeVolumeLatest: 95 }]);
  assert.equal(normalizeTrends({ nope: [] }), null);
  const signals = await collectPinterestSignals([fashionCard], collectDeps());
  const signal = signals.get(0);
  assert.deepEqual(Object.keys(signal).sort(), ['growth', 'score', 'topic']);
  const kept = JSON.stringify([trends, signal, storedSignal(signal, config())]);
  for (const raw of ['2026-11-01', 'time_series', 'demographics', 'predicted', 'has_prediction', '18-24']) assert.ok(!kept.includes(raw), raw);
  assert.deepEqual(Object.keys(pinterestRows([{ id: 'c1', pinterestSignal: { score: 0.6 } }])[0]).sort(), ['insight_id', 'line', 'score']);
  // The schema has no place for a response: one token row, one score and sentence per card
  const sql = read('supabase/migrations/20261130090000_pinterest.sql');
  assert.doesNotMatch(sql.replace(/--.*$/gm, ''), /jsonb|\bjson\b|keyword|time_series|response|payload/i);
  const table = sql.slice(sql.indexOf('create table public.insight_pinterest'), sql.indexOf('comment on table public.insight_pinterest'));
  assert.deepEqual([...table.matchAll(/^\s{2}(\w+) /gm)].map((m) => m[1]), ['insight_id', 'score', 'line']);
});

// 9 ------------------------------------------------------------------------
test('9. with PINTEREST_KEYWORDS_IN_CARDS false no Pinterest keyword reaches a card, its detail, a row or Arsip', async () => {
  const marker = 'zqxmarker';
  const net = fakeFetch(() => answer(keyword(`kebaya ${marker}`)));
  const card = { id: 'live-2026-11-30-1-kebaya', verdict: 'act', signal: 'Kebaya dipakai ulang untuk konten Lebaran.', whyItMatters: 'Momen ini dekat.', ...fashionCard };
  const signals = await collectPinterestSignals([card], collectDeps({ fetch: net.fetch }));
  assert.equal(signals.size, 1, 'the marker keyword matched in memory');
  const stored = { ...card, pinterestSignal: storedSignal(signals.get(0), config()) };
  // What the store writes, what the card and its detail render, and what Arsip saves (src/lib/archive.tsx)
  const arsip = { insightId: stored.id, title: stored.signal, tags: stored.tags, verdict: stored.verdict };
  const everything = JSON.stringify([stored, pinterestRows([stored]), pinterestLine(stored, true), pinterestAttribution(stored, true, 'Malaysia'), arsip]);
  assert.ok(!everything.includes(marker));
  assert.deepEqual(stored.pinterestSignal, { score: 0.6 });
  // Switched on, the keyword appears only inside Elias's sentence
  const allowed = storedSignal(signals.get(0), config({ PINTEREST_KEYWORDS_IN_CARDS: 'true' }));
  assert.equal(allowed.line, `Pencarian kebaya ${marker} di Pinterest Amerika Serikat naik 120% dibanding bulan sebelumnya.`);
  // A stored sentence is dropped on read while the flag is off (src/lib/insights/store.ts)
  assert.match(read('src/lib/insights/store.ts'), /const keywords = process\.env\.PINTEREST_KEYWORDS_IN_CARDS === 'true';\s*return new Map\(\s*\(data \?\? \[\]\)\.map\(\(row\) => \[row\.insight_id, keywords && row\.line \?/);
});

// 10 -----------------------------------------------------------------------
test('10. a Pinterest keyword never makes a card, and the guest feed never reads Pinterest data or a brand (BR-4)', async () => {
  const net = fakeFetch(() => answer(keyword('kebaya'), keyword('nasi goreng'), keyword('rumah minimalis')));
  assert.equal((await collectPinterestSignals([], collectDeps({ fetch: net.fetch }))).size, 0);
  assert.equal(net.calls.length, 0, 'no cards, no calls');
  const signals = await collectPinterestSignals([fashionCard, newsCard], collectDeps({ fetch: net.fetch }));
  assert.ok([...signals.keys()].every((i) => i === 0), 'only cards the cycle picked are weighed');
  // Guests: the page strips the field and keeps the stored order; RLS gives them no rows
  const page = read('src/app/page.tsx');
  assert.match(page, /pinterestSignal: _pinterestSignal/);
  assert.match(page, /const viewCards = flavour \? rankWithPinterest\([^)]*, PINTEREST_INTEGRATION_LIVE\)/);
  const sql = read('supabase/migrations/20261130090000_pinterest.sql');
  assert.match(sql, /on public\.insight_pinterest for select\s+to authenticated/);
  assert.doesNotMatch(sql, /to anon/);
  // Ranking never adds or drops a card
  const day = [0.2, undefined, 0.9].map((score, i) => ({ cycleDate: '2026-11-30', insight: { id: `c${i}`, verdict: 'act', ...(score && { pinterestSignal: { score } }) } }));
  assert.deepEqual(rankWithPinterest(day, true).map((card) => card.insight.id), ['c2', 'c0', 'c1']);
  // Stored scores move nothing while the integration isn't live
  assert.deepEqual(rankWithPinterest(day, false).map((card) => card.insight.id), ['c0', 'c1', 'c2']);
});

// 11 -----------------------------------------------------------------------
test('11. the attribution shows only when the integration is live and the card used a signal; never in a source picker', () => {
  const used = { pinterestSignal: { score: 0.4 } };
  assert.equal(pinterestAttribution(used, true, 'Malaysia'), 'Urutan tren ini juga mempertimbangkan data Pinterest Trends Malaysia. Elias tidak berafiliasi dengan Pinterest.');
  assert.equal(pinterestAttribution(used, false, 'Malaysia'), null);
  assert.equal(pinterestAttribution({}, true, 'Malaysia'), null);
  assert.equal(pinterestLine({ pinterestSignal: { score: 0.4, line: 'x' } }, false), null);
  // Not a source: no SourceId, so no picker, filter or chip can list it
  assert.doesNotMatch(read('src/lib/insights/types.ts').match(/export type SourceId =[^;]+;/)[0], /pinterest/i);
  const holders = files('src').filter((path) => read(rel(path)).includes('Elias tidak berafiliasi dengan Pinterest')).map(rel);
  assert.deepEqual(holders, ['src/lib/sources/pinterest/display.ts']);
  assert.match(pinterestAttributionText('Malaysia'), /tidak berafiliasi dengan Pinterest/);
});

// 12 -----------------------------------------------------------------------
test('12. no secret in logs, error messages, thrown errors or the client bundle', async () => {
  const thrown = [];
  const logs = await captureConsole(async () => {
    const echo = JSON.stringify({ code: 3, message: `invalid ${SECRET} ${REFRESH} ${ACCESS}` });
    const attempts = [
      // Token endpoint errors that echo secrets in their body, or fail with them in the message
      () => refreshTokens({ fetch: async () => new Response(echo, { status: 400 }), appId: '1', appSecret: SECRET, refreshToken: REFRESH }),
      () => refreshTokens({ fetch: async () => { throw new Error(`connect failed ${SECRET}`); }, appId: '1', appSecret: SECRET, refreshToken: REFRESH }),
      () => ensureValidAccessToken({ store: memoryStore(sealed(1)), key: KEY, minDaysLeft: 5, alert: (reason) => console.error(reason), refresh: (refreshToken) => refreshTokens({ fetch: async () => new Response(echo, { status: 401 }), appId: '1', appSecret: SECRET, refreshToken }) }),
      () => createTrendsClient({ fetch: async () => new Response(echo, { status: 500 }), accessToken: ACCESS, rps: 100, counter: createRequestCounter(5), sleep: async () => {} }).trends({ region: 'US', trendType: 'growing', limit: 50 }),
      // A store error whose details echo a row
      () => supabaseTokenStore(async () => ({ data: null, error: { code: '23514', message: `row ${ACCESS}`, details: `Failing row contains (${REFRESH})` } })).read(),
      () => decryptToken(sealed(1).accessTokenEnc, Buffer.alloc(32, 1).toString('base64')),
      () => refreshJob({ env: onEnv, store: memoryStore(sealed(1)), fetch: async () => new Response(echo, { status: 400 }), log: console.log, alert: (reason) => console.error(reason) }),
    ];
    for (const attempt of attempts) {
      try {
        await attempt();
        thrown.push('no error');
      } catch (error) {
        thrown.push(`${error.name}: ${error.message} ${JSON.stringify(error)}`);
      }
    }
    // The pipeline's own logging on failures
    await collectPinterestSignals([fashionCard], collectDeps({ fetch: async () => new Response(echo, { status: 503 }), log: console }));
    await collectPinterestSignals([fashionCard], collectDeps({ getAccessToken: async () => { throw new Error(`no ${REFRESH}`); }, log: console }));
  });
  assert.ok(thrown.every((line) => line !== 'no error'), 'every attempt failed');
  assertNoSecret(thrown.join('\n'), 'a thrown error');
  assertNoSecret(logs, 'the logs');
  assert.ok(logs.length > 0, 'the harness captured the logs');
  // Nothing Pinterest-secret is reachable from the browser
  for (const path of files('src')) {
    const source = read(rel(path));
    if (/^['"]use client['"]/.test(source)) assert.doesNotMatch(source, /sources\/pinterest|PINTEREST_/, rel(path));
    assert.doesNotMatch(source, /NEXT_PUBLIC_PINTEREST/, rel(path));
  }
  const bundle = files('.next/static', /\.js$/);
  for (const path of bundle) {
    const chunk = readFileSync(path, 'utf8');
    for (const name of ['PINTEREST_APP_SECRET', 'PINTEREST_TOKEN_ENCRYPTION_KEY', 'pinterest_token_', 'api.pinterest.com', ...secrets]) {
      assert.ok(!chunk.includes(name), `${rel(path)} holds ${name}`);
    }
  }
});

// 13 -----------------------------------------------------------------------
test('13. the OAuth bootstrap checks state, asks only for user_accounts:read and never prints a token', async () => {
  assert.equal(OAUTH_SCOPE, 'user_accounts:read');
  assert.throws(() => authorizationUrl({ appId: '1', redirectUri: 'http://localhost:8085/', scope: 'user_accounts:read,pins:read', state: 's' }));
  const tokenAnswer = { access_token: ACCESS, refresh_token: REFRESH, expires_in: 2_592_000, refresh_token_expires_in: 5_184_000, scope: 'user_accounts:read', token_type: 'bearer' };
  const run = async ({ answerState, granted = tokenAnswer, store = memoryStore() } = {}) => {
    const lines = [];
    const token = fakeFetch(() => Response.json(granted));
    let url;
    const result = runOAuthBootstrap({
      appId: '1234567',
      appSecret: SECRET,
      redirectUri: 'http://localhost:8085/',
      key: KEY,
      scope: OAUTH_SCOPE,
      store,
      fetch: token.fetch,
      log: (line) => lines.push(line),
      waitForCallback: async () => {
        url = new URL(lines[0].split('\n')[1]);
        return { code: 'fake-code', state: answerState ?? url.searchParams.get('state') };
      },
    });
    return { result, lines, token, store, url: () => url };
  };

  const ok = await run();
  await ok.result;
  assert.equal(ok.url().searchParams.get('scope'), 'user_accounts:read');
  assert.equal(ok.url().origin + ok.url().pathname, 'https://www.pinterest.com/oauth/');
  assert.ok(ok.url().searchParams.get('state').length >= 40);
  assert.equal(ok.token.calls.length, 1);
  assert.equal(ok.token.calls[0].init.body.includes('grant_type=authorization_code'), true);
  assert.equal(ok.store.calls.bootstrap, 1);
  assert.equal(decryptToken(ok.store.row().refreshTokenEnc, KEY), REFRESH);
  assertNoSecret(ok.lines.join('\n'), 'the bootstrap output');
  assert.match(ok.lines.at(-1), /Access token expires .+; refresh token expires .+\./);

  const forged = await run({ answerState: 'forged-state' });
  await assert.rejects(forged.result, /state did not match/);
  assert.equal(forged.token.calls.length, 0, 'no exchange');
  assert.equal(forged.store.calls.bootstrap, 0, 'nothing stored');

  const broader = await run({ granted: { ...tokenAnswer, scope: 'user_accounts:read,boards:read' } });
  await assert.rejects(broader.result, /more than user_accounts:read/);
  assert.equal(broader.store.calls.bootstrap, 0);

  const script = read('scripts/pinterest-oauth.mjs');
  assert.match(script, /scope: OAUTH_SCOPE/);
  assert.doesNotMatch(script, /\b(access|refresh)_?token/i);
});

// 14 -----------------------------------------------------------------------
test('14. new Indonesian copy: no emoji, no exclamation marks, claim first; no English UI copy on the card (LN-1)', () => {
  const lines = [
    pinterestAttributionText('Malaysia'),
    composePinterestLine({ score: 1, topic: 'Kebaya Modern!! 🌸', growth: { wow: 5, mom: 10_001, yoy: null } }, 'Malaysia'),
    composePinterestLine({ score: 0.5, topic: 'rumah minimalis', growth: { wow: 5, mom: 95, yoy: null } }, 'Filipina'),
  ];
  assert.equal(lines[1], 'Pencarian Kebaya Modern di Pinterest Malaysia naik lebih dari 10.000% dibanding bulan sebelumnya.');
  for (const line of lines) {
    assert.doesNotMatch(line, /\p{Emoji_Presentation}/u, line);
    assert.doesNotMatch(line, /!/, line);
    assert.doesNotMatch(line, /\?/, line);
    assert.doesNotMatch(line, /^(Halo|Hai|Selamat)/, line);
  }
  assert.equal(composePinterestLine({ score: 1, topic: '🌸!!', growth: { wow: 1, mom: 50, yoy: 1 } }, 'Amerika Serikat'), null);
  // The card writes no Pinterest copy of its own: all of it comes from ./display
  const card = read('src/components/beranda/InsightCard.tsx').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
  assert.doesNotMatch(card.replace(/PINTEREST_INTEGRATION_LIVE|pinterest\w*/gi, ''), /Pinterest/i);
});

test('the verified API facts the adapter relies on (v5.32.0)', () => {
  assert.equal(SUPPORTED_REGIONS.length, 28);
  assert.ok(!SUPPORTED_REGIONS.includes('ID'), 'Indonesia is not listed, and the live API rejected it (docs/pinterest-verification.md)');
  // The United States by default (Malaysia until 2 Dec 2026), always named, never Indonesia
  const defaults = readPinterestConfig({});
  assert.equal(defaults.region, 'US');
  assert.ok(defaults.regionSupported);
  assert.equal(defaults.regionName, 'Amerika Serikat');
  assert.equal(readPinterestConfig({ PINTEREST_REGION: 'MY' }).regionName, 'Malaysia');
  assert.equal(INTERESTS.length, 24);
  for (const interests of Object.values(PINTEREST_INTERESTS)) for (const interest of interests) assert.ok(INTERESTS.includes(interest), interest);
  assert.match(readPinterestConfig({ ...onEnv, PINTEREST_REGION: 'ID' }).problems.join(), /ID is not a supported Trends region/);
  assert.ok(matchesTags(['kebaya'], 'kebaya modern'));
  assert.ok(!matchesTags(['viral', 'tren'], 'viral tren 2026'), 'generic tags never match');
  // Category words never tie a card to a keyword (a baju lebaran card met "mens winter fashion" on 2 Dec 2026)
  assert.ok(!matchesTags(['baju lebaran', 'fashion', 'pakaian', 'lebaran'], 'mens winter fashion'));
  assert.ok(!matchesTags(['kuliner', 'resep', 'makanan'], 'easy dinner recipes'));
  // Seasons and named things still do
  assert.ok(matchesTags(['dekorasi natal', 'christmas'], 'christmas tree decor'));
  assert.ok(matchesTags(['iphone', 'hp'], 'iphone christmas wallpaper'));
  assert.ok(!matchesTags(['kopi'], 'kopiah putih'), 'whole words only');
});
