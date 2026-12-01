// Weekly Pinterest token check (.github/workflows/pinterest-token-refresh.yml).
// Refreshes Elias's access token when it has less than JOB_REFRESH_DAYS_LEFT
// (10) days, which keeps a weekly run ahead of the 30-day access token and
// renews the 60-day refresh token long before it lapses. A refresh saves the
// new access token and the new refresh token together, or keeps the old pair.
//
// The operator alert: a failure, or a source still marked unavailable, prints
// a structured error line and a GitHub ::error annotation and exits 1, so the
// failed run emails the repository owner. Nothing here prints a token or the
// secret. While SOURCE_PINTEREST_ENABLED isn't "true" it calls nothing.
//
// Env: SOURCE_PINTEREST_ENABLED, PINTEREST_APP_ID, PINTEREST_APP_SECRET,
// PINTEREST_TOKEN_ENCRYPTION_KEY, NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY.

import { pathToFileURL } from 'node:url';
import { ensureValidAccessToken, PinterestAuthError, refreshTokens, safeReason, supabaseTokenStore } from '../src/lib/sources/pinterest/auth.ts';
import { JOB_REFRESH_DAYS_LEFT, readPinterestConfig } from '../src/lib/sources/pinterest/config.ts';

/** The structured alert line, and the annotation GitHub shows on the run. */
export function alertLine(reason) {
  console.error(JSON.stringify({ event: 'pinterest_source_unavailable', reason }));
  if (process.env.GITHUB_ACTIONS === 'true') console.log(`::error title=Pinterest token::${reason}`);
}

/** "off", "valid" or "refreshed"; throws on any failure. */
export async function refreshJob({ env, store, fetch: fetchImpl = fetch, now = Date.now, log = console.log, alert = alertLine }) {
  const config = readPinterestConfig(env);
  if (!config.enabled) {
    log('SOURCE_PINTEREST_ENABLED is not true: nothing refreshed, Pinterest not called');
    return 'off';
  }
  if (!config.appId || !config.appSecret || !config.encryptionKey) {
    throw new PinterestAuthError('PINTEREST_APP_ID, PINTEREST_APP_SECRET and PINTEREST_TOKEN_ENCRYPTION_KEY must be set');
  }
  const before = await store.read();
  await ensureValidAccessToken({
    store,
    key: config.encryptionKey,
    minDaysLeft: JOB_REFRESH_DAYS_LEFT,
    ignoreUnavailable: true,
    alert,
    now,
    refresh: (refreshToken) => refreshTokens({ fetch: fetchImpl, appId: config.appId, appSecret: config.appSecret, refreshToken, now: now() }),
  });
  const after = await store.read();
  if (after?.unavailableSince) {
    const reason = `still marked unavailable since ${after.unavailableSince}: ${after.unavailableReason ?? 'no reason stored'}`;
    alert(reason);
    throw new PinterestAuthError(reason);
  }
  const refreshed = Boolean(before && after && before.updatedAt !== after.updatedAt);
  log(`Pinterest token ${refreshed ? 'refreshed' : 'still valid'}: access until ${after?.accessExpiresAt}, refresh until ${after?.refreshExpiresAt}`);
  return refreshed ? 'refreshed' : 'valid';
}

async function main() {
  let store = null;
  if (process.env.SOURCE_PINTEREST_ENABLED === 'true') {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SECRET_KEY;
    if (!url || !key) throw new PinterestAuthError('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY must be set');
    const { createClient } = await import('@supabase/supabase-js');
    const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    store = supabaseTokenStore(admin.rpc.bind(admin));
  }
  await refreshJob({ env: process.env, store });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`Pinterest token check failed: ${safeReason(error)}`);
    process.exit(1);
  });
}
