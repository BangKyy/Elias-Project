// Pinterest OAuth for Elias's own app credentials: the one-time bootstrap
// (scripts/pinterest-oauth.mjs), the token store and its refresh. Server
// only; no relative imports besides types, so scripts and
// scripts/pinterest.test.mjs load this file directly.
//
// Checked against Pinterest's OpenAPI description v5.32.0 and its OAuth
// guide: authorize at https://www.pinterest.com/oauth/, exchange and refresh
// at POST https://api.pinterest.com/v5/oauth/token with HTTP Basic
// client_id:client_secret and a form body. The answer carries access_token,
// expires_in, refresh_token, refresh_token_expires_in or _at, and scope.
// Access tokens last 30 days, continuous refresh tokens 60 days, and every
// refresh returns a new pair: both are saved in one update, or neither.
//
// Nothing here prints or throws a token, the app secret or the encryption
// key: errors carry an HTTP status and Pinterest's numeric code at most.

import { createCipheriv, createDecipheriv, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';

export const AUTHORIZATION_URL = 'https://www.pinterest.com/oauth/';
export const TOKEN_URL = 'https://api.pinterest.com/v5/oauth/token';
const ALLOWED_SCOPE = 'user_accounts:read';
const TIMEOUT_MS = 15_000;
const DAY = 86_400_000;

/** A failure safe to log: never holds a token, the secret or the key. */
export class PinterestAuthError extends Error {
  readonly status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'PinterestAuthError';
    this.status = status;
  }
}

/** A failure's message when it is ours, else only its kind: another error's message could hold anything. */
export function safeReason(error: unknown): string {
  if (error instanceof PinterestAuthError) return error.message;
  return error instanceof Error ? error.name : 'unknown error';
}

// --- Encryption at rest (AES-256-GCM) ----------------------------------------

function keyBytes(key: string): Buffer {
  const bytes = Buffer.from(key, 'base64');
  if (bytes.length !== 32) throw new PinterestAuthError('PINTEREST_TOKEN_ENCRYPTION_KEY must be 32 bytes, base64-encoded');
  return bytes;
}

/** "v1.<iv>.<tag>.<ciphertext>", base64url. */
export function encryptToken(plain: string, key: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyBytes(key), iv);
  const sealed = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), sealed].map((part) => (typeof part === 'string' ? part : part.toString('base64url'))).join('.');
}

export function decryptToken(sealed: string, key: string): string {
  const [version, iv, tag, data] = sealed.split('.');
  if (version !== 'v1' || !iv || !tag || !data) throw new PinterestAuthError('stored token is not in the expected format');
  try {
    const decipher = createDecipheriv('aes-256-gcm', keyBytes(key), Buffer.from(iv, 'base64url'));
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
  } catch (error) {
    if (error instanceof PinterestAuthError) throw error;
    throw new PinterestAuthError('stored token could not be decrypted: wrong PINTEREST_TOKEN_ENCRYPTION_KEY?');
  }
}

// --- OAuth ------------------------------------------------------------------

export type TokenSet = {
  accessToken: string;
  refreshToken: string;
  /** ISO times */
  accessExpiresAt: string;
  refreshExpiresAt: string;
  scopes: string;
};

/** 32 random bytes, base64url. */
export function newState(): string {
  return randomBytes(32).toString('base64url');
}

/** Constant-time comparison of the state sent and the state returned. */
export function statesMatch(expected: string, received: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(received);
  return a.length === b.length && timingSafeEqual(a, b);
}

function assertScope(scope: string): void {
  if (scope !== ALLOWED_SCOPE) throw new PinterestAuthError(`only the ${ALLOWED_SCOPE} scope may be requested`);
}

export function authorizationUrl({ appId, redirectUri, scope, state }: { appId: string; redirectUri: string; scope: string; state: string }): string {
  assertScope(scope);
  const params = new URLSearchParams({ client_id: appId, redirect_uri: redirectUri, response_type: 'code', scope, state });
  return `${AUTHORIZATION_URL}?${params}`;
}

const isText = (value: unknown): value is string => typeof value === 'string' && value.length > 0;

