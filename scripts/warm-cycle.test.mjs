// The scheduled daily cycle (docs/MVP.md, Scheduled daily cycle): the route's
// secret check, its gate and timing, the cycle's time budget, and the pg_cron
// schedule. No request leaves. `npm run test:warm-cycle`
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { cronAuthorized } from '../src/lib/cronAuth.ts';

const root = join(import.meta.dirname, '..');
const read = (path) => readFileSync(join(root, path), 'utf8');

test('the bearer secret: exact match only, and an unset secret never opens the route', () => {
  assert.equal(cronAuthorized('Bearer abc123', 'abc123'), true);
  assert.equal(cronAuthorized('Bearer abc123 ', ' abc123'), true);
  assert.equal(cronAuthorized('Bearer abc124', 'abc123'), false);
  assert.equal(cronAuthorized('Bearer abc1234', 'abc123'), false);
  assert.equal(cronAuthorized('abc123', 'abc123'), false);
  assert.equal(cronAuthorized('Basic abc123', 'abc123'), false);
  assert.equal(cronAuthorized(null, 'abc123'), false);
  assert.equal(cronAuthorized('Bearer ', ''), false);
  assert.equal(cronAuthorized('Bearer undefined', undefined), false);
});

test('the route: secret first, then the generation gate, answers at once and builds after the response', () => {
  const route = read('src/app/api/cron/warm-cycle/route.ts');
  assert.match(route, /export const maxDuration = 300;/);
  assert.match(route, /export async function POST\(/);
  assert.doesNotMatch(route, /export async function GET\(/, 'no browser trigger');
  const order = ['process.env.CRON_SECRET', 'cronAuthorized(request', 'cycleGeneration(process.env', 'after(async', "{ ok: true, status: 'started' }"].map((text) => route.indexOf(text));
  assert.ok(order.every((at) => at >= 0), 'every step present');
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'in this order');
  assert.match(route, /status: 503/);
  assert.match(route, /status: 401/);
  assert.match(route, /status: 202/);
  assert.match(route, /await warmTodaysCycle\(\)/);
});

test('the cycle fits in Vercel Hobby\'s 300 seconds: sources, trends and roles under the deadline', () => {
  const live = read('src/lib/insights/live.ts');
  const deadline = Number(live.match(/const CYCLE_DEADLINE_MS = ([\d_]+);/)[1].replaceAll('_', ''));
  const timeouts = [...live.matchAll(/timeoutMs: ([\d_]+),/g)].map((m) => Number(m[1].replaceAll('_', '')));
  assert.ok(deadline < 300_000, `deadline ${deadline}`);
  assert.deepEqual(timeouts.sort((a, b) => a - b), [90_000, 170_000]);
  assert.ok(20_000 + timeouts.reduce((a, b) => a + b) <= deadline, 'sources + trends + roles within the deadline');
  // The warm-up saves a day only when it isn't stored, through the same deduped path as a visit
  const warm = live.slice(live.indexOf('export async function warmTodaysCycle'));
  assert.match(warm, /\.eq\('cycle_date', date\)\.maybeSingle\(\)/);
  assert.match(warm, /else if \(data\) return 'exists';/);
  assert.match(warm, /const insights = await todaysCards\(date\);[\s\S]*?await saveCycle\(date, insights\);/);
});

test('pg_cron calls the production route at 05:00 and 06:00 WIB with the Vault secret, never a literal one', () => {
  const sql = read('supabase/migrations/20261210090000_warm_cycle.sql');
  assert.match(sql, /cron\.schedule\('warm-cycle', '0 22 \* \* \*', \$\$select job_trigger\.warm_cycle\(\)\$\$\)/);
  assert.match(sql, /cron\.schedule\('warm-cycle-retry', '0 23 \* \* \*', \$\$select job_trigger\.warm_cycle\(\)\$\$\)/);
  assert.match(sql, /url := 'https:\/\/elias-demo\.vercel\.app\/api\/cron\/warm-cycle'/);
  assert.match(sql, /from vault\.decrypted_secrets\s+where name = 'elias_cron_secret'/);
  // Generated inside the database, never written in the repository
  assert.match(sql, /vault\.create_secret\(\s*replace\(gen_random_uuid\(\)::text \|\| gen_random_uuid\(\)::text, '-', ''\)/);
  assert.doesNotMatch(sql, /Bearer [0-9a-f]{16,}/);
  assert.doesNotMatch(sql, /raise (notice|log)/i, 'nothing logs the secret');
  // After the 04:30 WIB source jobs (21:30 UTC)
  assert.match(read('supabase/migrations/20261208090000_job_trigger_times.sql'), /'30 21 \* \* \*'/);
});
