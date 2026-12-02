// Hacker News checks before SOURCE_HN_ENABLED (docs/MVP.md checklist), on
// fixtures only: no request ever leaves for HN. Off means no request; only
// id, rank, title, score and comment count are kept; topics match on whole
// words; every number carries its window; "naik"/"turun" only from the two
// counts; failures never stop the cycle. `npm run test:hn`
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { test } from 'node:test';
import { fetchTopicCount, fetchTopStories, normalizeItem, takeSnapshot } from '../src/lib/sources/hn/adapter.ts';
import { collectHnContext, composeHnLine, getHnCandidates, hasTerm, matchingStories, matchTopic } from '../src/lib/sources/hn/compose.ts';
import { HN_ATTRIBUTION, readHnConfig } from '../src/lib/sources/hn/config.ts';
import { HN_TOPICS } from '../src/lib/sources/hn/watchlist.ts';
import { refusal } from './hn-check.mjs';
import { run } from './hn-snapshot.mjs';

const root = join(import.meta.dirname, '..');
const read = (path) => readFileSync(join(root, path), 'utf8');
const NOW = Date.parse('2026-12-02T07:00:00Z');
const config = (extra = {}) => readHnConfig({ SOURCE_HN_ENABLED: 'true', ...extra });
const quiet = { log: () => {}, error: () => {}, warn: () => {} };
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// Shaped like the Firebase and Algolia answers seen live on 2 Dec 2026, with what Elias must never keep
const story = (id, title, extra = {}) => ({
  by: 'someone', descendants: 120, id, kids: [1, 2], score: 300, text: 'Body text', time: 1_764_600_000, title, type: 'story', url: 'https://example.com/x', ...extra,
});
const ITEMS = {
  1: story(1, 'OpenAI ships a new model'),
  2: story(2, 'Hiring at Acme', { type: 'job' }),
  3: story(3, 'Gone', { deleted: true }),
  4: story(4, 'Flagged', { dead: true }),
  5: null,
  6: story(6, '', {}),
  7: story(7, 'Show HN: a tool people said was fast', { score: 50, descendants: 10, futureField: 'x' }),
  8: story(8, 'ChatGPT outage report', { score: 900, descendants: 400 }),
};
const TOP = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
const algolia = (nbHits, exhaustive = true) => ({ exhaustive: { nbHits: exhaustive }, exhaustiveNbHits: exhaustive, hits: [{ title: 'x' }], hitsPerPage: 1, nbHits, nbPages: nbHits, page: 0, query: 'q' });

function fakeFetch(answer) {
  const calls = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const fn = async (url, init) => {
    calls.push({ url, init });
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((resolve) => setTimeout(resolve, 1));
    inFlight--;
    return answer(url, calls.length);
  };
  return { fn, calls, max: () => maxInFlight };
}

const hnAnswer = (url) => {
  if (url.endsWith('/topstories.json')) return json(200, TOP);
  const item = url.match(/\/item\/(\d+)\.json$/);
  if (item) return json(200, item[1] in ITEMS ? ITEMS[item[1]] : story(Number(item[1]), `Story ${item[1]}`));
  if (url.includes('search_by_date')) return json(200, algolia(12));
  return json(404, {});
};

const snapshot = (extra = {}) => ({
  snapshot_at: '2026-12-02T07:00:00Z',
  stories: [
    { rank: 1, story_id: 101, title: 'OpenAI ships a new model', score: 512, comments: 230 },
    { rank: 4, story_id: 104, title: 'ChatGPT outage report', score: 300, comments: 90 },
    { rank: 9, story_id: 109, title: 'A Rust database', score: 80, comments: 20 },
  ],
  counts: [
    { topic_id: 'openai', window_days: 7, min_points: 20, recent: 48, previous: 31, exhaustive: true },
    { topic_id: 'nvidia', window_days: 7, min_points: 20, recent: 3, previous: 5, exhaustive: true },
    { topic_id: 'iphone', window_days: 7, min_points: 20, recent: 7, previous: 9, exhaustive: false },
  ],
  ...extra,
});
const techTrend = (tags, signal = 'Diskusi ramai', categories = ['technology']) => ({ tags, signal, brandCategories: categories });

