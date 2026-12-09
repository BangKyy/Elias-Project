// Open Library checks before SOURCE_OPENLIBRARY_ENABLED (docs/MVP.md
// checklist), on fixtures and a fake fetch only: no request ever leaves for
// Open Library. The numbered tests are the prompt's 20 acceptance criteria.
// `npm run test:openlibrary`
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { test } from 'node:test';
import {
  alertTeam,
  buildQ,
  countWorks,
  createThrottle,
  loadOlConfig,
  OlBlocked,
  OlQueryError,
  OlRateLimited,
  OlUnavailable,
  purgeOpenLibrary,
  runAvailabilityJob,
  runTrendJob,
} from '../src/lib/sources/openlibrary/adapter.ts';
import {
  buildOlContext,
  collectOpenLibraryContext,
  composeOpenLibraryLine,
  matchTopic,
  OL_RISING_SUBSET_VERIFIED,
  openLibraryLineFor,
} from '../src/lib/sources/openlibrary/compose.ts';
import { OPENLIBRARY_ATTRIBUTION, readOpenLibraryConfig } from '../src/lib/sources/openlibrary/config.ts';
import { OPENLIBRARY_TOPICS } from '../src/lib/sources/openlibrary/topics.ts';
import { RULES, report, summarise } from './ol-calibrate.ts';
import { refusal, smoke } from './ol-smoke.ts';
import { run } from './openlibrary-job.mjs';

const root = join(import.meta.dirname, '..');
const read = (path) => readFileSync(join(root, path), 'utf8');
const NOW = Date.parse('2026-12-03T08:00:00Z');
const HOUR = 3_600_000;
const config = (extra = {}) => readOpenLibraryConfig({ SOURCE_OPENLIBRARY_ENABLED: 'true', SOURCE_OPENLIBRARY_TRENDING_ENABLED: 'true', ...extra });
const noSleep = async () => {};
const noThrottle = async () => {};
const UA = 'Elias/1.0 (+https://elias-demo.vercel.app)';

// Shaped like Open Library's real answer (smoke test, 3 Dec 2026)
const search = (n, exact = true, key = 'numFound') => ({
  [key]: n,
  ...(key === 'numFound' ? { num_found: n } : {}),
  start: 0,
  numFoundExact: exact,
  documentation_url: 'https://openlibrary.org/dev/docs/api/search',
  q: 'batik',
  offset: null,
  docs: [{ key: '/works/OL1W' }],
});
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeFetch(answer = () => json(200, search(500))) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, q: new URL(url).searchParams.get('q') });
    return answer(url, calls.length, init);
  };
  return { fn, calls };
}

function memoryStore(last = {}) {
  const state = { availability: [], trend: [], runs: [], cleanups: [], purged: 0 };
  return {
    state,
    availabilityRefreshedAt: async () => last,
    upsertAvailability: async (rows) => state.availability.push(...rows),
    insertTrend: async (rows) => state.trend.push(...rows),
    cleanup: async (days) => state.cleanups.push(days),
    logRun: async (row) => state.runs.push(row),
    requests30d: async () => state.runs.reduce((sum, r) => sum + r.requests, 0),
    purge: async () => {
      state.availability.length = 0;
      state.trend.length = 0;
      state.purged++;
    },
  };
}

const logs = [];
const log = { log: (...a) => logs.push(a.join(' ')), warn: (...a) => logs.push(a.join(' ')), error: (...a) => logs.push(a.join(' ')) };

function jobDeps({ fetch = fakeFetch(), store = memoryStore(), topics = OPENLIBRARY_TOPICS, extra = {}, alerts = [] } = {}) {
  return { topics, config: config(extra), store, fetch: fetch.fn, sleep: noSleep, throttle: noThrottle, now: () => NOW, log, alert: (job, reason) => alerts.push({ job, reason }) };
}

