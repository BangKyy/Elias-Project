// OpenAlex checks before SOURCE_OPENALEX_ENABLED (docs/MVP.md checklist), on
// fixtures only: no request ever leaves for OpenAlex. Off means no request,
// not even /rate-limit; the key travels only in the Authorization header and
// never shows up anywhere else; a topic is written only with all four counts;
// the budget guard stops a run; every number in a line has its window.
// `npm run test:openalex`
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { test } from 'node:test';
import { createOpenAlexClient, errorReason, OpenAlexBudgetError, OpenAlexKeyError, refreshTopics, retryAfterMs, windowsFor } from '../src/lib/sources/openalex/adapter.ts';
import { approx, collectOpenAlexContext, composeOpenAlexLine, matchTopic, percentChange } from '../src/lib/sources/openalex/compose.ts';
import { OPENALEX_ATTRIBUTION, readOpenAlexConfig } from '../src/lib/sources/openalex/config.ts';
import { OPENALEX_TOPICS } from '../src/lib/sources/openalex/topics.ts';
import { check, refusal } from './openalex-check.mjs';
import { run } from './openalex-refresh.mjs';

const root = join(import.meta.dirname, '..');
const read = (path) => readFileSync(join(root, path), 'utf8');
const SENTINEL = 'oa-sentinel-key-7f3c9d';
const NOW = Date.parse('2026-12-02T08:00:00Z');
const env = (extra = {}) => ({ SOURCE_OPENALEX_ENABLED: 'true', OPENALEX_API_KEY: SENTINEL, ...extra });
const config = (extra = {}) => readOpenAlexConfig(env(extra));
const noSleep = async () => {};
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

// Shaped like the answers the prompt describes (unverified until `npm run openalex:check`)
const works = (count) => ({ meta: { count, db_response_time_ms: 12, page: 1, per_page: 1 }, results: [{ id: 'https://openalex.org/W1' }], group_by: [] });
const budget = (remaining) => ({ rate_limit: { daily_budget_usd: 1, daily_remaining_usd: remaining, resets_at: '2026-12-03T00:00:00Z' } });

function fakeFetch(answer = (url) => (url.includes('/rate-limit') ? json(200, budget(0.9)) : json(200, works(500)))) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init });
    return answer(url, calls.length, init);
  };
  return { fn, calls };
}

function memoryStore(last = {}) {
  const rows = [];
  return { rows, refreshedAt: async () => last, upsert: async (row) => rows.push(row) };
}

const logs = [];
const log = { log: (...a) => logs.push(a.join(' ')), warn: (...a) => logs.push(a.join(' ')), error: (...a) => logs.push(a.join(' ')) };

async function refresh({ fetch = fakeFetch(), store = memoryStore(), topics = OPENALEX_TOPICS, extra = {} } = {}) {
  const settings = config(extra);
  const client = createOpenAlexClient({ config: settings, fetch: fetch.fn, sleep: noSleep });
  const result = await refreshTopics(topics, { client, store, config: settings, now: NOW, log });
  return { result, store, fetch, client };
}

const row = (topic, counts = {}) => ({
  topic_id: topic.id, query: topic.query, window_start: '2025-12-03', window_end: '2026-12-02',
  n_w0: 12_387, n_w1: 8_990, n_id_w0: 641, n_id_w1: 410, refreshed_at: '2026-12-01T21:10:00Z', ...counts,
});
const trend = (tags, categories, signal = 'Diskusi ramai') => ({ tags, signal, brandCategories: categories });
const genAi = OPENALEX_TOPICS.find((t) => t.id === 'generative-ai');

test('1. flag off: no request at all, not even /rate-limit, and cards get no line', async () => {
  const fetch = fakeFetch();
  assert.equal(await run({ env: { OPENALEX_API_KEY: SENTINEL }, fetch: fetch.fn, store: memoryStore(), log, sleep: noSleep }), 0);
  assert.equal(fetch.calls.length, 0);
  const lines = await collectOpenAlexContext([trend(['chatgpt'], ['technology'])], { enabled: false, topics: OPENALEX_TOPICS, minBase: 30, now: NOW, log, read: async () => [row(genAi)] });
  assert.equal(lines.size, 0);
  assert.equal(readOpenAlexConfig({}).enabled, false);
});