async function collect(trends, stored, extra = {}) {
  return collectHnContext(trends, {
    enabled: extra.enabled ?? true,
    topics: HN_TOPICS,
    minTopicHits: 5,
    now: extra.now ?? NOW,
    log: quiet,
    read: extra.read ?? (async () => stored),
  });
}

test('flag off: the snapshot job sends no request and cards get no line', async () => {
  const fetch = fakeFetch(hnAnswer);
  const stored = [];
  assert.equal(await run({ env: {}, fetch: fetch.fn, store: async (...a) => stored.push(a), log: quiet, now: NOW }), 0);
  assert.equal(fetch.calls.length, 0);
  assert.equal(stored.length, 0);
  assert.equal((await collect([techTrend(['chatgpt'])], snapshot(), { enabled: false })).size, 0);
  assert.equal(readHnConfig({}).enabled, false);
  assert.equal(readHnConfig({}).triggerEnabled, false);
});

test('adapter: jobs, dead, deleted, null and title-less items dropped; rank is the list position; unknown fields ignored; nothing past HN_TOP_LIMIT', async () => {
  const fetch = fakeFetch(hnAnswer);
  const stories = await fetchTopStories({ config: config({ HN_TOP_LIMIT: '8' }), fetch: fetch.fn });
  assert.deepEqual(stories.map((s) => [s.rank, s.story_id]), [[1, 1], [7, 7], [8, 8]]);
  assert.deepEqual(stories[1], { rank: 7, story_id: 7, title: 'Show HN: a tool people said was fast', score: 50, comments: 10 });
  const fetched = fetch.calls.map((c) => c.url.match(/\/item\/(\d+)\.json/)?.[1]).filter(Boolean).map(Number);
  assert.ok(fetched.every((id) => id <= 8), 'ids past HN_TOP_LIMIT are never fetched');
  assert.equal(normalizeItem(null, 1), null);
});

test('fetchTopicCount sends two windows with tags=story, hitsPerPage=1 and the points floor', async () => {
  const fetch = fakeFetch(hnAnswer);
  const count = await fetchTopicCount(HN_TOPICS[0], { config: config(), fetch: fetch.fn, now: NOW });
  assert.equal(fetch.calls.length, 2);
  const to = NOW / 1000;
  const windows = fetch.calls.map(({ url }) => new URL(url).searchParams);
  for (const params of windows) {
    assert.equal(new URL(fetch.calls[0].url).pathname, '/api/v1/search_by_date');
    assert.equal(params.get('tags'), 'story');
    assert.equal(params.get('hitsPerPage'), '1');
    assert.equal(params.get('query'), 'OpenAI');
    assert.match(params.get('numericFilters'), /,points>=20$/);
  }
  assert.equal(windows[0].get('numericFilters'), `created_at_i>${to - 604800},created_at_i<=${to},points>=20`);
  assert.equal(windows[1].get('numericFilters'), `created_at_i>${to - 1209600},created_at_i<=${to - 604800},points>=20`);
  assert.deepEqual(count, { topic_id: 'openai', window_days: 7, min_points: 20, recent: 12, previous: 12, exhaustive: true });
});

test('word-boundary matching: "AI" in a title, not in "said"; regex characters are literal', () => {
  assert.ok(hasTerm('New AI model', 'ai'));
  assert.ok(!hasTerm('people said so', 'ai'));
  assert.ok(hasTerm('Why C++ is back', 'C++'));
  assert.ok(!hasTerm('Why C is back', 'C++'));
  assert.ok(hasTerm('Using node.js today', 'node.js'));
  assert.ok(!hasTerm('Using nodexjs today', 'node.js'));
  assert.deepEqual(matchingStories(HN_TOPICS[0], snapshot().stories).map((s) => s.rank), [1, 4]);
  assert.equal(matchTopic(techTrend(['ai umkm', 'ai agent', 'chatgpt']), HN_TOPICS)?.id, 'ai-agents', 'the earliest tag naming a topic wins');
  assert.equal(matchTopic(techTrend(['teknologi'], 'Nvidia dan DeepSeek bersaing'), HN_TOPICS), null, 'a claim naming two topics: neither');
  assert.equal(matchTopic(techTrend(['ai umkm'], 'Pelatihan ChatGPT untuk UMKM'), HN_TOPICS)?.id, 'openai');
  assert.equal(matchTopic(techTrend(['shio', 'zodiak gemini']), HN_TOPICS), null, 'the zodiac sign is not Google Gemini');
});