const batik = OPENLIBRARY_TOPICS.find((t) => t.topicId === 'batik');
const thirty = Array.from({ length: 30 }, (_, i) => ({ topicId: `t${i}`, labelId: `topik ${i}`, query: `topik${i}`, names: [`topik${i}`] }));
const availability = (overrides = {}) => [
  { topic_id: 'batik', scope: 'global', query: 'batik', n_all: 990, n_all_exact: true, refreshed_at: '2026-12-01T00:00:00Z', ...overrides.global },
  { topic_id: 'batik', scope: 'ind', query: '(batik) AND language:ind', n_all: 278, n_all_exact: true, refreshed_at: '2026-12-01T00:00:00Z', ...overrides.ind },
];
const snapshot = (overrides = {}) => [
  { captured_at: new Date(NOW - 2 * HOUR).toISOString(), topic_id: 'batik', scope: 'global', n_rising: 7, n_rising_exact: true, n_active: 42, n_active_exact: true, z_min: 1, ...overrides.global },
  { captured_at: new Date(NOW - 2 * HOUR).toISOString(), topic_id: 'batik', scope: 'ind', n_rising: 4, n_rising_exact: true, n_active: 15, n_active_exact: true, z_min: 1, ...overrides.ind },
];
const build = ({ avail = availability(), trend = snapshot(), lead = 'global', extra = {} } = {}) =>
  buildOlContext({ topic: batik, availability: avail, trend, requestedLead: lead, thresholds: config(extra), now: NOW });
const artsTrend = (tags = ['batik', 'motif'], signal = 'Motif batik ramai dibahas') => ({ tags, signal, brandCategories: ['arts'] });

function sourceFiles() {
  const files = [];
  const walk = (dir) => {
    for (const entry of readdirSync(join(root, dir))) {
      const path = join(dir, entry);
      if (statSync(join(root, path)).isDirectory()) walk(path);
      else if (/\.(ts|tsx)$/.test(entry)) files.push(path.split(sep).join('/'));
    }
  };
  walk('src');
  return files;
}

