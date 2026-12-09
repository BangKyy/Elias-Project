// CoinMarketCap checks (docs/MVP.md, CoinMarketCap), on hand-written
// fixtures with synthetic values and a fake fetch only: no request ever
// leaves for CoinMarketCap. The numbered tests are the prompt's 22 required
// ones. `npm run test:cmc`
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';
import { test } from 'node:test';
import {
  alertLine,
  computeAggregate,
  createCmcClient,
  errorCode,
  listingsUrl,
  parseListings,
  runCmcIngest,
  SourceAuthError,
  SourcePlanError,
  SourceQuotaExhausted,
  SourceRateLimited,
  SourceUnavailable,
} from '../src/lib/sources/cmc/adapter.ts';
import {
  buildCmcContext,
  cmcPromptPart,
  CMC_PROMPT_RULE,
  composeCmcLine,
  FORBIDDEN_COPY,
  matchAsset,
} from '../src/lib/sources/cmc/compose.ts';
import { CMC_ATTRIBUTION, cmcBootProblem, readCmcConfig } from '../src/lib/sources/cmc/config.ts';
import { run as runJob } from './cmc-job.mjs';
import { ingestOnceRefusal } from './cmc-ingest-once.ts';
import { previewLine, previewRefusal } from './cmc-preview-line.ts';
import { describe as describeSmoke, smokeRefusal } from './cmc-smoke.ts';
import { FORBIDDEN_COLUMN, verifyChecks } from './cmc-verify.ts';

const root = join(import.meta.dirname, '..');
const read = (path) => readFileSync(join(root, path), 'utf8');
const KEY = 'synthetic-key-not-real-7f3a';
const ON = { SOURCE_CMC_ENABLED: 'true', GITHUB_ACTIONS: 'true', CMC_LICENSE_REF: 'docs/legal/cmc-reply.md', CMC_API_KEY: KEY };
const config = (extra = {}) => readCmcConfig({ ...ON, ...extra });

// Synthetic listings, with the fields Elias must never keep
const asset = (id, name, slug, rank, d, w, extra = {}) => ({
  id,
  name,
  symbol: `S${id}`,
  slug,
  cmc_rank: rank,
  num_market_pairs: 9,
  circulating_supply: 123456789,
  total_supply: 987654321,
  tags: ['synthetic-tag'],
  platform: null,
  quote: [{ id: 2781, symbol: 'USD', price: 43210.98765, market_cap: 5555555555, volume_24h: 7777777, percent_change_24h: d, percent_change_7d: w }],
  ...extra,
});
const listing = (data, credit = 1) => ({ status: { error_code: 0, error_message: null, credit_count: credit, elapsed: 10 }, data });
const ASSETS = [
  asset(1, 'Bitcoin', 'bitcoin', 1, -3.21, 5.08),
  asset(1027, 'Ethereum', 'ethereum', 2, 1.04, -2.5),
  asset(1831, 'Bitcoin Cash', 'bitcoin-cash', 15, 0.02, null),
  asset(20947, 'Sui', 'sui', 12, 4.4, 9.9),
  asset(11419, 'Toncoin', 'toncoin', 20, null, null),
  asset(32196, 'Sonic', 'sonic-svm', 90, 2, 3),
];
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function fakeFetch(answer = () => json(200, listing(ASSETS)), clock = { t: 0 }) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, init, at: clock.t });
    return answer(url, calls.length, init);
  };
  fetch.calls = calls;
  return fetch;
}

function deps({ fetch = fakeFetch(), state = {}, cfg = config(), apiKey = KEY, clock = { t: Date.parse('2026-12-10T00:00:00Z') } } = {}) {
  const runs = [];
  const snapshots = [];
  const alerts = [];
  const logs = [];
  const waits = [];
  return {
    runs,
    snapshots,
    alerts,
    logs,
    waits,
    fetch,
    deps: {
      config: cfg,
      apiKey,
      fetch,
      state: async () => ({ monthCredits: 0, recent: [], lastSuccessAt: '2026-12-09T21:30:00Z', ...state }),
      saveSnapshot: async (date, assets, aggregate, keepDays) => snapshots.push({ date, assets, aggregate, keepDays }),
      recordRun: async (row) => runs.push(row),
      alert: (alert) => alerts.push(alert),
      log: { log: (...args) => logs.push(args.join(' ')), warn: (...args) => logs.push(args.join(' ')) },
      now: () => new Date(clock.t),
      sleep: async (ms) => {
        waits.push(ms);
        clock.t += ms;
      },
    },
  };
}

// The stored context the cycle reads, built from the same synthetic assets
const parsed = parseListings(listing(ASSETS)).assets;
const stored = (extra = {}) => ({
  latestDate: '2026-12-10',
  fetchedAt: '2026-12-09T21:30:05Z',
  earliestDate: '2026-12-01',
  assets: parsed,
  aggregate: computeAggregate(parsed),
  weekBefore: [{ cmc_id: 1, cmc_rank: 3 }, { cmc_id: 1027, cmc_rank: 2 }],
  aliases: [],
  ...extra,
});
const OPTIONS = { enabled: true, today: '2026-12-10', snapshotMaxAgeDays: 2, minHistoryDays: 7 };
const finance = (tags, signal = 'Harga aset kripto bergerak') => ({ category: 'Finance', brandCategories: ['finance'], tags, signal });