test('thresholds: no front-page match and too few recent stories gives no line, and the card goes on', async () => {
  const lines = await collect([techTrend(['nvidia']), techTrend(['chatgpt'])], snapshot());
  assert.deepEqual([...lines.keys()], [1]);
  const none = snapshot({ stories: [], counts: [] });
  assert.equal(composeHnLine(HN_TOPICS[0], none, 5), null);
});

test('only Technology trends, and only from a snapshot under a day old', async () => {
  assert.equal((await collect([techTrend(['chatgpt'], 'x', ['entertainment'])], snapshot())).size, 0);
  assert.equal((await collect([techTrend(['chatgpt'])], snapshot(), { now: Date.parse('2026-12-03T08:00:00Z') })).size, 0);
  assert.equal((await collect([techTrend(['chatgpt'])], null)).size, 0);
  assert.equal((await collect([techTrend(['chatgpt'])], null, { read: async () => { throw new Error('relation does not exist'); } })).size, 0);
});

test('the line: every number has its window, "naik"/"turun" only from the counts, no market claim, cites the item', () => {
  const both = composeHnLine(HN_TOPICS[0], snapshot(), 5);
  assert.equal(
    both.line,
    '2 dari 3 cerita teratas Hacker News pada Rabu, 2 Des, 14.00 WIB membahas OpenAI dan ChatGPT, tertinggi di peringkat 1 dengan 512 poin dan 230 komentar. Dalam 7 hari terakhir ada 48 cerita tentang OpenAI dan ChatGPT dengan minimal 20 poin, naik dari 31 pada 7 hari sebelumnya.',
  );
  assert.equal(both.link, 'https://news.ycombinator.com/item?id=101');
  const iphone = composeHnLine(HN_TOPICS.find((t) => t.id === 'iphone'), snapshot(), 5);
  assert.equal(iphone.line, 'Dalam 7 hari terakhir ada sekitar 7 cerita tentang iPhone dengan minimal 20 poin, turun dari sekitar 9 pada 7 hari sebelumnya.');
  assert.equal(iphone.link, 'https://news.ycombinator.com/');
  const flat = composeHnLine(HN_TOPICS.find((t) => t.id === 'nvidia'), snapshot({ counts: [{ topic_id: 'nvidia', window_days: 7, min_points: 20, recent: 6, previous: 6, exhaustive: true }] }), 5);
  assert.match(flat.line, /sama dengan pada 7 hari sebelumnya/);
  for (const line of [both.line, iphone.line, flat.line]) {
    assert.doesNotMatch(line, /indonesia|audiens|pasar|market|!|\p{Extended_Pictographic}/iu);
    // Each sentence carries its window: the snapshot time or "7 hari"
    for (const sentence of line.split(/(?<=\.) /)) assert.match(sentence, /WIB|7 hari/);
  }
});

test('minimisation: no author, about, text, kids or external URL in the schema or the stored rows', async () => {
  const sql = read('supabase/migrations/20261204090000_hacker_news.sql').replace(/--.*$/gm, '');
  for (const table of ['story_snapshot', 'topic_count']) {
    const body = sql.match(new RegExp(`create table source_hn\\.${table} \\(([\\s\\S]*?)\\n\\);`))[1];
    const columns = body.split('\n').map((line) => line.trim().split(/\s+/)[0]).filter(Boolean);
    for (const banned of ['by', 'author', 'about', 'text', 'kids', 'url', 'brand', 'brand_profile_id']) assert.ok(!columns.includes(banned), `${table}: ${banned}`);
  }
  const stored = [];
  await run({ env: { SOURCE_HN_ENABLED: 'true' }, fetch: fakeFetch(hnAnswer).fn, store: async (stories, counts) => stored.push({ stories, counts }), log: quiet, now: NOW });
  const kept = JSON.stringify(stored);
  for (const leak of ['someone', 'Body text', 'example.com', '"kids"', '"by"', '"url"', 'futureField']) assert.ok(!kept.includes(leak), leak);
});