test('2. countWorks: per_page=1 and select=id, the key only in the Authorization header, only meta.count read', async () => {
  const fetch = fakeFetch(() => json(200, works(1234)));
  const client = createOpenAlexClient({ config: config(), fetch: fetch.fn, sleep: noSleep });
  assert.equal(await client.countWorks('generative artificial intelligence', 'from_publication_date:2025-12-03'), 1234);
  const [{ url, init }] = fetch.calls;
  const params = new URL(url).searchParams;
  assert.equal(new URL(url).pathname, '/works');
  assert.deepEqual([...params.keys()].sort(), ['filter', 'per_page', 'search', 'select']);
  assert.equal(params.get('per_page'), '1');
  assert.equal(params.get('select'), 'id');
  assert.ok(!url.includes(SENTINEL));
  assert.equal(init.headers.Authorization, `Bearer ${SENTINEL}`);
  await assert.rejects(createOpenAlexClient({ config: config(), fetch: fakeFetch(() => json(200, { results: [] })).fn, sleep: noSleep }).countWorks('x', 'y'));
});

test('3. windows: 12 months to today in UTC, the window before ends the day before, exact dates stored', async () => {
  assert.deepEqual(windowsFor(NOW), { w0: { from: '2025-12-03', to: '2026-12-02' }, w1: { from: '2024-12-03', to: '2025-12-02' } });
  // Just after UTC midnight it is already the next UTC day
  assert.equal(windowsFor(Date.parse('2026-12-02T23:59:00Z')).w0.to, '2026-12-02');
  assert.equal(windowsFor(Date.parse('2026-12-03T00:01:00Z')).w0.to, '2026-12-03');
  const { store } = await refresh({ topics: [genAi] });
  assert.equal(store.rows[0].window_start, '2025-12-03');
  assert.equal(store.rows[0].window_end, '2026-12-02');
});

test('4. Indonesia counts add authorships.countries:ID and are otherwise identical', async () => {
  const { fetch } = await refresh({ topics: [genAi] });
  const filters = fetch.calls.filter((c) => c.url.includes('/works')).map((c) => new URL(c.url).searchParams);
  assert.equal(filters.length, 4);
  const [g0, g1, i0, i1] = filters;
  assert.equal(i0.get('filter'), `${g0.get('filter')},authorships.countries:ID`);
  assert.equal(i1.get('filter'), `${g1.get('filter')},authorships.countries:ID`);
  for (const p of filters) assert.equal(p.get('search'), genAi.query);
});

