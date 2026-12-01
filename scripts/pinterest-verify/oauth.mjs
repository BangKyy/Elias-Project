// Pinterest Trial access spike, step 1: the OAuth helper. Reads
// PINTEREST_APP_ID and PINTEREST_APP_SECRET from .env.local only, asks for
// user_accounts:read only, accepts one callback on http://localhost:8085
// (registered in the Pinterest app exactly so, without a trailing slash;
// `-- --redirect http://localhost:3000` uses another registered localhost URI), checks its state, exchanges
// the code and writes the tokens to ./.token.local.json (gitignored, mode
// 0600). Prints only the outcome, the scope granted and expiry times.
// `npm run pinterest-verify:oauth`

import { pathToFileURL } from 'node:url';
import { authorizationUrl, ensureGitIgnored, exchangeCode, newState, openInBrowser, readCredentials, redact, REDIRECT_URI, TOKEN_FILE, TOKEN_IGNORE_PATTERN, waitForCallback, writeTokenFile } from './lib.mjs';

/** A registered http://localhost:<port> URI from `--redirect`, else the default. */
export function redirectFromArgs(args = process.argv.slice(2)) {
  const index = args.indexOf('--redirect');
  const uri = index >= 0 ? args[index + 1] : REDIRECT_URI;
  const url = uri && URL.canParse(uri) ? new URL(uri) : null;
  if (!url || url.protocol !== 'http:' || url.hostname !== 'localhost' || !url.port) throw new Error('--redirect must be a registered http://localhost:<port> URI');
  return uri;
}

export async function runOAuth({ credentials = readCredentials(), fetch: fetchImpl = fetch, log = console.log, open = openInBrowser, redirectUri = REDIRECT_URI, port = Number(new URL(redirectUri).port), tokenFile = TOKEN_FILE, ensureIgnored = () => ensureGitIgnored(tokenFile), timeoutMs } = {}) {
  const { appId, appSecret, missing } = credentials;
  if (missing.length) throw new Error(`missing in .env.local: ${missing.join(', ')}`);
  if (ensureIgnored()) log(`Added ${TOKEN_IGNORE_PATTERN} to .gitignore so the token file is never committed.`);

  const state = newState();
  const callback = waitForCallback({ expectedState: state, port, timeoutMs });
  await callback.listening;
  const url = authorizationUrl({ appId, state, redirectUri });
  log(`Open this URL, sign in to the Pinterest account that owns the app, and approve (scope: user_accounts:read only):\n${url}`);
  if (open(url, await callback.listening)) log(`Tried to open it in your default browser. Waiting for the callback on ${redirectUri} ...`);

  let code;
  try {
    ({ code } = await callback.result);
    const tokens = await exchangeCode({ fetch: fetchImpl, appId, appSecret, code, redirectUri });
    writeTokenFile(tokens, tokenFile);
    log('Success: tokens written to scripts/pinterest-verify/.token.local.json (gitignored, owner-only).');
    log(`Scope granted: ${tokens.scope || '(none reported)'}`);
    log(`Access token expires: ${tokens.access_expires_at ?? 'not reported'}`);
    log(tokens.refresh_token ? `Refresh token received, expires: ${tokens.refresh_expires_at ?? 'not reported'}` : 'No refresh token in the answer.');
    return { scope: tokens.scope, accessExpiresAt: tokens.access_expires_at, refreshExpiresAt: tokens.refresh_expires_at ?? null };
  } catch (error) {
    throw new Error(redact(error?.message ?? 'failed', [appSecret, code]));
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  Promise.resolve()
    .then(() => runOAuth({ redirectUri: redirectFromArgs() }))
    .catch((error) => {
      console.error(`Failure: ${error.message}`);
      process.exit(1);
    });
}