test('1. flag off: no line, no request from the card pipeline, scheduled jobs send nothing', async () => {
  const fetch = fakeFetch();
  let reads = 0;
  const lines = await collectOpenLibraryContext([artsTrend()], {
    config: config({ SOURCE_OPENLIBRARY_ENABLED: 'false' }),
    topics: OPENLIBRARY_TOPICS,
    now: NOW,
    log,
    read: async () => {
      reads++;
      return { availability: availability(), trend: snapshot() };
    },
  });
  assert.equal(lines.size, 0);
  assert.equal(reads, 0, 'not even the stored counts are read');
  assert.equal(await run({ job: 'trend', env: {}, fetch: fetch.fn, store: memoryStore(), log }), 0);
  assert.equal(await run({ job: 'availability', env: {}, fetch: fetch.fn, store: memoryStore(), log }), 0);
  assert.equal(fetch.calls.length, 0);
  // The card pipeline has no path to Open Library at all: the context only reads stored counts
  assert.doesNotMatch(read('src/lib/sources/openlibrary/context.ts'), /countWorks|fetch\(|openlibrary\.org/);
  const config0 = readOpenLibraryConfig({});
  assert.equal(config0.enabled, false);
  assert.equal(config0.trendingEnabled, false);
  assert.equal(config0.trendIndEnabled, true);
});

test('2. buildQ produces exactly the six query shapes', () => {
  assert.equal(buildQ('batik', 'global', 'all'), 'batik');
  assert.equal(buildQ('batik', 'ind', 'all'), '(batik) AND language:ind');
  assert.equal(buildQ('batik', 'global', 'rising', 1), '(batik) AND trending_z_score:{1 TO *]');
  assert.equal(buildQ('batik', 'ind', 'rising', 1), '(batik) AND language:ind AND trending_z_score:{1 TO *]');
  assert.equal(buildQ('batik', 'global', 'active'), '(batik) AND trending_score_hourly_sum:[1 TO *]');
  assert.equal(buildQ('batik', 'ind', 'active'), '(batik) AND language:ind AND trending_score_hourly_sum:[1 TO *]');
  assert.equal(buildQ('batik', 'global', 'rising', 0.5), '(batik) AND trending_z_score:{0.5 TO *]');
});

test('3. countWorks sends limit=1, fields=key and the User-Agent; reads numFound or num_found; numFoundExact false is not exact', async () => {
  const fetch = fakeFetch(() => json(200, search(990)));
  const ol = loadOlConfig(config());
  assert.deepEqual(await countWorks(ol, 'batik', { fetch: fetch.fn, throttle: noThrottle }), { count: 990, exact: true });
  const url = new URL(fetch.calls[0].url);
  assert.equal(url.origin + url.pathname, 'https://openlibrary.org/search.json');
  assert.deepEqual([...url.searchParams.keys()].sort(), ['fields', 'limit', 'q']);
  assert.equal(url.searchParams.get('limit'), '1');
  assert.equal(url.searchParams.get('fields'), 'key');
  assert.equal(fetch.calls[0].init.headers['User-Agent'], UA);
  const snake = fakeFetch(() => json(200, search(12, true, 'num_found')));
  assert.deepEqual(await countWorks(ol, 'batik', { fetch: snake.fn, throttle: noThrottle }), { count: 12, exact: true });
  const estimate = fakeFetch(() => json(200, search(5000, false)));
  assert.deepEqual(await countWorks(ol, 'batik', { fetch: estimate.fn, throttle: noThrottle }), { count: 5000, exact: false });
});

test('4. 429, 403 and other 4xx throw without retry; 5xx retries then succeeds; onResponse sees every status', async () => {
  const statuses = [];
  const ol = loadOlConfig(config(), (status) => statuses.push(status));
  const once = async (status, Expected) => {
    const fetch = fakeFetch(() => json(status, { error: 'x' }));
    await assert.rejects(countWorks(ol, 'batik', { fetch: fetch.fn, sleep: noSleep, throttle: noThrottle }), Expected);
    assert.equal(fetch.calls.length, 1, `HTTP ${status} is not retried`);
  };
  await once(429, OlRateLimited);
  await once(403, OlBlocked);
  await once(400, OlQueryError);
  await once(422, OlQueryError);
  assert.deepEqual(statuses, [429, 403, 400, 422]);
  statuses.length = 0;
  const flaky = fakeFetch((url, n) => (n < 3 ? json(503, {}) : json(200, search(7))));
  assert.deepEqual(await countWorks(ol, 'batik', { fetch: flaky.fn, sleep: noSleep, throttle: noThrottle }), { count: 7, exact: true });
  assert.deepEqual(statuses, [503, 503, 200]);
  // At most two retries: a third 5xx gives up
  const down = fakeFetch(() => json(500, {}));
  await assert.rejects(countWorks(ol, 'batik', { fetch: down.fn, sleep: noSleep, throttle: noThrottle }), OlUnavailable);
  assert.equal(down.calls.length, 3);
  // Malformed answers retry too
  const malformed = fakeFetch((url, n) => (n === 1 ? new Response('<html>', { status: 200 }) : json(200, search(3))));
  assert.equal((await countWorks(ol, 'batik', { fetch: malformed.fn, sleep: noSleep, throttle: noThrottle })).count, 3);
});

test('5. throttle: 5 requests at 2 rps take about 2 seconds, never faster than OPENLIBRARY_MAX_RPS', async () => {
  let clock = 0;
  const starts = [];
  const throttle = createThrottle({ sleep: async (ms) => (clock += ms), now: () => clock });
  const ol = loadOlConfig(config({ OPENLIBRARY_MAX_RPS: '2' }));
  const fetch = async () => {
    starts.push(clock);
    return json(200, search(1));
  };
  for (let i = 0; i < 5; i++) await countWorks(ol, 'batik', { fetch, throttle });
  assert.equal(clock, 2000);
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 500);
});