test('5. errors: 403 fails fast; pacing 429s wait and retry; 429 daily_budget stops; 5xx and timeouts get 4 attempts; no unbounded loop', async () => {
  let fetch = fakeFetch(() => json(403, { error: 'Forbidden', message: 'key_not_activated' }));
  await assert.rejects(createOpenAlexClient({ config: config(), fetch: fetch.fn, sleep: noSleep }).countWorks('x', 'y'), OpenAlexKeyError);
  assert.equal(fetch.calls.length, 1);

  const waits = [];
  fetch = fakeFetch((url, n) => (n === 1 ? json(429, { error: 'requests_per_second' }, { 'retry-after': '3' }) : json(200, works(9))));
  assert.equal(await createOpenAlexClient({ config: config(), fetch: fetch.fn, sleep: async (ms) => waits.push(ms) }).countWorks('x', 'y'), 9);
  assert.ok(waits.includes(3000), 'waits Retry-After');

  fetch = fakeFetch(() => json(429, { message: 'Rate limit: daily_budget exceeded' }));
  await assert.rejects(createOpenAlexClient({ config: config(), fetch: fetch.fn, sleep: noSleep }).countWorks('x', 'y'), OpenAlexBudgetError);
  assert.equal(fetch.calls.length, 1);

  fetch = fakeFetch(() => json(503, {}));
  await assert.rejects(createOpenAlexClient({ config: config(), fetch: fetch.fn, sleep: noSleep }).countWorks('x', 'y'), /HTTP 503/);
  assert.equal(fetch.calls.length, 4);

  fetch = fakeFetch(() => Promise.reject(Object.assign(new Error('t'), { name: 'TimeoutError' })));
  await assert.rejects(createOpenAlexClient({ config: config(), fetch: fetch.fn, sleep: noSleep }).countWorks('x', 'y'), /timeout/);
  assert.equal(fetch.calls.length, 4);

  fetch = fakeFetch(() => json(429, { error: 'wide_or_filter' }));
  await assert.rejects(createOpenAlexClient({ config: config(), fetch: fetch.fn, sleep: noSleep }).countWorks('x', 'y'));
  assert.equal(fetch.calls.length, 4, 'pacing retries are bounded too');

  // A daily_budget 429 stops the whole refresh, keeping topics already written
  fetch = fakeFetch((url, n) => (url.includes('/rate-limit') ? json(200, budget(0.9)) : n <= 5 ? json(200, works(100)) : json(429, { reason: 'daily_budget' })));
  const { result, store } = await refresh({ fetch });
  assert.equal(result.stopped, 'daily_budget');
  assert.deepEqual(store.rows.map((r) => r.topic_id), [OPENALEX_TOPICS[0].id]);
  assert.equal(errorReason('{"x":"semantic_search"}'), 'semantic_search');
  assert.equal(retryAfterMs('10'), 10_000);
  assert.equal(retryAfterMs('9999'), 330_000, 'capped');
  assert.equal(retryAfterMs(null), null);
});

test('6. budget guard: under the floor the run is skipped; the budget is checked again every 20 count calls', async () => {
  let fetch = fakeFetch((url) => (url.includes('/rate-limit') ? json(200, budget(0.1)) : json(200, works(100))));
  let out = await refresh({ fetch });
  assert.equal(out.result.stopped, 'budget_floor');
  assert.equal(fetch.calls.length, 1, 'only the budget check');

  const topics = Array.from({ length: 6 }, (_, i) => ({ ...genAi, id: `t${i}` }));
  let checks = 0;
  fetch = fakeFetch((url) => (url.includes('/rate-limit') ? json(200, budget(++checks === 1 ? 0.9 : 0.05)) : json(200, works(100))));
  out = await refresh({ fetch, topics });
  assert.equal(out.result.stopped, 'budget_floor');
  assert.equal(fetch.calls.filter((c) => c.url.includes('/works')).length, 20, 'stopped at the check after 20 counts');
  assert.equal(out.store.rows.length, 5);
});

test('7. a topic is written only with all four counts; fresh topics are skipped so a cut-short run resumes', async () => {
  const fetch = fakeFetch((url, n) => (url.includes('/rate-limit') ? json(200, budget(0.9)) : n === 4 ? json(400, {}) : json(200, works(100))));
  const { store, result } = await refresh({ fetch, topics: OPENALEX_TOPICS.slice(0, 2) });
  assert.deepEqual(result.failed, [OPENALEX_TOPICS[0].id]);
  assert.deepEqual(store.rows.map((r) => r.topic_id), [OPENALEX_TOPICS[1].id]);
  for (const r of store.rows) for (const key of ['n_w0', 'n_w1', 'n_id_w0', 'n_id_w1']) assert.ok(Number.isInteger(r[key]));

  const fresh = { [OPENALEX_TOPICS[0].id]: '2026-11-30T21:00:00Z', [OPENALEX_TOPICS[1].id]: '2026-11-20T21:00:00Z' };
  const again = await refresh({ store: memoryStore(fresh), topics: OPENALEX_TOPICS.slice(0, 2) });
  assert.deepEqual(again.result.refreshed, [OPENALEX_TOPICS[1].id], 'refreshed 2 days ago: skipped; 12 days ago: due');
});

