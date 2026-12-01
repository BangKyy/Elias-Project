// Supabase error descriptions for the insight store's logs, and which
// failures the cycle save retries. "Insight store: saving the cycle failed {}"
// (27 Nov 2026) said nothing: supabase-js passes on an error response's JSON
// body unchanged, and it was empty. `npm run test:store`
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeError, isTransient } from '../src/lib/supabase/describeError.ts';

test('an empty error body still says what happened', () => {
  assert.equal(describeError({}, 502), 'HTTP 502, empty error body');
  assert.equal(describeError({}, 0), 'no response, empty error body');
  assert.equal(describeError(null), 'no response, empty error body');
});

test('a request that never got an answer names its cause, not its stack', () => {
  const failed = {
    message: 'TypeError: fetch failed',
    details: 'TypeError: fetch failed\n\nCaused by: Error: read ECONNRESET (ECONNRESET)\n    at TLSWrap.onStreamRead',
    hint: '',
    code: '',
  };
  assert.equal(describeError(failed, 0), 'no response: TypeError: fetch failed (Caused by: Error: read ECONNRESET (ECONNRESET))');
});

test('a database error keeps its code and hint', () => {
  const duplicate = { code: '23505', message: 'duplicate key value violates unique constraint "insights_pkey"', details: 'Key (id)=(live-1) already exists.', hint: null };
  assert.equal(describeError(duplicate, 409), 'HTTP 409 23505: duplicate key value violates unique constraint "insights_pkey" (Key (id)=(live-1) already exists.)');
  assert.equal(
    describeError({ code: '42501', message: 'permission denied for table insight_cycles', hint: 'Grant the required privileges' }, 403),
    'HTTP 403 42501: permission denied for table insight_cycles (hint: Grant the required privileges)',
  );
});

test('only temporary failures are retried', () => {
  // No answer, a timeout, a rate limit, a server error, or an empty error response
  assert.equal(isTransient({ message: 'TypeError: fetch failed' }, 0), true);
  assert.equal(isTransient({ message: 'Timeout' }, 408), true);
  assert.equal(isTransient({ message: 'Too many requests' }, 429), true);
  assert.equal(isTransient({ message: 'Bad gateway' }, 502), true);
  assert.equal(isTransient({}, 400), true);
  // A database error would only fail again
  assert.equal(isTransient({ code: '23505', message: 'duplicate key' }, 409), false);
  assert.equal(isTransient({ code: '42501', message: 'permission denied' }, 403), false);
  assert.equal(isTransient({ code: 'PGRST204', message: 'column not found' }, 400), false);
});