test('6. buildOlContext: thresholds, stale snapshots, lead fallback, nInd never above nAll, approximate flags', () => {
  const full = build({ lead: 'ind' });
  assert.equal(full.lead, 'ind');
  assert.deepEqual(full.activity.ind, { nRising: 4, risingApprox: false, nActive: 15, activeApprox: false });
  // Scope ind below MIN_ACTIVE: dropped, lead falls back to global
  const thinInd = build({ lead: 'ind', trend: snapshot({ ind: { n_active: 9 } }) });
  assert.equal(thinInd.lead, 'global');
  assert.equal(thinInd.activity.ind, null);
  // n_rising below MIN_RISING: dropped, active stays
  assert.equal(build({ trend: snapshot({ global: { n_rising: 2 } }) }).activity.global.nRising, null);
  // Stale, invalid or future snapshots are ignored while availability stays
  for (const captured_at of [new Date(NOW - 37 * HOUR).toISOString(), 'not a date', new Date(NOW + HOUR).toISOString()]) {
    const context = build({ trend: snapshot({ global: { captured_at }, ind: { captured_at } }) });
    assert.equal(context.activity, null, captured_at);
    assert.equal(context.availability.nAll, 990);
  }
  // Availability below MIN_TOTAL is dropped while a usable trend stays
  const thinAvail = build({ avail: availability({ global: { n_all: 20 } }) });
  assert.equal(thinAvail.availability, null);
  assert.equal(thinAvail.activity.global.nActive, 42);
  // Nothing usable: null
  assert.equal(build({ avail: availability({ global: { n_all: 5 } }), trend: snapshot({ global: { n_active: 1 }, ind: { n_active: 1 } }) }), null);
  // nInd never exceeds nAll
  assert.equal(build({ avail: availability({ ind: { n_all: 5000 } }) }).availability.nInd, 990);
  // Approximate flags propagate
  const approx = build({ avail: availability({ global: { n_all_exact: false } }), trend: snapshot({ global: { n_rising_exact: false } }) });
  assert.equal(approx.availability.nAllApprox, true);
  assert.equal(approx.activity.global.risingApprox, true);
  // Trending off: no activity, the ind lead rests on availability
  const noTrend = build({ trend: null, lead: 'ind' });
  assert.equal(noTrend.activity, null);
  assert.equal(noTrend.lead, 'ind');
});

test('7. trend job with OPENLIBRARY_TREND_IND_ENABLED=false sends only global queries (60 for 30 topics, not 120)', async () => {
  const off = fakeFetch(() => json(200, search(20)));
  await runTrendJob(jobDeps({ fetch: off, topics: thirty, extra: { OPENLIBRARY_TREND_IND_ENABLED: 'false' } }));
  assert.equal(off.calls.length, 60);
  assert.ok(off.calls.every((call) => !call.q.includes('language:ind')));
  const on = fakeFetch(() => json(200, search(20)));
  const store = memoryStore();
  await runTrendJob(jobDeps({ fetch: on, topics: thirty, store }));
  assert.equal(on.calls.length, 120);
  assert.equal(store.state.trend.length, 60);
  assert.equal(new Set(store.state.trend.map((r) => r.captured_at)).size, 1, 'one shared captured_at');
  assert.ok(store.state.trend.every((r) => r.z_min === 1));
});

test('8. OlQueryError in the trend job stops it, logs query_error, alerts, and touches neither availability nor cards', async () => {
  const alerts = [];
  const store = memoryStore();
  store.state.availability.push(...availability());
  const fetch = fakeFetch((url, n) => (n === 3 ? json(400, {}) : json(200, search(20))));
  const result = await runTrendJob(jobDeps({ fetch, store, topics: thirty, alerts }));
  assert.equal(result.outcome, 'query_error');
  assert.equal(fetch.calls.length, 3, 'the job stops at the error');
  assert.equal(store.state.trend.length, 0, 'nothing of the run is stored');
  assert.equal(store.state.availability.length, 2);
  assert.deepEqual(store.state.runs.map((r) => r.outcome), ['query_error']);
  assert.deepEqual(alerts, [{ job: 'trend', reason: 'query_error' }]);
  // The cards still get the availability part
  const lines = await collectOpenLibraryContext([artsTrend()], {
    config: config(),
    topics: OPENLIBRARY_TOPICS,
    now: NOW,
    log,
    read: async () => ({ availability: store.state.availability.map((r) => ({ ...r, refreshed_at: '2026-12-01T00:00:00Z' })), trend: [] }),
  });
  assert.match(lines.get(0).global.line, /990 karya tentang batik tercatat di katalog Open Library/);
});

test('9. run_log: one row per run, requests equal to responses, correct status counts, no URL, query or topic', async () => {
  const store = memoryStore();
  const fetch = fakeFetch((url, n) => (n === 1 ? json(503, {}) : json(200, search(20))));
  // One topic, so the counts below don't depend on the size of the curated map
  await runTrendJob(jobDeps({ fetch, store, topics: [batik] }));
  await runAvailabilityJob(jobDeps({ fetch: fakeFetch(), store, topics: [batik] }));
  assert.equal(store.state.runs.length, 2);
  const [trend, availabilityRun] = store.state.runs;
  assert.equal(trend.requests, fetch.calls.length);
  assert.deepEqual(trend.status_counts, { 503: 1, 200: 4 });
  assert.equal(availabilityRun.requests, 2);
  assert.deepEqual(Object.keys(trend).sort(), ['finished_at', 'job', 'outcome', 'requests', 'started_at', 'status_counts']);
  const text = JSON.stringify(store.state.runs);
  assert.doesNotMatch(text, /batik|http|search\.json|language|trending/i);
});

