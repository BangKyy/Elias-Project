// Where the daily cycle may be generated (docs/MVP.md, Cycle generation gate):
// only the current production deployment on the production domain, or a
// local server that opts in. `npm run test:cycle-gate`
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { cycleGeneration, productionHosts } from '../src/lib/insights/generationGate.ts';

const root = join(import.meta.dirname, '..');
const read = (path) => readFileSync(join(root, path), 'utf8');
const production = { VERCEL_ENV: 'production', APP_BASE_URL: 'https://elias-demo.vercel.app', VERCEL_PROJECT_PRODUCTION_URL: 'elias-demo.vercel.app' };

test('production generates only on the production domain', () => {
  assert.equal(cycleGeneration(production, 'elias-demo.vercel.app').allowed, true);
  assert.equal(cycleGeneration(production, 'ELIAS-DEMO.vercel.app:443').allowed, true);
  // An old production deployment opened on its own URL (26 Nov 2026)
  const old = cycleGeneration(production, 'elias-9z50gph1h-rifky-zaidan-miftahurrohmans-projects.vercel.app');
  assert.equal(old.allowed, false);
  assert.match(old.reason, /is not the production domain/);
  assert.equal(cycleGeneration(production, null).allowed, false);
});

test('either production host counts, and none known fails closed', () => {
  assert.deepEqual(productionHosts(production), ['elias-demo.vercel.app']);
  assert.equal(cycleGeneration({ VERCEL_ENV: 'production', VERCEL_PROJECT_PRODUCTION_URL: 'elias-demo.vercel.app' }, 'elias-demo.vercel.app').allowed, true);
  assert.equal(cycleGeneration({ VERCEL_ENV: 'production', APP_BASE_URL: 'https://elias.example.id/' }, 'elias.example.id').allowed, true);
  assert.equal(cycleGeneration({ VERCEL_ENV: 'production' }, 'elias-demo.vercel.app').allowed, false);
});

test('previews never generate', () => {
  assert.equal(cycleGeneration({ ...production, VERCEL_ENV: 'preview' }, 'elias-demo.vercel.app').allowed, false);
});

test('a local server generates only with CYCLE_GENERATE_LOCAL=true (2 and 3 Dec 2026)', () => {
  assert.equal(cycleGeneration({}, 'localhost:3000').allowed, false);
  assert.match(cycleGeneration({}, 'localhost:3000').reason, /CYCLE_GENERATE_LOCAL=true/);
  assert.equal(cycleGeneration({ CYCLE_GENERATE_LOCAL: '1' }, 'localhost:3000').allowed, false);
  assert.equal(cycleGeneration({ CYCLE_GENERATE_LOCAL: 'true' }, 'localhost:3000').allowed, true);
});

test('the feed asks the gate before generating, and a blocked server only reads', () => {
  const live = read('src/lib/insights/live.ts');
  const feed = live.slice(live.indexOf('export async function getRecentFeed'));
  const gateAt = feed.indexOf('mayGenerateHere(date)');
  assert.ok(gateAt > 0, 'the gate is called');
  assert.ok(gateAt < feed.indexOf('todaysCards(date)'), 'before generating');
  assert.match(feed, /else if \(!\(await mayGenerateHere\(date\)\)\) \{[\s\S]*?today = null;\s*elsewhere = true;/);
  // Stored days are read first, so a blocked server still shows production's cycle once it is saved
  assert.ok(feed.indexOf('stored.cycleDates.has(date)') < gateAt);
  assert.match(read('src/app/page.tsx'), /feed\.status === 'elsewhere'/);
});