function sourceFiles(dir = 'src') {
  return readdirSync(join(root, dir)).flatMap((entry) => {
    const path = `${dir}/${entry}`;
    return statSync(join(root, path)).isDirectory() ? sourceFiles(path) : /\.(ts|tsx)$/.test(entry) ? [path] : [];
  });
}

test('1. flag off: zero network calls, the job sends no request, Finance cards ship without a CMC line', async () => {
  const off = deps({ cfg: readCmcConfig({ CMC_API_KEY: KEY }) });
  const result = await runCmcIngest(off.deps);
  assert.equal(result.status, 'disabled');
  assert.equal(off.fetch.calls.length, 0);
  assert.equal(off.runs.length + off.snapshots.length + off.alerts.length, 0);
  // The scheduled job with the flag off
  const fetch = fakeFetch();
  const store = { state: async () => assert.fail('no database call'), saveSnapshot: async () => {}, recordRun: async () => {} };
  assert.equal(await runJob({ env: { GITHUB_ACTIONS: 'true' }, fetch, store, log: { log() {}, warn() {}, error() {} } }), 0);
  assert.equal(fetch.calls.length, 0);
  // No line, and missing configuration with the flag off crashes nothing
  assert.equal(buildCmcContext(finance(['bitcoin']), stored(), { ...OPTIONS, enabled: false }), null);
  assert.doesNotThrow(() => readCmcConfig({}));
  assert.equal(readCmcConfig({}).usable, false);
  // The cycle only spreads a line that exists
  assert.match(read('src/lib/insights/live.ts'), /\.\.\.\(cmcContext && \{ cmcContext \}\)/);
});

test('2. licence gate: off a local machine, the flag on with an empty CMC_LICENSE_REF fails to start', async () => {
  for (const marker of [{ VERCEL_ENV: 'production' }, { VERCEL_ENV: 'preview' }, { GITHUB_ACTIONS: 'true' }]) {
    assert.match(cmcBootProblem({ SOURCE_CMC_ENABLED: 'true', ...marker }), /CMC_LICENSE_REF/);
    assert.match(cmcBootProblem({ SOURCE_CMC_ENABLED: 'true', CMC_LICENSE_REF: '  ', ...marker }), /CMC_LICENSE_REF/);
    assert.equal(cmcBootProblem({ SOURCE_CMC_ENABLED: 'true', CMC_LICENSE_REF: 'docs/legal/x.md', ...marker }), null);
    assert.equal(cmcBootProblem({ SOURCE_CMC_ENABLED: 'false', ...marker }), null);
  }
  assert.equal(cmcBootProblem({ SOURCE_CMC_ENABLED: 'true' }), null, 'a local machine may test without it');
  // The Vercel build throws it
  const nextConfig = read('next.config.ts');
  assert.match(nextConfig, /const cmcProblem = cmcBootProblem\(process\.env\);\s*if \(cmcProblem\) throw new Error\(cmcProblem\);/);
  // The job refuses: no request, an alert, exit 1
  const blocked = deps({ cfg: config({ CMC_LICENSE_REF: '' }) });
  const result = await runCmcIngest(blocked.deps);
  assert.equal(result.status, 'blocked');
  assert.equal(blocked.fetch.calls.length, 0);
  assert.equal(blocked.alerts[0].kind, 'licence_gate');
});

test('3. matching: exact name, slug or alias only, never the symbol, short and common-word names need crypto context, identity is cmc_id', () => {
  assert.equal(matchAsset(finance(['bitcoin']), parsed), 1);
  assert.equal(matchAsset(finance(['BITCOIN!']), parsed), 1, 'normalised');
  assert.equal(matchAsset(finance(['regulasi'], 'Ethereum menguat pekan ini'), parsed), 1027, 'the claim, whole words');
  assert.equal(matchAsset(finance(['bitcoin cash']), parsed), 1831);
  assert.equal(matchAsset(finance(['etf'], 'Bitcoin Cash dan Bitcoin'), parsed), null, 'two assets in the claim: none');
  assert.equal(matchAsset(finance(['bitcoin-cash']), parsed), 1831, 'slug');
  // Symbols never match: Elias doesn't keep them
  assert.equal(matchAsset(finance(['s1']), parsed), null);
  assert.equal(matchAsset(finance(['btc', 'kripto']), parsed), null);
  assert.ok(!('symbol' in parsed[0]));
  // No fuzzy matching
  assert.equal(matchAsset(finance(['bitcoins']), parsed), null);
  assert.equal(matchAsset(finance(['etherium']), parsed), null);
  assert.equal(matchAsset(finance(['bit']), parsed), null);
  // Short and common-word names
  assert.equal(matchAsset(finance(['sui'], 'Sui naik'), parsed), null, 'four characters or fewer without context');
  assert.equal(matchAsset(finance(['sui', 'kripto'], 'Sui naik'), parsed), 20947);
  assert.equal(matchAsset(finance(['sonic'], 'Sonic film baru'), parsed), null, 'a common word without context');
  assert.equal(matchAsset(finance(['sonic', 'token']), parsed), 32196);
  // The alias table resolves to a cmc_id
  assert.equal(matchAsset(finance(['ether']), parsed, [{ alias_normalized: 'ether', cmc_id: 1027 }]), 1027);
  // No match: no line, and the card ships without it
  assert.equal(buildCmcContext(finance(['saham']), stored(), OPTIONS), null);
  assert.equal(buildCmcContext({ ...finance(['bitcoin']), category: 'Technology', brandCategories: ['technology'] }, stored(), OPTIONS), null, 'Finance only');
});