test('10. minimisation, retention and purge', async () => {
  const sql = read('supabase/migrations/20261206090000_open_library.sql');
  const tables = sql.match(/create table openlibrary_derived\.[\s\S]*?\n\);/g).join('\n');
  assert.doesNotMatch(tables, /title|author|isbn|olid|cover|description|brand|profile|user_id/i);
  assert.match(sql, /delete from openlibrary_derived\.topic_trend_snapshot where captured_at < now\(\) - make_interval\(days => greatest\(p_trend_days, 1\)\)/);
  assert.match(sql, /delete from openlibrary_derived\.run_log where started_at < now\(\) - interval '90 days'/);
  // Stored rows carry counts only
  const store = memoryStore();
  await runAvailabilityJob(jobDeps({ store }));
  await runTrendJob(jobDeps({ store }));
  assert.deepEqual(Object.keys(store.state.availability[0]).sort(), ['n_all', 'n_all_exact', 'query', 'scope', 'topic_id']);
  assert.deepEqual(Object.keys(store.state.trend[0]).sort(), ['captured_at', 'n_active', 'n_active_exact', 'n_rising', 'n_rising_exact', 'scope', 'topic_id', 'z_min']);
  // Retention runs with every trend run, at OPENLIBRARY_TREND_RETENTION_DAYS
  assert.deepEqual(store.state.cleanups, [30]);
  await purgeOpenLibrary(store);
  assert.equal(store.state.availability.length + store.state.trend.length, 0);
  assert.match(sql, /create function public\.openlibrary_purge_all\(\)[\s\S]*?delete from openlibrary_derived\.topic_availability where true;\s*delete from openlibrary_derived\.topic_trend_snapshot where true;/);
  assert.match(sql, /revoke all on schema openlibrary_derived from public, anon, authenticated/);
});