test('8. thresholds: a global count under OPENALEX_MIN_BASE gives no line; low Indonesia counts drop only that sentence', () => {
  assert.equal(composeOpenAlexLine(genAi, row(genAi, { n_w1: 29 }), 30), null);
  assert.equal(composeOpenAlexLine(genAi, row(genAi, { n_w0: 10 }), 30), null);
  const noId = composeOpenAlexLine(genAi, row(genAi, { n_id_w1: 12 }), 30);
  assert.ok(noId && !noId.includes('Indonesia'));
  const full = composeOpenAlexLine(genAi, row(genAi), 30);
  assert.equal(
    full,
    'Sekitar 12.000 karya ilmiah di OpenAlex menyebut AI generatif dalam 12 bulan terakhir (3 Des 2025–2 Des 2026), naik 38% dari sekitar 9.000 pada 12 bulan sebelumnya. Sekitar 640 di antaranya punya penulis dari institusi di Indonesia, naik 56% dari sekitar 410 pada 12 bulan sebelumnya.',
  );
});

test('9. minimisation: the schema and stored rows hold no title, abstract, author, DOI, work id or brand', async () => {
  const sql = read('supabase/migrations/20261205090000_openalex.sql').replace(/--.*$/gm, '');
  const body = sql.match(/create table openalex_derived\.topic_stats \(([\s\S]*?)\n\);/)[1];
  const columns = body.split('\n').map((line) => line.trim().split(/\s+/)[0]).filter(Boolean);
  assert.deepEqual(columns, ['topic_id', 'query', 'window_start', 'window_end', 'n_w0', 'n_w1', 'n_id_w0', 'n_id_w1', 'refreshed_at']);
  const { store } = await refresh({ topics: [genAi] });
  assert.doesNotMatch(JSON.stringify(store.rows), /openalex\.org\/W|title|abstract|author|doi|brand/i);
  assert.equal([...sql.matchAll(/from openalex_derived\.\w+[^;]*?\bjoin\b/g)].length, 0, 'never joined');
});

test('10. purge empties the table', () => {
  const sql = read('supabase/migrations/20261205090000_openalex.sql');
  assert.match(sql.match(/create function public\.openalex_purge_all\(\)[\s\S]*?\$\$;/)[0], /delete from openalex_derived\.topic_stats where true/);
  assert.match(read('scripts/openalex-refresh.mjs'), /rpc\('openalex_purge_all'\)/);
});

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