test('4. rank change, null changes and stale snapshots', () => {
  const full = buildCmcContext(finance(['bitcoin']), stored(), OPTIONS).line;
  assert.match(full, /^−3,2% dalam 24 jam dan \+5,1% dalam 7 hari: perubahan harga Bitcoin dalam USD menurut CoinMarketCap\./);
  assert.match(full, /2 peringkat lebih tinggi di CoinMarketCap dibanding tujuh hari lalu\./);
  // Short history: no rank change
  const short = buildCmcContext(finance(['bitcoin']), stored({ earliestDate: '2026-12-05' }), OPTIONS).line;
  assert.doesNotMatch(short, /peringkat/i);
  // Absent seven days earlier: no rank change, never "baru masuk"
  const absent = buildCmcContext(finance(['sui', 'kripto']), stored(), OPTIONS).line;
  assert.doesNotMatch(absent, /peringkat|baru masuk/i);
  // A null change is omitted; both null gives nothing
  const oneNull = buildCmcContext(finance(['bitcoin cash']), stored(), OPTIONS).line;
  assert.match(oneNull, /^0,0% dalam 24 jam: perubahan harga Bitcoin Cash/);
  assert.doesNotMatch(oneNull, /7 hari/);
  assert.equal(buildCmcContext(finance(['toncoin']), stored(), OPTIONS), null);
  // Older than CMC_SNAPSHOT_MAX_AGE_DAYS: nothing
  assert.equal(buildCmcContext(finance(['bitcoin']), stored({ latestDate: '2026-12-07' }), OPTIONS), null);
  assert.ok(buildCmcContext(finance(['bitcoin']), stored({ latestDate: '2026-12-08' }), OPTIONS));
  assert.equal(buildCmcContext(finance(['bitcoin']), stored({ latestDate: '2026-12-11' }), OPTIONS), null, 'not from the future');
  // An unchanged rank says so without a number
  assert.match(buildCmcContext(finance(['ethereum']), stored(), OPTIONS).line, /Peringkatnya di CoinMarketCap sama dengan tujuh hari lalu\./);
});

test('5. no price, market cap, volume, supply, platform, tag, symbol or non-USD quote in the database', () => {
  const sql = read('supabase/migrations/20261209090000_coinmarketcap.sql');
  const tables = sql.match(/create table cmc_derived\.[\s\S]*?\n\);/g);
  assert.equal(tables.length, 4);
  const columns = tables.flatMap((table) => [...table.matchAll(/^\s{2}([a-z_0-9]+) [a-z]/gm)].map((m) => m[1]));
  assert.ok(columns.includes('pct_change_24h') && columns.includes('cmc_id'));
  for (const column of columns) assert.doesNotMatch(column, FORBIDDEN_COLUMN, column);
  assert.doesNotMatch(tables.join(' '), /brand|profile|user_id/i);
  // Row contents: exactly the six kept fields
  for (const row of parsed) assert.deepEqual(Object.keys(row).sort(), ['cmc_id', 'cmc_rank', 'name', 'pct_change_24h', 'pct_change_7d', 'slug']);
  assert.doesNotMatch(JSON.stringify(parsed), /43210|5555555555|7777777|123456789|synthetic-tag|USD|S1\b/);
});

test('6. aggregates: median and advancers/decliners over the top 100 of the same snapshot, nulls ignored', () => {
  const many = Array.from({ length: 120 }, (_, i) => ({ cmc_id: i + 1, name: `A${i}`, slug: `a${i}`, cmc_rank: 120 - i, pct_change_24h: i % 10 === 0 ? null : i - 60, pct_change_7d: i }));
  const top = many.filter((a) => a.cmc_rank <= 100);
  const aggregate = computeAggregate(many);
  assert.equal(aggregate.assets_counted, 100);
  const day = top.map((a) => a.pct_change_24h).filter((v) => v !== null).sort((a, b) => a - b);
  const median = day.length % 2 ? day[(day.length - 1) / 2] : (day[day.length / 2 - 1] + day[day.length / 2]) / 2;
  assert.equal(aggregate.median_pct_24h, median);
  assert.equal(aggregate.advancers_24h, day.filter((v) => v > 0).length);
  assert.equal(aggregate.decliners_24h, day.filter((v) => v < 0).length);
  const week = top.map((a) => a.pct_change_7d).sort((a, b) => a - b);
  assert.equal(aggregate.median_pct_7d, (week[49] + week[50]) / 2);
  assert.deepEqual(computeAggregate([]), { median_pct_24h: null, median_pct_7d: null, advancers_24h: 0, decliners_24h: 0, assets_counted: 0 });
});