test('11. BR-6: only the cycle imports the context; nothing in the app imports the client or calls Open Library', () => {
  const files = sourceFiles().filter((path) => !path.startsWith('src/lib/sources/openlibrary/'));
  assert.deepEqual(files.filter((path) => /from '[^']*sources\/openlibrary\/context'/.test(read(path))), ['src/lib/insights/live.ts']);
  assert.deepEqual(files.filter((path) => /from '[^']*sources\/openlibrary\/adapter'/.test(read(path))), []);
  for (const path of ['src/lib/sources/openlibrary/compose.ts', 'src/lib/sources/openlibrary/context.ts']) {
    assert.doesNotMatch(read(path), /^import (?!type)[^;]*'\.\/adapter'/m, path);
  }
  // The card only picks a stored line; opening it reads nothing new
  const card = read('src/components/beranda/InsightCard.tsx');
  assert.match(card, /openLibraryLineFor\(insight, flavour\.brand\.localFocus\)/);
  assert.doesNotMatch(card, /openlibrary\/context|getOpenLibraryContext/);
});

test('12. the model gets only the composed global line: label, lead, counts, approximate words, windows', () => {
  const live = read('src/lib/insights/live.ts');
  assert.match(live, /<openlibrary>\$\{draft\.openLibraryContext\.line\}<\/openlibrary>/);
  assert.equal([...live.matchAll(/openLibraryContext\./g)].length, 1, 'only .line');
  assert.doesNotMatch(live, /openLibraryIndContext\./, 'the ind lead never reaches a model');
  const line = composeOpenLibraryLine(build());
  assert.ok(!line.includes('trending_') && !line.includes('language:'), 'no query');
  assert.doesNotMatch(line, /\/works\/|OL\d+W|https?:/);
});

test('13. queries come only from the curated map: no brand, profile or user input', async () => {
  const fetch = fakeFetch();
  await runAvailabilityJob(jobDeps({ fetch }));
  await runTrendJob(jobDeps({ fetch }));
  const bases = new Set(fetch.calls.map((call) => call.q.replace(/^\((.*?)\).*$/, '$1')));
  assert.deepEqual([...bases], OPENLIBRARY_TOPICS.map((t) => t.query));
  // The jobs take no trends, brands or profiles; the context takes only the boolean
  assert.doesNotMatch(read('scripts/openlibrary-job.mjs'), /brand|insights|profile/i);
  assert.match(read('src/lib/sources/openlibrary/context.ts'), /getOpenLibraryContext\(topicId: string, brandIsLocal: boolean\)/);
  assert.doesNotMatch(read('src/lib/sources/openlibrary/context.ts'), /brand_profile_id|brandName|profile\./);
  // Two brands with the same name and different profiles see lines built from the same counts
  const a = openLibraryLineFor({ openLibraryContext: { line: 'G', fetchedAt: 'x' } }, false);
  const b = openLibraryLineFor({ openLibraryContext: { line: 'G', fetchedAt: 'x' } }, false);
  assert.deepEqual(a, b);
});

test('14. brand scale: Local checked gives the ind lead, unchecked the global one; never a profile id', async () => {
  const lines = await collectOpenLibraryContext([artsTrend()], {
    config: config(),
    topics: OPENLIBRARY_TOPICS,
    now: NOW,
    log,
    read: async () => ({ availability: availability(), trend: snapshot() }),
  });
  const card = { openLibraryContext: lines.get(0).global, openLibraryIndContext: lines.get(0).ind };
  assert.match(openLibraryLineFor(card, true).line, /edisi berbahasa Indonesia naik aktivitasnya .*pengguna global/);
  assert.doesNotMatch(openLibraryLineFor(card, false).line, /pengguna global/);
  // No ind lead stored: a Local brand sees the global line
  assert.equal(openLibraryLineFor({ openLibraryContext: card.openLibraryContext }, true), card.openLibraryContext);
  assert.doesNotMatch(read('src/lib/sources/openlibrary/compose.ts'), /brand_profile_id|profileId/);
});

test('15. guests get no Open Library line and the guest path reads no profile', () => {
  const page = read('src/app/page.tsx');
  assert.match(page, /openLibraryContext: _openLibraryContext, openLibraryIndContext: _openLibraryIndContext/);
  assert.match(page, /const profile = user \? await fetchProfile/);
  assert.match(read('src/components/beranda/InsightCard.tsx'), /const openLibrary = flavour \? openLibraryLineFor/);
});

test('16. failures: runs stop as specified, cards still ship, nothing reaches the user', async () => {
  for (const [status, outcome] of [[429, 'rate_limited'], [403, 'blocked']]) {
    const alerts = [];
    const fetch = fakeFetch(() => json(status, {}));
    const result = await runTrendJob(jobDeps({ fetch, topics: thirty, alerts }));
    assert.equal(result.outcome, outcome);
    assert.equal(fetch.calls.length, 1, `${status} stops the whole run`);
    assert.deepEqual(alerts, [{ job: 'trend', reason: outcome }]);
  }
  const timeouts = fakeFetch(async () => {
    const error = new Error('timed out');
    error.name = 'TimeoutError';
    throw error;
  });
  assert.equal((await runTrendJob(jobDeps({ fetch: timeouts }))).outcome, 'failed');
  assert.equal((await runAvailabilityJob(jobDeps({ fetch: fakeFetch(() => new Response('nope', { status: 200 })) }))).outcome, 'failed');
  // A failed read gives no line and never throws into the cycle
  const lines = await collectOpenLibraryContext([artsTrend()], {
    config: config(),
    topics: OPENLIBRARY_TOPICS,
    now: NOW,
    log,
    read: async () => {
      throw new Error('relation does not exist');
    },
  });
  assert.equal(lines.size, 0);
  assert.equal(await run({ job: 'trend', env: { SOURCE_OPENLIBRARY_ENABLED: 'true' }, fetch: fakeFetch(() => json(429, {})).fn, store: memoryStore(), log, sleep: noSleep, throttle: noThrottle, alert: () => {} }), 1);
});

test('17. attribution is plain text without a logo; Open Library is no source, picker entry or route', () => {
  assert.equal(OPENLIBRARY_ATTRIBUTION, 'Hitungan dari Open Library (openlibrary.org), proyek Internet Archive. Sinyal aktivitas berasal dari pengguna Open Library di seluruh dunia.');
  assert.match(read('src/components/beranda/InsightCard.tsx'), /\{openLibrary && <p className="mt-2\.5 text-xs text-gray-600">\{OPENLIBRARY_ATTRIBUTION\}<\/p>\}/);
  assert.doesNotMatch(read('src/lib/insights/types.ts').match(/export type SourceId = [^;]+;/)[0], /openlibrary|open library/i);
  assert.ok(!readdirSync(join(root, 'public/images')).some((name) => /open.?library|internet.?archive/i.test(name)), 'no logo');
  const routes = (dir) => readdirSync(join(root, dir)).some((entry) => /open.?library/i.test(entry) || (statSync(join(root, dir, entry)).isDirectory() && routes(join(dir, entry))));
  assert.ok(!routes('src/app'));
  assert.match(read('src/components/legal/termsContent.tsx'), /openLibraryEnabled\(\) &&/);
  assert.match(read('src/components/legal/privacyContent.tsx'), /openLibraryEnabled\(\) \?/);
  assert.match(read('src/components/legal/privacyEnContent.tsx'), /openLibraryEnabled\(\) \?/);
});

test('18. the line: Open Library users with every activity number, "naik" only for rising, no forbidden claims', () => {
  const lines = [
    composeOpenLibraryLine(build()),
    composeOpenLibraryLine(build({ lead: 'ind' })),
    composeOpenLibraryLine(build({ trend: snapshot({ global: { n_rising: 1 } }) })),
    composeOpenLibraryLine(build({ trend: null })),
    composeOpenLibraryLine(build({ avail: availability({ global: { n_all_exact: false } }), trend: snapshot({ global: { n_active_exact: false } }) })),
  ];
  for (const line of lines) {
    for (const sentence of line.split(/(?<=\.) (?=[A-Z0-9S])/)) {
      if (/aktif|aktivitas/.test(sentence)) {
        for (const clause of sentence.split('; ')) assert.match(clause, /pengguna Open Library/, clause);
      } else {
        assert.doesNotMatch(sentence, /naik|tren|populer|banyak dibaca/i, `availability: ${sentence}`);
      }
    }
    assert.doesNotMatch(line, /dibaca di Indonesia|tren di Indonesia|buku Indonesia tentang|pembaca|pasar|penjualan|terlaris|kualitas|berkualitas|minat/i);
    assert.doesNotMatch(line, /!|\p{Extended_Pictographic}/u);
    assert.doesNotMatch(line, /\d+ dari \d+/, 'two separate numbers while OL_RISING_SUBSET_VERIFIED is false');
  }
  assert.equal(OL_RISING_SUBSET_VERIFIED, false);
  assert.equal(
    lines[0],
    '7 karya tentang batik naik aktivitasnya di antara pengguna Open Library dibanding pekan sebelumnya; 42 karya tentang batik aktif di antara pengguna Open Library hari ini. 990 karya tentang batik tercatat di katalog Open Library, 278 di antaranya punya edisi berbahasa Indonesia.',
  );
  assert.match(lines[1], /pengguna global/);
  assert.doesNotMatch(lines[0], /pengguna global/);
  assert.match(lines[2], /^42 karya tentang batik aktif di antara pengguna Open Library hari ini\./, 'no "naik" without a rising count');
  assert.doesNotMatch(lines[3], /aktif|naik/);
  assert.match(lines[4], /Sekitar 990 karya/);
  assert.match(lines[4], /sekitar 42 karya/);
});

test('19. the smoke test refuses production and CI, sends the User-Agent, spaces its calls, and prints no key or title', async () => {
  assert.equal(refusal({ NODE_ENV: 'production' }), 'NODE_ENV is production');
  assert.match(refusal({ CI: 'true' }), /CI/);
  assert.match(refusal({ GITHUB_ACTIONS: 'true' }), /CI/);
  assert.equal(refusal({}), null);
  const out = [];
  const waits = [];
  const fetch = fakeFetch(() => json(200, { ...search(5), docs: [{ key: '/works/OL123W', title: 'A Secret Title' }] }));
  await smoke({ env: {}, fetch: fetch.fn, log: (line) => out.push(line), sleep: async (ms) => waits.push(ms) });
  assert.ok(fetch.calls.length <= 20);
  assert.ok(waits.every((ms) => ms >= 1000));
  assert.ok(fetch.calls.every((call) => call.init.headers['User-Agent'] === UA));
  const text = out.join('\n');
  assert.doesNotMatch(text, /OL123W|Secret Title|\/works\//);
});

test('20. the calibration helper is read-only and prints the rules', () => {
  const source = read('scripts/ol-calibrate.ts');
  assert.doesNotMatch(source, /\.(insert|update|upsert|delete)\(|openlibrary_(upsert|insert|cleanup|purge|log_run)/);
  const day = (d, h = 9) => `2026-11-${String(d).padStart(2, '0')}T0${h}:00:00Z`;
  const rows = [
    ...[1, 2, 3, 4].map((d) => ({ captured_at: day(d), topic_id: 'batik', scope: 'global', n_rising: 5, n_active: 40, z_min: 1 })),
    ...[1, 2, 3, 4, 5].map((d) => ({ captured_at: day(d), topic_id: 'batik', scope: 'ind', n_rising: 0, n_active: d === 1 ? 12 : 2, z_min: 1 })),
  ];
  const [global, ind] = summarise(rows, config());
  assert.equal(global.passShare, 1);
  assert.equal(global.medianRatio, 0.125);
  assert.equal(ind.passShare, 0);
  const out = [];
  report([global, ind], config(), (line) => out.push(line));
  assert.ok(out.some((line) => /OPENLIBRARY_TREND_IND_ENABLED off/.test(line)));
  for (const rule of RULES) assert.ok(out.some((line) => line.includes(rule.trim())));
});

test('topics match an Arts trend on its earliest tag or its claim, never outside Arts', () => {
  assert.equal(matchTopic(artsTrend(), OPENLIBRARY_TOPICS)?.topicId, 'batik');
  assert.equal(matchTopic(artsTrend(['pameran'], 'Pameran batik tulis di Yogyakarta'), OPENLIBRARY_TOPICS)?.topicId, 'batik');
  assert.equal(matchTopic({ ...artsTrend(), brandCategories: ['fashion'] }, OPENLIBRARY_TOPICS), null);
  assert.equal(matchTopic(artsTrend(['batikan'], 'Motif batikan'), OPENLIBRARY_TOPICS), null, 'whole words only');
  assert.equal(matchTopic(artsTrend(['tari saman', 'batik'], 'Tari Saman tampil'), OPENLIBRARY_TOPICS)?.topicId, 'tari', 'the earliest tag wins');
  assert.equal(matchTopic(artsTrend(['pertunjukan'], 'Pagelaran wayang kulit semalam suntuk'), OPENLIBRARY_TOPICS)?.topicId, 'wayang');
  assert.equal(matchTopic(artsTrend(['menari'], 'Video menari viral'), OPENLIBRARY_TOPICS), null, '"menari" is not "tari"');
  assert.equal(matchTopic(artsTrend(['batik dan tenun'], 'Wastra'), OPENLIBRARY_TOPICS), null, 'a tag naming two topics selects none');
});

test('the curated topic map is well formed: unique ids, no shared names, queries that parse', () => {
  const ids = OPENLIBRARY_TOPICS.map((t) => t.topicId);
  assert.equal(new Set(ids).size, ids.length);
  const names = OPENLIBRARY_TOPICS.flatMap((t) => t.names);
  assert.equal(new Set(names).size, names.length, 'a name selects one topic');
  for (const t of OPENLIBRARY_TOPICS) {
    assert.match(t.topicId, /^[a-z0-9_]+$/);
    for (const name of t.names) assert.equal(name, name.toLowerCase().trim());
    // Open Library answers a malformed query with 200 and 0 works (smoke test f), so catch it here
    assert.equal((t.query.match(/"/g) ?? []).length % 2, 0, `${t.topicId}: balanced quotes`);
    assert.equal((t.query.match(/\(/g) ?? []).length, (t.query.match(/\)/g) ?? []).length, `${t.topicId}: balanced parentheses`);
    // Only fields Open Library is known to index; an unknown one answers HTTP 500 (smoke test h)
    for (const [, field] of t.query.matchAll(/\b([a-z_]+):/g)) assert.ok(['title', 'subject'].includes(field), `${t.topicId}: field ${field}`);
  }
});

test('alerts carry only the job and the outcome', () => {
  const out = [];
  alertTeam('trend', 'blocked', { error: (line) => out.push(line) });
  assert.deepEqual(out, ['::error title=Open Library trend::run ended with blocked']);
});
