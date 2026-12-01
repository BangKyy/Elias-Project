// Pinterest Trial access spike (docs/pinterest-verification.md): shared pieces
// of the OAuth helper (./oauth.mjs) and the verification script (./verify.mjs).
// Scripts only: nothing in the app imports this folder. Nothing here prints,
// logs or throws a token, an authorization code or the app secret.

import { spawn, spawnSync } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join, relative } from 'node:path';
import { parseEnv } from 'node:util';

export const ROOT = join(import.meta.dirname, '..', '..');
export const AUTHORIZATION_URL = 'https://www.pinterest.com/oauth/';
export const TOKEN_URL = 'https://api.pinterest.com/v5/oauth/token';
export const TRENDS_BASE = 'https://api.pinterest.com/v5/trends/keywords';
// Exactly as registered in the Pinterest app, no trailing slash: Pinterest matches it character for character
export const REDIRECT_URI = 'http://localhost:8085';
export const SCOPE = 'user_accounts:read';
export const TOKEN_FILE = join(import.meta.dirname, '.token.local.json');
export const TOKEN_IGNORE_PATTERN = 'scripts/pinterest-verify/*.local.json';

/** PINTEREST_APP_ID and PINTEREST_APP_SECRET from .env.local only; names of the missing ones, never values. */
export function readCredentials(envPath = join(ROOT, '.env.local')) {
  const env = existsSync(envPath) ? parseEnv(readFileSync(envPath, 'utf8')) : {};
  const appId = env.PINTEREST_APP_ID?.trim() || null;
  const appSecret = env.PINTEREST_APP_SECRET?.trim() || null;
  const missing = [!appId && 'PINTEREST_APP_ID', !appSecret && 'PINTEREST_APP_SECRET'].filter(Boolean);
  return { appId, appSecret, missing };
}

/** Replaces every given secret in `text` with "[redacted]". */
export function redact(text, secrets) {
  let out = String(text);
  for (const secret of secrets) if (secret) out = out.split(secret).join('[redacted]');
  return out;
}

export const newState = () => randomBytes(32).toString('base64url');