test('7. retention: snapshot and aggregate rows past CMC_SNAPSHOT_RETENTION_DAYS are deleted', async () => {
  const sql = read('supabase/migrations/20261209090000_coinmarketcap.sql');
  assert.match(sql, /delete from cmc_derived\.snapshot where snapshot_date < \(now\(\) at time zone 'Asia\/Jakarta'\)::date - greatest\(p_keep_days, 1\);/);
  assert.match(sql, /delete from cmc_derived\.market_aggregate where snapshot_date < \(now\(\) at time zone 'Asia\/Jakarta'\)::date - greatest\(p_keep_days, 1\);/);
  assert.match(sql, /perform public\.cmc_cleanup\(p_keep_days\);/, 'every stored run');
  assert.match(sql, /cron\.schedule\('purge-old-cmc', '15 17 \* \* \*', \$\$select public\.cmc_cleanup\(30\)\$\$\)/, 'and daily while the source is off');
  const job = deps({ cfg: config({ CMC_SNAPSHOT_RETENTION_DAYS: '14' }) });
  await runCmcIngest(job.deps);
  assert.equal(job.snapshots[0].keepDays, 14);
  // History required never exceeds what is kept
  assert.equal(config({ CMC_SNAPSHOT_RETENTION_DAYS: '5', CMC_MIN_HISTORY_DAYS: '7' }).minHistoryDays, 5);
});