/** The token endpoint's answer, or a failure: a partial answer is never taken. */
export function parseTokenResponse(body: unknown, now: number): TokenSet {
  const data = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
  const expiresIn = data.expires_in;
  if (!isText(data.access_token) || !isText(data.refresh_token) || typeof expiresIn !== 'number' || !(expiresIn > 0)) {
    throw new PinterestAuthError('Pinterest token answer is missing the access token, the refresh token or their expiry');
  }
  const refreshAt =
    typeof data.refresh_token_expires_at === 'number' && data.refresh_token_expires_at > 0
      ? data.refresh_token_expires_at * 1000
      : typeof data.refresh_token_expires_in === 'number' && data.refresh_token_expires_in > 0
        ? now + data.refresh_token_expires_in * 1000
        : null;
  if (!refreshAt) throw new PinterestAuthError('Pinterest token answer has no refresh token expiry');
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    accessExpiresAt: new Date(now + expiresIn * 1000).toISOString(),
    refreshExpiresAt: new Date(refreshAt).toISOString(),
    scopes: typeof data.scope === 'string' ? data.scope : '',
  };
}

type Fetch = typeof fetch;
type Credentials = { fetch: Fetch; appId: string; appSecret: string; now?: number };

async function tokenRequest({ fetch: fetchImpl, appId, appSecret, now = Date.now() }: Credentials, form: Record<string, string>): Promise<TokenSet> {
  let response: Response;
  try {
    response = await fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${appId}:${appSecret}`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(form).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    throw new PinterestAuthError(`Pinterest token endpoint did not answer (${error instanceof Error ? error.name : 'error'})`);
  }
  if (!response.ok) {
    // Only Pinterest's numeric code: the rest of an error body is never echoed
    const code = await response
      .json()
      .then((body: unknown) => (typeof (body as { code?: unknown })?.code === 'number' ? (body as { code: number }).code : null))
      .catch(() => null);
    throw new PinterestAuthError(`Pinterest token endpoint answered ${response.status}${code !== null ? ` (code ${code})` : ''}`, response.status);
  }
  return parseTokenResponse(await response.json().catch(() => null), now);
}

/** Authorization code → the first token pair. */
export function exchangeCode(credentials: Credentials & { code: string; redirectUri: string }): Promise<TokenSet> {
  return tokenRequest(credentials, { grant_type: 'authorization_code', code: credentials.code, redirect_uri: credentials.redirectUri });
}

/** Refresh token → a new access token and a new refresh token. */
export function refreshTokens(credentials: Credentials & { refreshToken: string }): Promise<TokenSet> {
  return tokenRequest(credentials, { grant_type: 'refresh_token', refresh_token: credentials.refreshToken });
}

// --- Token store -------------------------------------------------------------

/** The tokens as stored: encrypted, with their expiry. */
export type SealedTokens = {
  accessTokenEnc: string;
  refreshTokenEnc: string;
  accessExpiresAt: string;
  refreshExpiresAt: string;
  scopes: string;
};

export type StoredToken = SealedTokens & { unavailableSince: string | null; unavailableReason: string | null; updatedAt: string };

/** One row, written only with the secret key (supabase/migrations/20261130090000_pinterest.sql). */
export type TokenStore = {
  read(): Promise<StoredToken | null>;
  /** Takes the refresh lock for `seconds`; false while another run holds it */
  lock(owner: string, seconds: number): Promise<boolean>;
  /** Writes both tokens in one update and releases the lock; false when `owner` no longer holds it */
  save(owner: string, tokens: SealedTokens): Promise<boolean>;
  unlock(owner: string): Promise<void>;
  /** First tokens from the OAuth bootstrap: replaces the row and clears "unavailable" */
  bootstrap(tokens: SealedTokens): Promise<void>;
  markUnavailable(reason: string): Promise<void>;
};

type Rpc = (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string } | null }>;

/** The token store over Supabase RPCs; `rpc` is `admin.rpc.bind(admin)`. Errors name the function and code only. */
export function supabaseTokenStore(rpc: Rpc): TokenStore {
  const call = async (fn: string, args?: Record<string, unknown>) => {
    const { data, error } = await rpc(fn, args);
    // An error's details could echo a row: only its code leaves
    if (error) throw new PinterestAuthError(`token store: ${fn} failed${error.code ? ` (${error.code})` : ''}`);
    return data;
  };
  const sealedArgs = (tokens: SealedTokens) => ({
    p_access_token_enc: tokens.accessTokenEnc,
    p_refresh_token_enc: tokens.refreshTokenEnc,
    p_access_expires_at: tokens.accessExpiresAt,
    p_refresh_expires_at: tokens.refreshExpiresAt,
    p_scopes: tokens.scopes,
  });
  return {
    async read() {
      const rows = (await call('pinterest_token_read')) as Record<string, string | null>[] | null;
      const row = rows?.[0];
      if (!row) return null;
      return {
        accessTokenEnc: row.access_token_enc ?? '',
        refreshTokenEnc: row.refresh_token_enc ?? '',
        accessExpiresAt: row.access_expires_at ?? '',
        refreshExpiresAt: row.refresh_expires_at ?? '',
        scopes: row.scopes ?? '',
        unavailableSince: row.unavailable_since,
        unavailableReason: row.unavailable_reason,
        updatedAt: row.updated_at ?? '',
      };
    },
    lock: async (owner, seconds) => (await call('pinterest_token_lock', { p_owner: owner, p_seconds: seconds })) === true,
    save: async (owner, tokens) => (await call('pinterest_token_save', { p_owner: owner, ...sealedArgs(tokens) })) === true,
    unlock: async (owner) => void (await call('pinterest_token_unlock', { p_owner: owner })),
    bootstrap: async (tokens) => void (await call('pinterest_token_bootstrap', sealedArgs(tokens))),
    markUnavailable: async (reason) => void (await call('pinterest_mark_unavailable', { p_reason: reason.slice(0, 200) })),
  };
}

export function sealTokens(tokens: TokenSet, key: string): SealedTokens {
  return {
    accessTokenEnc: encryptToken(tokens.accessToken, key),
    refreshTokenEnc: encryptToken(tokens.refreshToken, key),
    accessExpiresAt: tokens.accessExpiresAt,
    refreshExpiresAt: tokens.refreshExpiresAt,
    scopes: tokens.scopes,
  };
}

export type TokenDeps = {
  store: TokenStore;
  /** refreshTokens with the app's credentials */
  refresh: (refreshToken: string) => Promise<TokenSet>;
  /** PINTEREST_TOKEN_ENCRYPTION_KEY */
  key: string;
  /** Refresh when the access token has less than this left */
  minDaysLeft: number;
  /** Raised once per failure that marks the source unavailable; the reason holds no secret */
  alert: (reason: string) => void;
  /** The weekly job tries even when an earlier failure marked the source unavailable */
  ignoreUnavailable?: boolean;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  lockSeconds?: number;
  /** How long a run without the lock waits for the one refreshing */
  waitMs?: number;
};

/**
 * A valid access token, refreshed first when it has less than `minDaysLeft`.
 * Two runs never refresh at once: the lock is taken in the database, and a
 * run without it waits for the other's tokens. A failed refresh leaves the
 * stored pair as it was, marks the source unavailable and raises the alert.
 */
export async function ensureValidAccessToken(deps: TokenDeps): Promise<string> {
  const { store, key } = deps;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const fail = async (reason: string): Promise<never> => {
    await store.markUnavailable(reason).catch(() => {});
    deps.alert(reason);
    throw new PinterestAuthError(reason);
  };

  const row = await store.read();
  if (!row) throw new PinterestAuthError('no Pinterest token is stored: run the OAuth bootstrap (docs/pinterest-runbook.md)');
  if (row.unavailableSince && !deps.ignoreUnavailable) {
    throw new PinterestAuthError(`the source is marked unavailable since ${row.unavailableSince}: ${row.unavailableReason ?? 'no reason stored'}`);
  }
  const accessLeft = Date.parse(row.accessExpiresAt) - now();
  if (accessLeft > deps.minDaysLeft * DAY) return decryptToken(row.accessTokenEnc, key);
  if (!(Date.parse(row.refreshExpiresAt) > now())) return fail('the refresh token has expired: rerun the OAuth bootstrap');

  const owner = randomUUID();
  if (!(await store.lock(owner, deps.lockSeconds ?? 120))) {
    // Another run is refreshing: its new pair, or this one while it is still valid
    const step = 500;
    for (let waited = 0; waited < (deps.waitMs ?? 10_000); waited += step) {
      await sleep(step);
      const latest = await store.read();
      if (latest && latest.updatedAt !== row.updatedAt && Date.parse(latest.accessExpiresAt) > now()) {
        return decryptToken(latest.accessTokenEnc, key);
      }
    }
    if (accessLeft > 0) return decryptToken(row.accessTokenEnc, key);
    throw new PinterestAuthError('another run is refreshing the Pinterest token');
  }

  let fresh: TokenSet;
  try {
    fresh = await deps.refresh(decryptToken(row.refreshTokenEnc, key));
  } catch (error) {
    await store.unlock(owner).catch(() => {});
    return fail(`refreshing the Pinterest token failed: ${safeReason(error)}`);
  }
  if (!(await store.save(owner, sealTokens(fresh, key)))) return fail('the refreshed Pinterest tokens could not be saved: rerun the OAuth bootstrap');
  return fresh.accessToken;
}

// --- One-time bootstrap -------------------------------------------------------

export type Callback = { code?: string | null; state?: string | null; error?: string | null };

export type BootstrapDeps = {
  appId: string | null;
  appSecret: string | null;
  redirectUri: string | null;
  key: string | null;
  scope: string;
  store: TokenStore;
  fetch: Fetch;
  /** Serves the redirect URI on localhost until Pinterest calls it back */
  waitForCallback: (redirectUri: string) => Promise<Callback>;
  /** Shown to the person running it: the authorization URL and the outcome, never a token */
  log: (line: string) => void;
  now?: () => number;
};

/** Where a local bootstrap can listen: http on localhost with an explicit port. */
export function localRedirect(redirectUri: string): { hostname: string; port: number; path: string } {
  const url = URL.canParse(redirectUri) ? new URL(redirectUri) : null;
  if (!url || url.protocol !== 'http:' || !['localhost', '127.0.0.1'].includes(url.hostname) || !url.port) {
    throw new PinterestAuthError('PINTEREST_REDIRECT_URI must be http://localhost:<port>/ for the local bootstrap');
  }
  return { hostname: url.hostname, port: Number(url.port), path: url.pathname };
}

/**
 * The Authorization Code flow once, by hand: prints the URL to open, takes
 * the callback, checks its state, exchanges the code and stores the pair.
 */
export async function runOAuthBootstrap(deps: BootstrapDeps): Promise<{ accessExpiresAt: string; refreshExpiresAt: string; scopes: string }> {
  const { appId, appSecret, redirectUri, key } = deps;
  const missing = [
    ['PINTEREST_APP_ID', appId],
    ['PINTEREST_APP_SECRET', appSecret],
    ['PINTEREST_REDIRECT_URI', redirectUri],
    ['PINTEREST_TOKEN_ENCRYPTION_KEY', key],
  ].flatMap(([name, value]) => (value ? [] : [name]));
  if (missing.length || !appId || !appSecret || !redirectUri || !key) throw new PinterestAuthError(`not set: ${missing.join(', ')}`);
  localRedirect(redirectUri);
  keyBytes(key);

  const state = newState();
  deps.log(`Open this URL, sign in to the Pinterest account that owns the app, and approve:\n${authorizationUrl({ appId, redirectUri, scope: deps.scope, state })}`);
  const callback = await deps.waitForCallback(redirectUri);
  if (callback.error) throw new PinterestAuthError(`Pinterest declined the authorization (${callback.error.slice(0, 60)})`);
  if (!callback.state || !statesMatch(state, callback.state)) throw new PinterestAuthError('the callback state did not match: nothing was exchanged or stored');
  if (!callback.code) throw new PinterestAuthError('the callback carried no authorization code');

  const tokens = await exchangeCode({ fetch: deps.fetch, appId, appSecret, code: callback.code, redirectUri, now: (deps.now ?? Date.now)() });
  const granted = tokens.scopes.split(/[\s,]+/).filter(Boolean);
  if (granted.some((scope) => scope !== ALLOWED_SCOPE)) {
    throw new PinterestAuthError(`Pinterest granted more than ${ALLOWED_SCOPE} (${granted.join(', ')}): nothing was stored`);
  }
  await deps.store.bootstrap(sealTokens(tokens, key));
  deps.log(`Pinterest OAuth completed. Access token expires ${tokens.accessExpiresAt}; refresh token expires ${tokens.refreshExpiresAt}.`);
  return { accessExpiresAt: tokens.accessExpiresAt, refreshExpiresAt: tokens.refreshExpiresAt, scopes: tokens.scopes };
}