test('11. BR-6: only the cycle imports the OpenAlex context, and the app never imports the client or reads the key', () => {
  const files = sourceFiles().filter((path) => !path.startsWith('src/lib/sources/openalex/'));
  assert.deepEqual(files.filter((path) => /from '[^']*sources\/openalex\/context'/.test(read(path))), ['src/lib/insights/live.ts']);
  assert.deepEqual(files.filter((path) => /from '[^']*sources\/openalex\/adapter'/.test(read(path))), []);
  for (const path of ['src/lib/sources/openalex/compose.ts', 'src/lib/sources/openalex/context.ts']) {
    assert.doesNotMatch(read(path), /^import (?!type)[^;]*'\.\/adapter'/m, path);
    assert.doesNotMatch(read(path), /\.key\b|OPENALEX_API_KEY/, path);
  }
});

test('12. the model gets only the composed line: label, counts, windows, the computed change', () => {
  const live = read('src/lib/insights/live.ts');
  assert.match(live, /<openalex>\$\{draft\.openAlexContext\.line\}<\/openalex>/);
  assert.equal([...live.matchAll(/openAlexContext\./g)].length, 1, 'only .line');
  assert.ok(!composeOpenAlexLine(genAi, row(genAi), 30).includes(genAi.query), 'no query string');
});

test('13. queries come only from the curated map: no brand, profile or user input', async () => {
  const { fetch } = await refresh();
  const searches = new Set(fetch.calls.filter((c) => c.url.includes('/works')).map((c) => new URL(c.url).searchParams.get('search')));
  assert.deepEqual([...searches].sort(), OPENALEX_TOPICS.map((t) => t.query).sort());
  // Two brands with the same name and different profiles never reach the job: it takes no trends or brands
  assert.doesNotMatch(read('scripts/openalex-refresh.mjs'), /brand|insights|profile/i);
});

test('14. failures never reach the cycle: a failed read or a missing, stale or thin row means no line', async () => {
  const trends = [trend(['chatgpt'], ['technology'])];
  const options = { enabled: true, topics: OPENALEX_TOPICS, minBase: 30, now: NOW, log };
  assert.equal((await collectOpenAlexContext(trends, { ...options, read: async () => { throw new Error('relation does not exist'); } })).size, 0);
  assert.equal((await collectOpenAlexContext(trends, { ...options, read: async () => [] })).size, 0);
  assert.equal((await collectOpenAlexContext(trends, { ...options, read: async () => [row(genAi, { refreshed_at: '2026-10-01T00:00:00Z' })] })).size, 0);
  assert.equal((await collectOpenAlexContext(trends, { ...options, read: async () => [row(genAi)] })).size, 1);
  // A failed refresh exits non-zero for the job, never throws into anything else
  assert.equal(await run({ env: env(), fetch: fakeFetch(() => json(403, { message: 'key_not_activated' })).fn, store: memoryStore(), log, sleep: noSleep }), 1);
});

test('15. volume: N topics take at most 4N counts plus the budget checks, within OPENALEX_MAX_RPS', async () => {
  let clock = 0;
  const starts = [];
  const settings = config({ OPENALEX_MAX_RPS: '5' });
  const client = createOpenAlexClient({
    config: settings,
    fetch: async (url) => {
      starts.push(clock);
      return url.includes('/rate-limit') ? json(200, budget(0.9)) : json(200, works(100));
    },
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
  });
  const store = memoryStore();
  await refreshTopics(OPENALEX_TOPICS, { client, store, config: settings, now: NOW, log });
  const n = OPENALEX_TOPICS.length;
  assert.equal(starts.length, 4 * n + 1 + Math.floor((4 * n - 1) / 20));
  for (let i = 1; i < starts.length; i++) assert.ok(starts[i] - starts[i - 1] >= 200);
});

test('16-17. guests never get the line; attribution is plain text with no logo; OpenAlex is no source, picker or route', () => {
  assert.match(read('src/app/page.tsx'), /openAlexContext: _openAlexContext/);
  assert.doesNotMatch(read('src/lib/insights/types.ts').match(/export type SourceId = [^;]+;/)[0], /openalex/i);
  assert.match(read('src/components/beranda/InsightCard.tsx'), /flavour && insight\.openAlexContext && <p[^>]*>\{OPENALEX_ATTRIBUTION\}<\/p>/);
  assert.equal(OPENALEX_ATTRIBUTION, 'Data hitungan dari OpenAlex');
  assert.ok(!readdirSync(join(root, 'public/images')).some((name) => /openalex/i.test(name)), 'no logo');
  const routes = (dir) => readdirSync(join(root, dir)).some((entry) => /openalex/i.test(entry) || (statSync(join(root, dir, entry)).isDirectory() && routes(join(dir, entry))));
  assert.ok(!routes('src/app'));
  assert.match(read('src/components/legal/termsContent.tsx'), /openAlexEnabled\(\) &&/);
});

test('18. the line: every number has its window, no proof or quality words, no audience claim, change only from counts', () => {
  const lines = [
    composeOpenAlexLine(genAi, row(genAi), 30),
    composeOpenAlexLine(genAi, row(genAi, { n_w0: 800, n_w1: 1000, n_id_w0: 40, n_id_w1: 40 }), 30),
    composeOpenAlexLine(genAi, row(genAi, { n_w0: 50, n_w1: 50 }), 30),
  ];
  assert.match(lines[1], /turun 20% dari sekitar 1\.000/);
  assert.match(lines[1], /40 di antaranya .* sama dengan 40/);
  assert.match(lines[2], /^50 karya .* sama dengan 50/);
  for (const line of lines) {
    for (const sentence of line.split(/(?<=\.) (?=[A-Z0-9])/)) assert.match(sentence, /12 bulan/);
    assert.doesNotMatch(line, /terbukti|efektif|bukti|kualitas|berkualitas|dampak|audiens|minat|diminati|!|\p{Extended_Pictographic}/iu);
  }
  assert.equal(approx(87), '87');
  assert.equal(approx(641), 'sekitar 640');
  assert.equal(approx(12_387), 'sekitar 12.000');
  assert.equal(percentChange(12_387, 8_990), 38);
});

test('19. the key never appears in logs, errors, stored rows or the check output', async () => {
  logs.length = 0;
  const seen = [];
  for (const answer of [() => json(403, { message: `bad key ${SENTINEL}` }), () => json(500, {}), () => json(429, { reason: 'daily_budget' })]) {
    await run({ env: env(), fetch: fakeFetch(answer).fn, store: memoryStore(), log, sleep: noSleep });
    try {
      await createOpenAlexClient({ config: config(), fetch: fakeFetch(answer).fn, sleep: noSleep }).countWorks('x', 'y');
    } catch (error) {
      seen.push(String(error), error.message, error.stack);
    }
  }
  const { store } = await refresh({ topics: [genAi] });
  const printed = [];
  await check({ env: env(), fetch: fakeFetch().fn, log: (line) => printed.push(line), now: NOW });
  const everything = [...logs, ...seen, JSON.stringify(store.rows), ...printed].join('\n');
  assert.ok(!everything.includes(SENTINEL));
  assert.ok(!everything.includes('Bearer'));
  assert.ok(!printed.some((line) => line.includes('https://')), 'no full URL printed');
});

test('20. the check script refuses production, CI and an empty key, and makes exactly three calls', async () => {
  assert.match(refusal({ NODE_ENV: 'production', OPENALEX_API_KEY: SENTINEL }), /production/);
  assert.match(refusal({ CI: 'true', OPENALEX_API_KEY: SENTINEL }), /CI/);
  assert.match(refusal({ GITHUB_ACTIONS: 'true', OPENALEX_API_KEY: SENTINEL }), /CI/);
  assert.match(refusal({}), /empty/);
  assert.equal(refusal({ OPENALEX_API_KEY: SENTINEL }), null);
  const fetch = fakeFetch();
  await check({ env: env(), fetch: fetch.fn, log: () => {}, now: NOW });
  assert.equal(fetch.calls.length, 3);
});

test('multi-word queries are quoted phrases (loose search overcounted 3 to 10 times on 2 Dec 2026)', () => {
  for (const topic of OPENALEX_TOPICS) {
    if (topic.query.includes(' ')) assert.match(topic.query, /^"[^"]+"( OR "[^"]+")*$/, topic.id);
  }
});

test('topics match on the earliest tag within the card\'s own categories', () => {
  assert.equal(matchTopic(trend(['ai umkm', 'ai agent', 'chatgpt'], ['technology', 'education']), OPENALEX_TOPICS)?.id, 'ai-agents');
  assert.equal(matchTopic(trend(['chatgpt'], ['technology']), OPENALEX_TOPICS)?.id, 'generative-ai');
  assert.equal(matchTopic(trend(['chatgpt'], ['education']), OPENALEX_TOPICS), null, 'generative AI is a Technology topic');
  assert.equal(matchTopic(trend(['ai pendidikan'], ['education']), OPENALEX_TOPICS)?.id, 'ai-in-education');
  assert.equal(matchTopic(trend(['keamanan siber'], ['sports']), OPENALEX_TOPICS), null);
});