test('8. BR-6: opening a card detail calls neither CoinMarketCap nor a model', () => {
  const files = sourceFiles().filter((path) => !path.startsWith('src/lib/sources/cmc/'));
  assert.deepEqual(files.filter((path) => /from '[^']*sources\/cmc\/context'/.test(read(path))), ['src/lib/insights/live.ts']);
  assert.deepEqual(files.filter((path) => /from '[^']*sources\/cmc\/adapter'/.test(read(path))), [], 'only the jobs use the client');
  for (const path of ['src/lib/sources/cmc/compose.ts', 'src/lib/sources/cmc/context.ts']) {
    assert.doesNotMatch(read(path), /^import (?!type)[^;]*'\.\/adapter'/m, path);
    assert.doesNotMatch(read(path), /fetch\(|coinmarketcap\.com\/|pro-api/, path);
  }
  const card = read('src/components/beranda/InsightCard.tsx');
  assert.doesNotMatch(card, /cmc\/context|cmc\/adapter|cmcContextFor/);
  assert.match(card, /\{insight\.cmcContext\.line\}/, 'the card shows the stored line');
});

test('9. LLM switch: off, no CoinMarketCap field reaches any prompt; on, only the composed line', () => {
  const context = buildCmcContext(finance(['bitcoin']), stored(), OPTIONS);
  assert.equal(cmcPromptPart(context, false), '');
  assert.equal(cmcPromptPart(undefined, true), '');
  assert.equal(cmcPromptPart(context, true), ` <cmc>${context.line}</cmc>`);
  const live = read('src/lib/insights/live.ts');
  assert.match(live, /\$\{cmcPromptPart\(draft\.cmcContext, cmcLlmProcessingAllowed\(\)\)\}/);
  assert.equal([...live.matchAll(/cmcContext\./g)].length, 0, 'live.ts never reads a CMC field itself');
  assert.match(live, /cmcLlmProcessingAllowed\(\) && drafts\.some\(\(draft\) => draft\.cmcContext\)/, 'the rule only when a line is sent');
  // The default is off, in config and in .env.example
  assert.equal(readCmcConfig({}).llmProcessingAllowed, false);
  assert.equal(config({ CMC_LLM_PROCESSING_ALLOWED: 'true' }).llmProcessingAllowed, true);
  assert.match(read('.env.example'), /^CMC_LLM_PROCESSING_ALLOWED=false$/m);
  // With it on, the line carries only the name, the two changes, the two medians and the rank change
  const numbers = context.line.match(/\d+(,\d+)?/g);
  const aggregate = computeAggregate(parsed);
  const shown = (v) => new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Math.abs(Math.round(v * 10) / 10));
  assert.deepEqual(numbers, [shown(-3.21), '24', shown(5.08), '7', '100', shown(aggregate.median_pct_24h), shown(aggregate.median_pct_7d), '2']);
  assert.doesNotMatch(context.line, /43210|5555|7777|S1|bitcoin/);
  assert.match(CMC_PROMPT_RULE, /Never write a buy, sell or hold call/);
});

test('10. no brand name or profile attribute in outgoing queries', async () => {
  const a = deps();
  const b = deps();
  await runCmcIngest(a.deps);
  await runCmcIngest(b.deps);
  assert.equal(a.fetch.calls[0].url, b.fetch.calls[0].url, 'the same request whoever the brand');
  assert.equal(a.fetch.calls[0].url, 'https://pro-api.coinmarketcap.com/v3/cryptocurrency/listings/latest?start=1&limit=200&convert=USD&sort=market_cap&sort_dir=desc');
  for (const path of ['src/lib/sources/cmc/adapter.ts', 'scripts/cmc-job.mjs']) assert.doesNotMatch(read(path), /profile|brand_|brandName|localFocus/i, path);
  // Matching reads the trend only, never a profile
  assert.doesNotMatch(read('src/lib/sources/cmc/compose.ts'), /profile|brand\.|localFocus/);
});

test('11. the key goes in the X-CMC_PRO_API_KEY header only, never a URL, log, alert or error', async () => {
  const ok = deps();
  await runCmcIngest(ok.deps);
  assert.equal(ok.fetch.calls[0].init.headers['X-CMC_PRO_API_KEY'], KEY);
  assert.doesNotMatch(ok.fetch.calls[0].url, /CMC_PRO_API_KEY|synthetic-key/);
  for (const status of [401, 403, 429, 500]) {
    const failing = deps({ fetch: fakeFetch(() => json(status, { status: { error_code: status === 429 ? 1010 : 1001, error_message: `bad key ${KEY}` } })) });
    await runCmcIngest(failing.deps);
    const text = JSON.stringify([failing.logs, failing.alerts, failing.runs, failing.alerts.map(alertLine)]);
    assert.ok(!text.includes(KEY), `HTTP ${status}`);
    assert.doesNotMatch(text, /X-CMC|headers|bad key/);
  }
  for (const path of ['src/lib/sources/cmc/adapter.ts', 'scripts/cmc-smoke.ts', 'scripts/cmc-job.mjs']) assert.doesNotMatch(read(path), /[?&]CMC_PRO_API_KEY=/, path);
});

test('12. failures: 401, 402/403, 429 1008 retried once after 60 s, quota 429s stop, 5xx and malformed tried three times; cards still ship', async () => {
  const client = (answer, clock = { t: 0 }) => {
    const waits = [];
    const fetch = fakeFetch(answer, clock);
    const c = createCmcClient({ config: config(), apiKey: KEY, fetch, now: () => clock.t, sleep: async (ms) => { waits.push(ms); clock.t += ms; } });
    return { c, fetch, waits };
  };
  await assert.rejects(client(() => json(401, {})).c.fetchTopListings(), SourceAuthError);
  await assert.rejects(client(() => json(402, {})).c.fetchTopListings(), SourcePlanError);
  await assert.rejects(client(() => json(403, { status: { error_code: 1006 } })).c.fetchTopListings(), SourcePlanError);
  for (const code of [1009, 1010, '1011']) {
    const q = client(() => json(429, { status: { error_code: code } }));
    await assert.rejects(q.c.fetchTopListings(), SourceQuotaExhausted);
    assert.equal(q.fetch.calls.length, 1, `${code}: no retry`);
  }
  const once = client((url, n) => (n === 1 ? json(429, { status: { error_code: 1008 } }) : json(200, listing(ASSETS))));
  assert.equal((await once.c.fetchTopListings()).assets.length, ASSETS.length);
  assert.ok(once.waits.includes(60_000), 'waits 60 seconds');
  assert.equal(once.fetch.calls.length, 2);
  const twice = client(() => json(429, { status: { error_code: 1008 } }));
  await assert.rejects(twice.c.fetchTopListings(), SourceRateLimited);
  assert.equal(twice.fetch.calls.length, 2, 'one retry only');
  const down = client(() => json(503, {}));
  await assert.rejects(down.c.fetchTopListings(), SourceUnavailable);
  assert.equal(down.fetch.calls.length, 3);
  const flaky = client((url, n) => (n < 3 ? new Response('<html>', { status: 200 }) : json(200, listing(ASSETS))));
  assert.equal((await flaky.c.fetchTopListings()).assets.length, ASSETS.length);
  assert.equal(flaky.fetch.calls.length, 3);
  // In the job: recorded, never thrown, nothing for the cards
  for (const [status, expected] of [[401, 'auth_error'], [403, 'plan_error'], [500, 'failed']]) {
    const job = deps({ fetch: fakeFetch(() => json(status, {})) });
    const result = await runCmcIngest(job.deps);
    assert.equal(result.status, expected);
    assert.equal(job.runs[0].status, expected);
    assert.equal(job.snapshots.length, 0);
  }
  // The cycle's reader never throws: a read failure means no lines
  assert.match(read('src/lib/sources/cmc/context.ts'), /catch \(error\) \{\s*console\.warn\('CoinMarketCap: reading the snapshot failed'/);
});

test('13. data not an array is rejected; quote as an array is parsed; an object-shaped quote does not crash', async () => {
  assert.equal(parseListings({ status: {}, data: { 1: {} } }), null);
  assert.equal(parseListings(null), null);
  assert.equal(parseListings('nope'), null);
  const mixed = parseListings(listing([ASSETS[0], { ...ASSETS[1], quote: { USD: { percent_change_24h: 1 } } }, { ...ASSETS[2], id: 'x' }]));
  assert.equal(mixed.assets.length, 1);
  assert.equal(mixed.skipped, 2);
  assert.equal(mixed.assets[0].pct_change_24h, -3.21);
  // A whole answer of object-shaped quotes is malformed: retried, then the run fails without crashing
  const job = deps({ fetch: fakeFetch(() => json(200, listing([{ ...ASSETS[0], quote: { USD: {} } }]))) });
  const result = await runCmcIngest(job.deps);
  assert.equal(result.status, 'failed');
  assert.equal(job.fetch.calls.length, 3);
  // error_code as a number or a string
  assert.equal(errorCode({ status: { error_code: 1008 } }), 1008);
  assert.equal(errorCode({ status: { error_code: '1008' } }), 1008);
  assert.equal(errorCode({}), null);
});

test('14. credit accounting: fetch_run stores credit_count; alerts at 80%, stops at 100% of CMC_MONTHLY_CREDIT_CAP', async () => {
  const ok = deps({ fetch: fakeFetch(() => json(200, listing(ASSETS, 3))) });
  await runCmcIngest(ok.deps);
  assert.equal(ok.runs[0].credit_count, 3);
  assert.equal(ok.runs[0].environment, 'actions');
  assert.equal(ok.alerts.length, 0);
  const near = deps({ fetch: fakeFetch(() => json(200, listing(ASSETS, 2))), state: { monthCredits: 398 } });
  await runCmcIngest(near.deps);
  assert.deepEqual(near.alerts.map((a) => a.kind), ['credits_80']);
  const full = deps({ state: { monthCredits: 500 } });
  const result = await runCmcIngest(full.deps);
  assert.equal(result.status, 'skipped_cap');
  assert.equal(full.fetch.calls.length, 0, 'stops before the request');
  assert.equal(full.runs[0].status, 'skipped_cap');
  assert.deepEqual(full.alerts.map((a) => a.kind), ['credit_cap_reached']);
  // Each environment has its own cap
  assert.equal(config({ CMC_MONTHLY_CREDIT_CAP: '100' }).monthlyCreditCap, 100);
  assert.equal(readCmcConfig({}).monthlyCreditCap, 500);
});

test('15. one request per run, never faster than CMC_MAX_RPM', async () => {
  const ok = deps();
  await runCmcIngest(ok.deps);
  assert.equal(ok.fetch.calls.length, 1);
  const clock = { t: 0 };
  const fetch = fakeFetch((url, n) => (n < 3 ? json(502, {}) : json(200, listing(ASSETS))), clock);
  const c = createCmcClient({ config: config({ CMC_MAX_RPM: '2' }), apiKey: KEY, fetch, now: () => clock.t, sleep: async (ms) => { clock.t += ms; } });
  await c.fetchTopListings();
  const gaps = fetch.calls.slice(1).map((call, i) => call.at - fetch.calls[i].at);
  for (const gap of gaps) assert.ok(gap >= 30_000, `${gap} ms apart at 2 rpm`);
});

test('16. guests: no brand profile read for the line and no CoinMarketCap line', () => {
  const page = read('src/app/page.tsx');
  assert.match(page, /cmcContext: _cmcContext/);
  assert.match(page, /const profile = user \? await fetchProfile/);
  const card = read('src/components/beranda/InsightCard.tsx');
  assert.match(card, /\{flavour && insight\.cmcContext && \(/);
  assert.match(card, /\{flavour && insight\.cmcContext && <p className="mt-2\.5 text-xs text-gray-600">\{CMC_ATTRIBUTION\}<\/p>\}/);
  // Stored lines go to insight_evidence_context, which RLS hides from guests
  assert.match(read('src/lib/insights/store.ts'), /\{ source: 'cmc', key: 'cmcContext', label: 'CoinMarketCap', migration: CMC_MIGRATION \}/);
});

test('17. attribution on the card; CoinMarketCap is no source, picker entry, coverage claim or route; no logo', () => {
  assert.equal(CMC_ATTRIBUTION, 'Perubahan harga dari CoinMarketCap (coinmarketcap.com).');
  assert.doesNotMatch(read('src/lib/insights/types.ts').match(/export type SourceId = [^;]+;/)[0], /cmc|coinmarketcap/i);
  const routes = (dir) => readdirSync(join(root, dir)).some((entry) => /cmc|coinmarketcap/i.test(entry) || (statSync(join(root, dir, entry)).isDirectory() && routes(join(dir, entry))));
  assert.ok(!routes('src/app'), 'no route');
  const assets = (dir) => readdirSync(join(root, dir)).some((entry) => /cmc|coinmarketcap/i.test(entry) || (statSync(join(root, dir, entry)).isDirectory() && assets(join(dir, entry))));
  assert.ok(!assets('public'), 'no CoinMarketCap logo');
  // No coverage claim or picker lists it
  for (const path of sourceFiles('src/components').filter((p) => !p.endsWith('InsightCard.tsx'))) assert.doesNotMatch(read(path), /coinmarketcap|cmcEnabled/i, path);
});

test('18. the line: USD and CoinMarketCap, no call, target, return, prediction, cause, promotion, Indonesian claim, "!" or emoji', () => {
  const inputs = [];
  for (const pct24h of [null, -12.345, -0.04, 0, 0.05, 3.2, 250]) {
    for (const pct7d of [null, -40, 0, 7.77]) {
      for (const rankChange of [null, -5, 0, 3]) inputs.push({ name: 'Synthcoin Alpha', pct24h, pct7d, median24h: 1.5, median7d: null, rankChange });
    }
  }
  let lines = 0;
  for (const input of inputs) {
    const line = composeCmcLine(input);
    if (input.pct24h === null && input.pct7d === null) {
      assert.equal(line, null);
      continue;
    }
    lines++;
    assert.match(line, /dalam USD menurut CoinMarketCap/);
    assert.match(line, /^[+−0-9]/, 'figures first');
    for (const pattern of FORBIDDEN_COPY) assert.doesNotMatch(line, pattern, `${line} vs ${pattern}`);
  }
  assert.ok(lines > 50);
  // A name that would break the rules is never printed
  assert.equal(composeCmcLine({ name: 'Moon 🚀', pct24h: 1, pct7d: 1, median24h: null, median7d: null, rankChange: null }), null);
  assert.equal(composeCmcLine({ name: 'Wow!', pct24h: 1, pct7d: 1, median24h: null, median7d: null, rankChange: null }), null);
});

test('19. script refusals: production, CI, a missing key, a disabled flag; nothing prints values, bodies or the key', () => {
  assert.match(smokeRefusal({ NODE_ENV: 'production', CMC_API_KEY: KEY }), /production/);
  assert.match(smokeRefusal({ CI: 'true', CMC_API_KEY: KEY }), /CI/);
  assert.match(smokeRefusal({ GITHUB_ACTIONS: 'true', CMC_API_KEY: KEY }), /CI/);
  assert.match(smokeRefusal({}), /CMC_API_KEY/);
  assert.equal(smokeRefusal({ CMC_API_KEY: KEY }), null);
  const local = { SOURCE_CMC_ENABLED: 'true', CMC_LICENSE_REF: 'docs/legal/x.md', CMC_API_KEY: KEY };
  assert.equal(ingestOnceRefusal(local), null);
  assert.match(ingestOnceRefusal({ ...local, NODE_ENV: 'production' }), /production/);
  assert.match(ingestOnceRefusal({ ...local, CI: '1' }), /CI/);
  assert.match(ingestOnceRefusal({ ...local, SOURCE_CMC_ENABLED: 'false' }), /SOURCE_CMC_ENABLED/);
  assert.match(ingestOnceRefusal({ ...local, CMC_LICENSE_REF: '' }), /CMC_LICENSE_REF/);
  assert.match(ingestOnceRefusal({ ...local, CMC_API_KEY: ' ' }), /CMC_API_KEY/);
  assert.match(previewRefusal({ NODE_ENV: 'production' }, 'Bitcoin'), /production/);
  assert.match(previewRefusal({ VERCEL_ENV: 'production' }, 'Bitcoin'), /production/);
  assert.match(previewRefusal({}, ''), /usage/);
  assert.equal(previewRefusal({}, 'Bitcoin'), null);
  // The smoke output: names and types, never a value, body or key
  const printed = [
    ...describeSmoke('a', 200, listing(ASSETS), true),
    ...describeSmoke('b', 403, { status: { error_code: 1006, error_message: `secret ${KEY}` } }, false),
  ].join('\n');
  assert.match(printed, /first asset field names: circulating_supply, cmc_rank, id, name, num_market_pairs, platform, quote, slug, symbol, tags, total_supply/);
  assert.match(printed, /quote is an array: yes, 1 entries/);
  assert.match(printed, /any percent change null: yes/);
  assert.match(printed, /status\.error_code: 1006 \(type number\)/);
  assert.doesNotMatch(printed, /Bitcoin|43210|5555555555|-3\.21|synthetic-tag|secret|synthetic-key/);
  // The preview reads stored data only
  assert.match(previewLine('Bitcoin', stored(), { today: '2026-12-10', snapshotMaxAgeDays: 2, minHistoryDays: 7 }), /perubahan harga Bitcoin dalam USD/);
  assert.doesNotMatch(read('scripts/cmc-preview-line.ts'), /fetch\(|requestCompletion|openrouter/i);
});

test('20. cmc-verify detects a forbidden column', () => {
  const good = { columns: ['snapshot.cmc_id', 'snapshot.pct_change_24h', 'fetch_run.credit_count'], snapshotDays: 3, snapshotRows: 600, newestDate: '2026-12-10', runs: [], monthCredits: 3 };
  const opts = { today: '2026-12-10', maxAgeDays: 2, cap: 500 };
  assert.equal(verifyChecks(good, opts).ok, true);
  for (const column of ['snapshot.price_usd', 'snapshot.market_cap', 'snapshot.volume_24h', 'snapshot.circulating_supply', 'snapshot.tags', 'snapshot.platform_id', 'snapshot.symbol', 'snapshot.pct_change_idr']) {
    const result = verifyChecks({ ...good, columns: [...good.columns, column] }, opts);
    assert.equal(result.ok, false, column);
    assert.match(result.lines[0], /^FAIL {2}forbidden columns absent/);
  }
  assert.equal(verifyChecks({ ...good, newestDate: '2026-12-01' }, opts).ok, false, 'stale');
  assert.equal(verifyChecks({ ...good, monthCredits: 500 }, opts).ok, false, 'cap');
});

test('21. each alert trigger fires as specified', async () => {
  const kinds = async (options) => {
    const job = deps(options);
    await runCmcIngest(job.deps);
    return job.alerts.map((a) => a.kind);
  };
  assert.deepEqual(await kinds({ fetch: fakeFetch(() => json(401, {})) }), ['auth_error']);
  assert.deepEqual(await kinds({ fetch: fakeFetch(() => json(403, {})) }), ['plan_error']);
  assert.deepEqual(await kinds({ fetch: fakeFetch(() => json(429, { status: { error_code: 1009 } })) }), ['quota_exhausted']);
  // One failed run alone doesn't alert; two in a row do
  assert.deepEqual(await kinds({ fetch: fakeFetch(() => json(500, {})), state: { recent: [{ status: 'ok' }] } }), []);
  assert.deepEqual(await kinds({ fetch: fakeFetch(() => json(500, {})), state: { recent: [{ status: 'failed' }] } }), ['consecutive_failures']);
  assert.deepEqual(await kinds({ fetch: fakeFetch(() => json(200, listing(ASSETS, 1))), state: { monthCredits: 399 } }), ['credits_80']);
  assert.deepEqual(await kinds({ fetch: fakeFetch(() => json(200, listing(ASSETS, 1))), state: { monthCredits: 499 } }), ['credit_cap_reached']);
  assert.deepEqual(await kinds({ state: { monthCredits: 500 } }), ['credit_cap_reached']);
  assert.deepEqual(await kinds({ fetch: fakeFetch(() => json(500, {})), state: { lastSuccessAt: '2026-12-06T21:30:00Z' } }), ['stale_snapshot']);
  assert.deepEqual(await kinds({ cfg: config({ CMC_LICENSE_REF: '' }) }), ['licence_gate']);
  assert.deepEqual(await kinds({ apiKey: '' }), ['licence_gate']);
  // The job turns any alert into an annotation and a failed run; the line has the kind and counts only
  assert.equal(alertLine({ kind: 'credits_80', detail: '400 of 500 credits used this month' }), '::error title=CoinMarketCap credits_80::400 of 500 credits used this month');
  const errors = [];
  const store = { state: async () => ({ monthCredits: 0, recent: [{ status: 'failed' }], lastSuccessAt: null }), saveSnapshot: async () => {}, recordRun: async () => {} };
  const code = await runJob({ env: ON, fetch: fakeFetch(() => json(500, {})), store, log: { log() {}, warn() {}, error: (line) => errors.push(line) } });
  assert.equal(code, 1);
  assert.ok(errors.some((line) => line.startsWith('::error title=CoinMarketCap consecutive_failures::')));
});

test('22. no committed file sets SOURCE_CMC_ENABLED=true', () => {
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard'], { cwd: root, encoding: 'utf8' })
    .split('\n')
    .filter((path) => path && !path.endsWith('.md') && path !== 'scripts/cmc.test.mjs' && !path.startsWith('public/') && !/\.(png|ico|svg|jpg|woff2?)$/.test(path));
  // Configuration files: any setting to true. Code: an assignment of the string "true" (prose and comparisons don't count)
  const configFile = (path) => /(^|\/)(\.env[^/]*|[^/]+\.(ya?ml|json|toml)|Dockerfile|vercel\.json)$/.test(path);
  const offenders = files.filter((path) => {
    let text;
    try {
      text = read(path);
    } catch {
      return false;
    }
    return configFile(path) ? /SOURCE_CMC_ENABLED\s*[:=]\s*['"]?true(?![A-Za-z])/.test(text) : /SOURCE_CMC_ENABLED['"]?\s*(=|:)\s*['"]true['"]/.test(text);
  });
  assert.deepEqual(offenders, []);
  assert.match(read('.env.example'), /^SOURCE_CMC_ENABLED=false$/m);
  assert.match(read('.github/workflows/cmc-ingest.yml'), /SOURCE_CMC_ENABLED: \$\{\{ vars\.SOURCE_CMC_ENABLED \}\}/);
  void sep;
});