export function statesMatch(expected, received) {
  const a = Buffer.from(String(expected));
  const b = Buffer.from(String(received ?? ''));
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The authorization URL; only user_accounts:read is ever requested. */
export function authorizationUrl({ appId, state, redirectUri = REDIRECT_URI }) {
  const params = new URLSearchParams({ client_id: appId, redirect_uri: redirectUri, response_type: 'code', scope: SCOPE, state });
  return `${AUTHORIZATION_URL}?${params}`;
}

/** Opens the URL in the default browser, best effort; never throws. */
export function openInBrowser(url) {
  try {
    const [command, args] =
      process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
    spawn(command, args, { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
    return true;
  } catch {
    return false;
  }
}

/**
 * Listens on the redirect URI for exactly one callback. A wrong or missing
 * state, an error from Pinterest or a missing code rejects; any later request
 * gets 409. The server closes after the first callback either way.
 */
export function waitForCallback({ expectedState, port = 8085, host = 'localhost', path = '/', timeoutMs = 5 * 60_000 }) {
  let settle;
  const result = new Promise((resolve, reject) => (settle = { resolve, reject }));
  // Handled here too, so a rejection before the caller awaits it is never unhandled
  result.catch(() => {});
  let handled = false;
  // "localhost" can reach either loopback address depending on the browser, so
  // both are served (on Windows Node took ::1 alone and the browser used 127.0.0.1)
  const hosts = host === 'localhost' ? ['127.0.0.1', '::1'] : [host];
  const servers = [];
  const closeAll = () => {
    for (const each of servers) {
      each.close();
      each.closeAllConnections?.();
    }
  };
  const handler = (request, response) => {
    const url = new URL(request.url ?? '/', `http://${host}:${port}`);
    if (handled) {
      response.writeHead(409, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' }).end('This callback was already handled.');
      return;
    }
    if (url.pathname !== path) {
      response.writeHead(404, { Connection: 'close' }).end();
      return;
    }
    handled = true;
    clearTimeout(timer);
    const finish = (status, text) => {
      response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' }).end(text, closeAll);
    };
    const error = url.searchParams.get('error');
    const code = url.searchParams.get('code');
    if (!statesMatch(expectedState, url.searchParams.get('state'))) {
      finish(400, 'State did not match. Nothing was exchanged.');
      settle.reject(new Error('callback rejected: state did not match'));
    } else if (error) {
      finish(400, 'Pinterest returned an error. Return to the terminal.');
      settle.reject(new Error(`callback rejected: Pinterest returned "${error.slice(0, 60)}"`));
    } else if (!code) {
      finish(400, 'No authorization code. Return to the terminal.');
      settle.reject(new Error('callback rejected: no authorization code'));
    } else {
      finish(200, 'Pinterest authorization received. Close this tab and return to the terminal.');
      settle.resolve({ code });
    }
  };
  const timer = setTimeout(() => {
    handled = true;
    closeAll();
    settle.reject(new Error('no callback within the time limit'));
  }, timeoutMs);
  // The first address must listen; the second (IPv6) is best effort, on the same port
  const listenOn = (address, wanted, required) =>
    new Promise((resolve) => {
      const server = createServer(handler);
      server.on('error', (error) => {
        if (required) {
          clearTimeout(timer);
          closeAll();
          settle.reject(new Error(`could not listen on ${address}:${wanted} (${error.code ?? error.name})`));
        }
        resolve(null);
      });
      server.listen(wanted, address, () => {
        servers.push(server);
        resolve(server.address().port);
      });
    });
  const listening = (async () => {
    const actual = await listenOn(hosts[0], port, true);
    for (const address of hosts.slice(1)) if (actual !== null) await listenOn(address, actual, false);
    return actual;
  })();
  return { result, listening, servers };
}

/**
 * Code → tokens at the token endpoint. Keeps a refresh_token when one comes
 * back, without any refresh logic. Errors carry the status, Pinterest's code
 * and message with every secret redacted.
 */
export async function exchangeCode({ fetch: fetchImpl = fetch, appId, appSecret, code, redirectUri = REDIRECT_URI, now = Date.now() }) {
  let response;
  try {
    response = await fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${appId}:${appSecret}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri }).toString(),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    throw new Error(`token endpoint did not answer (${error?.name ?? 'error'})`);
  }
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = [body?.code !== undefined && `code ${body.code}`, typeof body?.message === 'string' && body.message.slice(0, 200)].filter(Boolean).join(': ');
    throw new Error(redact(`token endpoint answered ${response.status}${detail ? ` (${detail})` : ''}`, [appSecret, code, appId]));
  }
  if (typeof body?.access_token !== 'string' || !body.access_token) throw new Error('token answer has no access_token');
  const refreshAt =
    typeof body.refresh_token_expires_at === 'number'
      ? body.refresh_token_expires_at * 1000
      : typeof body.refresh_token_expires_in === 'number'
        ? now + body.refresh_token_expires_in * 1000
        : null;
  return {
    access_token: body.access_token,
    token_type: typeof body.token_type === 'string' ? body.token_type : 'bearer',
    scope: typeof body.scope === 'string' ? body.scope : '',
    access_expires_at: typeof body.expires_in === 'number' ? new Date(now + body.expires_in * 1000).toISOString() : null,
    ...(typeof body.refresh_token === 'string' && body.refresh_token
      ? { refresh_token: body.refresh_token, refresh_expires_at: refreshAt ? new Date(refreshAt).toISOString() : null }
      : {}),
    received_at: new Date(now).toISOString(),
  };
}

/** Whether git ignores `path` (relative to the repository root). */
export function isGitIgnored(path, root = ROOT) {
  return spawnSync('git', ['check-ignore', '-q', relative(root, path).split('\\').join('/')], { cwd: root }).status === 0;
}

/** Adds the token file pattern to .gitignore when git doesn't ignore it yet; true when it added it. */
export function ensureGitIgnored(path = TOKEN_FILE, root = ROOT) {
  if (isGitIgnored(path, root)) return false;
  const gitignore = join(root, '.gitignore');
  const current = existsSync(gitignore) ? readFileSync(gitignore, 'utf8') : '';
  writeFileSync(gitignore, `${current.replace(/\n*$/, '\n')}\n# Pinterest spike token, never committed\n${TOKEN_IGNORE_PATTERN}\n`);
  if (!isGitIgnored(path, root)) throw new Error('the token file is still not ignored by git: nothing written');
  return true;
}

/** Writes the token file with owner-only permissions. */
export function writeTokenFile(tokens, path = TOKEN_FILE) {
  writeFileSync(path, `${JSON.stringify(tokens, null, 2)}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}

export const tokenDir = dirname(TOKEN_FILE);

// --- Verification --------------------------------------------------------------

export const MAX_REQUESTS = 40;
export const DELAY_MS = 1_100;
const MAX_SAMPLES = 3;

/** One call's summary: never headers sent, a raw body or a time series. */
export function summarize({ path, response, body }) {
  const entry = { path, status: response.status };
  const rateHeaders = {};
  for (const [name, value] of response.headers) if (/ratelimit|retry-after/i.test(name)) rateHeaders[name] = value;
  if (Object.keys(rateHeaders).length) entry.rateLimitHeaders = rateHeaders;
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    entry.responseFields = Object.keys(body);
    if (!response.ok) {
      if (body.code !== undefined) entry.errorCode = body.code;
      if (typeof body.message === 'string') entry.errorMessage = body.message.slice(0, 300);
    }
    if (Array.isArray(body.trends)) {
      entry.items = body.trends.length;
      entry.itemFields = [...new Set(body.trends.flatMap((item) => (item && typeof item === 'object' ? Object.keys(item) : [])))].sort();
      entry.sampleKeywords = body.trends.slice(0, MAX_SAMPLES).map((item) => (typeof item?.keyword === 'string' ? item.keyword.slice(0, 80) : null)).filter(Boolean);
      const series = body.trends.find((item) => item?.time_series && typeof item.time_series === 'object')?.time_series;
      if (series) entry.timeSeriesShape = Array.isArray(series) ? `array of ${series.length}` : `object with ${Object.keys(series).length} date keys`;
    }
  } else {
    entry.responseFields = [];
  }
  return entry;
}

/**
 * The bounded call plan, run in order: (a) ID growing, (b) US growing,
 * (c) ID monthly/yearly/seasonal and (d) ID growing per interest only when
 * (a) answered 200, (e) an invalid region. Never more than MAX_REQUESTS,
 * at least DELAY_MS apart, and stops at the first 401 or 429.
 */
export async function runVerification({ accessToken, fetch: fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), interests, maxRequests = MAX_REQUESTS, delayMs = DELAY_MS, plan }) {
  const results = [];
  let requests = 0;
  let stopped = null;
  const call = async (label, region, trendType, extra = {}) => {
    if (stopped) return null;
    if (requests >= maxRequests) {
      stopped = `request cap of ${maxRequests} reached`;
      return null;
    }
    if (requests > 0) await sleep(delayMs);
    requests++;
    const query = new URLSearchParams({ limit: '5', ...extra });
    const path = `/v5/trends/keywords/${region}/top/${trendType}?${query}`;
    let entry;
    try {
      const response = await fetchImpl(`${TRENDS_BASE}/${region}/top/${trendType}?${query}`, {
        headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(15_000),
      });
      const body = await response.json().catch(() => null);
      entry = { label, ...summarize({ path, response, body }) };
    } catch (error) {
      entry = { label, path, status: 0, errorMessage: `no answer (${error?.name ?? 'error'})` };
    }
    entry.errorMessage &&= redact(entry.errorMessage, [accessToken]);
    results.push(entry);
    if (entry.status === 401 || entry.status === 429) stopped = `stopped after HTTP ${entry.status}`;
    return entry;
  };

  const steps = plan ?? defaultPlan(interests);
  for (const step of steps) {
    if (stopped) break;
    if (step.onlyIfIdOk && results.find((r) => r.label === 'a')?.status !== 200) {
      results.push({ label: step.label, skipped: 'region ID was not accepted in call (a)' });
      continue;
    }
    await call(step.label, step.region, step.trendType, step.extra);
  }
  return { results, requests, stopped };
}

export function defaultPlan(interests) {
  return [
    { label: 'a', region: 'ID', trendType: 'growing' },
    { label: 'b', region: 'US', trendType: 'growing' },
    ...['monthly', 'yearly', 'seasonal'].map((trendType) => ({ label: `c-${trendType}`, region: 'ID', trendType, onlyIfIdOk: true })),
    ...interests.map((interest) => ({ label: `d-${interest}`, region: 'ID', trendType: 'growing', extra: { interests: interest }, onlyIfIdOk: true })),
    { label: 'e', region: 'XX', trendType: 'growing' },
  ];
}
