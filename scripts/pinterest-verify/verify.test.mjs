// Pinterest Trial access spike checks, with fake values only: nothing here
// reaches Pinterest. Test 6 checks the real report once it exists, reading
// the real secret and token itself and printing only pass or fail.
// `npm run test:pinterest-verify`
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseEnv } from 'node:util';
import { authorizationUrl, defaultPlan, exchangeCode, isGitIgnored, MAX_REQUESTS, ROOT, runVerification, TOKEN_FILE, waitForCallback } from './lib.mjs';
import { runOAuth } from './oauth.mjs';
import { INTERESTS, RESULTS_FILE, verify } from './verify.mjs';

const SECRET = 'fake-secret-S3CR3T';
const CODE = 'fake-code-C0D3';
const ACCESS = 'pina_fake-access-ACC355';
const REFRESH = 'pinr_fake-refresh-R3FR35H';
const fakes = [SECRET, CODE, ACCESS, REFRESH];
const tokenAnswer = { access_token: ACCESS, refresh_token: REFRESH, expires_in: 2_592_000, refresh_token_expires_in: 5_184_000, scope: 'user_accounts:read', token_type: 'bearer' };

async function captureConsole(run) {
  const lines = [];
  const saved = { log: console.log, info: console.info, warn: console.warn, error: console.error };
  for (const level of Object.keys(saved)) console[level] = (...args) => lines.push(args.join(' '));
  try {
    return { value: await run(), lines };
  } catch (error) {
    return { error, lines };
  } finally {
    Object.assign(console, saved);
  }
}

const noFake = (text, where) => {
  for (const fake of fakes) assert.ok(!text.includes(fake), `${where} holds a fake secret`);
};

test('1. the callback listener rejects a wrong state and answers a second callback with 409', async () => {
  const wrong = waitForCallback({ expectedState: 'right-state', port: 0, timeoutMs: 5_000 });
  const port = await wrong.listening;
  const answer = await fetch(`http://localhost:${port}/?code=${CODE}&state=wrong-state`);
  assert.equal(answer.status, 400);
  await assert.rejects(wrong.result, /state did not match/);

  const once = waitForCallback({ expectedState: 'right-state', port: 0, timeoutMs: 5_000 });
  const second = await once.listening;
  // Reachable over IPv4 too, whatever "localhost" resolves to for the browser
  assert.equal((await fetch(`http://127.0.0.1:${second}/not-the-callback`)).status, 404);
  const agent = { headers: { Connection: 'keep-alive' } };
  assert.equal((await fetch(`http://localhost:${second}/?code=${CODE}&state=right-state`, agent)).status, 200);
  assert.deepEqual(await once.result, { code: CODE });
  // The server is closed: a second callback is refused, or answered 409 on a kept connection
  const again = await fetch(`http://localhost:${second}/?code=other&state=right-state`).then((r) => r.status, () => 'refused');
  assert.ok(again === 409 || again === 'refused', String(again));
});

test('2. only user_accounts:read is requested', () => {
  const url = new URL(authorizationUrl({ appId: '123', state: 's' }));
  assert.equal(url.origin + url.pathname, 'https://www.pinterest.com/oauth/');
  assert.equal(url.searchParams.get('scope'), 'user_accounts:read');
  assert.equal(url.searchParams.get('redirect_uri'), 'http://localhost:8085', 'exactly as registered, no trailing slash');
  assert.equal(url.searchParams.get('response_type'), 'code');
  assert.ok(!readFileSync(join(import.meta.dirname, 'lib.mjs'), 'utf8').match(/pins:|boards:|ads:|_write/), 'no other scope named');
});