test('retention runs on every write; purge empties both tables', () => {
  const sql = read('supabase/migrations/20261204090000_hacker_news.sql');
  assert.match(sql, /delete from source_hn\.story_snapshot where snapshot_at < v_now - make_interval\(days => p_keep_days\)/);
  assert.match(sql, /delete from source_hn\.topic_count where snapshot_at < v_now - make_interval\(days => p_keep_days\)/);
  const purge = sql.match(/create function public\.hn_purge_all\(\)[\s\S]*?\$\$;/)[0];
  assert.match(purge, /delete from source_hn\.story_snapshot where true/);
  assert.match(purge, /delete from source_hn\.topic_count where true/);
  assert.match(read('scripts/hn-snapshot.mjs'), /rpc\('hn_purge_all'\)/);
  assert.equal([...sql.matchAll(/from source_hn\.\w+[^;]*?\bjoin\b/g)].length, 0, 'never joined with another schema');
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

test('BR-6: only the cycle imports the HN context, and the app never imports the client', () => {
  const files = sourceFiles().filter((path) => !path.startsWith('src/lib/sources/hn/'));
  assert.deepEqual(files.filter((path) => /from '[^']*sources\/hn\/context'/.test(read(path))), ['src/lib/insights/live.ts']);
  assert.deepEqual(files.filter((path) => /from '[^']*sources\/hn\/adapter'/.test(read(path))), []);
  for (const path of ['src/lib/sources/hn/compose.ts', 'src/lib/sources/hn/context.ts']) assert.doesNotMatch(read(path), /^import (?!type)[^;]*'\.\/adapter'/m, path);
});

test('the model gets only the composed line: no titles, no links', () => {
  const live = read('src/lib/insights/live.ts');
  assert.match(live, /<hn>\$\{draft\.hnContext\.line\}<\/hn>/);
  assert.equal([...live.matchAll(/hnContext\./g)].length, 1, 'only .line');
  const line = composeHnLine(HN_TOPICS[0], snapshot(), 5).line;
  assert.ok(!line.includes('ships a new model') && !line.includes('outage') && !line.includes('http'));
});

test('queries come from the watchlist only: no brand or profile, whatever the trends', async () => {
  const fetch = fakeFetch(hnAnswer);
  await run({ env: { SOURCE_HN_ENABLED: 'true' }, fetch: fetch.fn, store: async () => {}, log: quiet, now: NOW });
  const queries = fetch.calls.map((c) => c.url).filter((url) => url.includes('search_by_date')).map((url) => new URL(url).searchParams.get('query'));
  assert.deepEqual([...new Set(queries)].sort(), HN_TOPICS.map((t) => t.query).sort());
  // Two brands with the same name and different profiles never reach the job: it takes no trends or brands
  assert.doesNotMatch(read('scripts/hn-snapshot.mjs'), /brand|insights|profile/i);
  for (const { init } of fetch.calls) assert.deepEqual(Object.keys(init.headers).sort(), ['User-Agent', 'accept']);
});

test('failures: 429 stops the run and keeps nothing; a 5xx, timeout or malformed item or count only drops that part', async () => {
  let fetch = fakeFetch((url, n) => (n === 1 ? json(200, TOP) : json(429, {})));
  let stored = [];
  assert.equal(await run({ env: { SOURCE_HN_ENABLED: 'true' }, fetch: fetch.fn, store: async (...a) => stored.push(a), log: quiet, now: NOW }), 1);
  assert.equal(stored.length, 0);
  assert.ok(fetch.calls.length <= 1 + 5, 'no chained retries after the 429');

  fetch = fakeFetch((url) => {
    if (url.endsWith('/item/1.json')) return json(503, {});
    if (url.endsWith('/item/7.json')) return new Response('not json', { status: 200 });
    if (url.includes('query=Nvidia')) return Promise.reject(Object.assign(new Error('t'), { name: 'TimeoutError' }));
    return hnAnswer(url);
  });
  const snap = await takeSnapshot(HN_TOPICS, { config: config({ HN_TOP_LIMIT: '8' }), fetch: fetch.fn, now: NOW });
  assert.deepEqual(snap.stories.map((s) => s.story_id), [8]);
  assert.deepEqual(snap.failedTopics, ['nvidia']);
  assert.equal(snap.counts.length, HN_TOPICS.length - 1);
  const urls = fetch.calls.map((c) => c.url);
  assert.equal(urls.filter((u) => u.endsWith('/item/1.json')).length, 1, 'never retried');

  fetch = fakeFetch(() => json(500, {}));
  stored = [];
  await assert.rejects(run({ env: { SOURCE_HN_ENABLED: 'true' }, fetch: fetch.fn, store: async (...a) => stored.push(a), log: quiet, now: NOW }));
  assert.equal(stored.length, 0, 'a failed front page fails the job, never the cycle: the app only reads the last stored snapshot');
});

test('volume: at most 1 + HN_TOP_LIMIT Firebase calls, HN_CONCURRENCY in flight, two Algolia calls per topic', async () => {
  const fetch = fakeFetch(hnAnswer);
  await takeSnapshot(HN_TOPICS, { config: config({ HN_TOP_LIMIT: '10', HN_CONCURRENCY: '3' }), fetch: fetch.fn, now: NOW });
  const firebase = fetch.calls.filter((c) => c.url.includes('firebaseio.com'));
  const algoliaCalls = fetch.calls.filter((c) => c.url.includes('hn.algolia.com'));
  assert.ok(firebase.length <= 11);
  assert.equal(algoliaCalls.length, 2 * HN_TOPICS.length);
  assert.ok(fetch.max() <= 3, `in flight: ${fetch.max()}`);
  for (const { url } of fetch.calls) assert.match(url, /\/topstories\.json$|\/item\/\d+\.json$|\/search_by_date\?/);
});

test('guests never get the line; attribution is plain text linking to the item; HN is no source, picker or route', () => {
  assert.match(read('src/app/page.tsx'), /hnContext: _hnContext/);
  assert.doesNotMatch(read('src/lib/insights/types.ts').match(/export type SourceId = [^;]+;/)[0], /hn|hacker/i);
  const card = read('src/components/beranda/InsightCard.tsx');
  assert.match(card, /flavour && insight\.hnContext && \(\s*<p[^>]*>\s*<a href=\{insight\.hnContext\.link\}[^>]*>\s*\{HN_ATTRIBUTION\}/);
  assert.equal(HN_ATTRIBUTION, 'Sinyal dari Hacker News');
  assert.ok(!readdirSync(join(root, 'public/images')).some((name) => /hacker|hn|ycombinator/i.test(name)), 'no HN logo');
  const routes = (dir) => readdirSync(join(root, dir)).some((entry) => /hacker|^hn$/i.test(entry) || (statSync(join(root, dir, entry)).isDirectory() && routes(join(dir, entry))));
  assert.ok(!routes('src/app'));
  assert.match(read('src/components/legal/termsContent.tsx'), /hnEnabled\(\) &&/);
});

test('the check script refuses production and CI, and prints no titles', () => {
  assert.match(refusal({ NODE_ENV: 'production' }), /production/);
  assert.match(refusal({ CI: 'true' }), /CI/);
  assert.equal(refusal({}), null);
  const script = read('scripts/hn-check.mjs');
  assert.doesNotMatch(script, /console\.log\([^)]*\.title\b/);
});

test('candidates: none unless HN_TRIGGER_ENABLED; then only watchlist topics over threshold, only for Technology', () => {
  const options = { topics: HN_TOPICS, minTopicHits: 5, category: 'technology' };
  assert.deepEqual(getHnCandidates(snapshot(), { ...options, triggerEnabled: false }), []);
  assert.deepEqual(getHnCandidates(snapshot(), { ...options, triggerEnabled: true }), ['openai', 'iphone']);
  assert.deepEqual(getHnCandidates(snapshot(), { ...options, triggerEnabled: true, category: 'entertainment' }), []);
  assert.deepEqual(getHnCandidates(null, { ...options, triggerEnabled: true }), []);
});