test('3. no output or file other than the token file holds a token, the code or the secret', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pinterest-verify-'));
  try {
    const tokenFile = join(dir, '.token.local.json');
    const resultsFile = join(dir, 'last-run.local.json');
    const out = [];
    const oauth = await captureConsole(() =>
      runOAuth({
        credentials: { appId: '1234567', appSecret: SECRET, missing: [] },
        port: 0,
        tokenFile,
        ensureIgnored: () => false,
        log: (line) => out.push(line),
        fetch: async (url, init) => {
          assert.equal(url, 'https://api.pinterest.com/v5/oauth/token');
          assert.match(init.headers.Authorization, /^Basic /);
          return Response.json(tokenAnswer);
        },
        // Stands in for the browser: Pinterest redirects back with the code and the same state
        open: (url, port) => {
          const state = new URL(url).searchParams.get('state');
          fetch(`http://localhost:${port}/?code=${CODE}&state=${encodeURIComponent(state)}`).catch(() => {});
          return true;
        },
      }),
    );
    assert.equal(oauth.error, undefined, oauth.error?.message);
    assert.match(out.join('\n'), /Scope granted: user_accounts:read/);
    noFake([...out, ...oauth.lines].join('\n'), 'the OAuth output');

    // Failures echoing the secret and the code are redacted
    const failing = await exchangeCode({ fetch: async () => Response.json({ code: 1, message: `bad ${SECRET} ${CODE}` }, { status: 400 }), appId: '1', appSecret: SECRET, code: CODE }).catch((error) => error);
    assert.match(failing.message, /token endpoint answered 400/);
    noFake(failing.message, 'a token endpoint error');

    // The verification script, with answers that echo the token
    const run = await captureConsole(() =>
      verify({
        tokenFile,
        resultsFile,
        ensureIgnored: () => {},
        sleep: async () => {},
        log: console.log,
        fetch: async (url, init) => {
          assert.equal(init.headers.Authorization, `Bearer ${ACCESS}`);
          if (url.includes('/XX/')) return Response.json({ code: 1, message: `Invalid region for ${ACCESS}` }, { status: 400 });
          return Response.json({ trends: [{ keyword: 'kebaya', pct_growth_mom: 50, time_series: { '2026-11-22': 90 } }] }, { headers: { 'x-ratelimit-remaining': '999' } });
        },
      }),
    );
    assert.equal(run.error, undefined, run.error?.message);
    noFake(run.lines.join('\n'), 'the verification output');
    // Every file besides the token file is free of them; the summary has no time series values
    for (const name of readdirSync(dir).filter((name) => name !== '.token.local.json')) {
      const text = readFileSync(join(dir, name), 'utf8');
      noFake(text, name);
      assert.ok(!text.includes('2026-11-22'), `${name} holds a time series`);
    }
    assert.ok(readFileSync(tokenFile, 'utf8').includes(ACCESS), 'the token file itself holds the token');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('4. the token file and the run summary are ignored by git', () => {
  assert.ok(isGitIgnored(TOKEN_FILE), TOKEN_FILE);
  assert.ok(isGitIgnored(RESULTS_FILE), RESULTS_FILE);
});

test('5. never more than 40 requests, at least 1 s apart, and a stop at the first 401 or 429', async () => {
  const sleeps = [];
  const sleep = async (ms) => sleeps.push(ms);
  let calls = 0;
  const ok = async () => (calls++, Response.json({ trends: [] }));
  const many = Array.from({ length: 60 }, (_, i) => ({ label: `x${i}`, region: 'US', trendType: 'growing' }));
  const capped = await runVerification({ accessToken: ACCESS, fetch: ok, sleep, plan: many });
  assert.equal(capped.requests, MAX_REQUESTS);
  assert.equal(calls, MAX_REQUESTS);
  assert.ok(sleeps.every((ms) => ms >= 1000) && sleeps.length === MAX_REQUESTS - 1);

  for (const status of [401, 429]) {
    let sent = 0;
    const stop = await runVerification({ accessToken: ACCESS, sleep, plan: many, fetch: async () => (++sent === 2 ? new Response('{"code":2}', { status }) : Response.json({ trends: [] })) });
    assert.equal(stop.requests, 2);
    assert.equal(sent, 2);
    assert.match(stop.stopped, new RegExp(String(status)));
  }
  // The real plan: 9 calls at most, and (c) and (d) only after ID answered 200
  assert.ok(defaultPlan(INTERESTS).length <= 9);
  const rejected = await runVerification({ accessToken: ACCESS, sleep, interests: INTERESTS, fetch: async (url) => (url.includes('/ID/') ? Response.json({ code: 1 }, { status: 400 }) : Response.json({ trends: [] })) });
  assert.equal(rejected.requests, 3, 'a, b and e only');
  assert.equal(rejected.results.filter((r) => r.skipped).length, 6);
});

test('6. the report holds no secret, token, code or raw response body', { skip: !existsSync(join(ROOT, 'docs/pinterest-verification.md')) && 'no report yet' }, () => {
  const report = readFileSync(join(ROOT, 'docs/pinterest-verification.md'), 'utf8');
  const env = parseEnv(readFileSync(join(ROOT, '.env.local'), 'utf8'));
  const real = [env.PINTEREST_APP_SECRET, env.PINTEREST_APP_ID];
  if (existsSync(TOKEN_FILE)) {
    const tokens = JSON.parse(readFileSync(TOKEN_FILE, 'utf8'));
    real.push(tokens.access_token, tokens.refresh_token);
  }
  for (const value of real.filter(Boolean)) assert.ok(!report.includes(value), 'the report holds a credential');
  assert.doesNotMatch(report, /pina_|pinr_|Bearer [A-Za-z0-9]/);
  assert.doesNotMatch(report, /"time_series"\s*:\s*[{[]|"trends"\s*:\s*\[/, 'no raw body');
  assert.doesNotMatch(report, /\b\d{4}-\d{2}-\d{2}"\s*:\s*\d+/, 'no time series values');
});
