// One-time Pinterest OAuth bootstrap (docs/pinterest-runbook.md), run by hand
// on a laptop, never deployed: there is no app route for it (NV-1). It opens a
// listener on the registered localhost redirect, prints the authorization URL
// to open, checks the returned state, exchanges the code for Elias's own token
// pair and stores it encrypted (pinterest_auth.oauth_token). It asks only for
// user_accounts:read. It prints the URL and the outcome with expiry times,
// never a token or the app secret.
//
// Register this redirect URI in the Pinterest app's Configure tab exactly as
// PINTEREST_REDIRECT_URI has it: Pinterest compares it character for
// character, trailing slash included. The one registered for Elias is
//
//     http://localhost:8085
//
// Env (from .env.local): PINTEREST_APP_ID, PINTEREST_APP_SECRET,
// PINTEREST_REDIRECT_URI, PINTEREST_TOKEN_ENCRYPTION_KEY,
// NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY.
// `npm run pinterest:oauth`

import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';
import { localRedirect, PinterestAuthError, runOAuthBootstrap, safeReason, supabaseTokenStore } from '../src/lib/sources/pinterest/auth.ts';
import { OAUTH_SCOPE, readPinterestConfig } from '../src/lib/sources/pinterest/config.ts';

const CALLBACK_TIMEOUT_MS = 5 * 60_000;

/**
 * Serves the redirect URI once and resolves with what Pinterest sent back.
 * "localhost" is served on both loopback addresses: on Windows Node took ::1
 * alone while the browser used 127.0.0.1 (30 Nov 2026).
 */
export function listenForCallback(redirectUri, { timeoutMs = CALLBACK_TIMEOUT_MS } = {}) {
  const { hostname, port, path } = localRedirect(redirectUri);
  const hosts = hostname === 'localhost' ? ['127.0.0.1', '::1'] : [hostname];
  const servers = [];
  const closeAll = () => servers.forEach((server) => (server.close(), server.closeAllConnections?.()));
  return new Promise((resolve, reject) => {
    let done = false;
    const handler = (request, response) => {
      const url = new URL(request.url ?? '/', `http://${hostname}:${port}`);
      if (done || url.pathname !== path) {
        response.writeHead(done ? 409 : 404, { Connection: 'close' }).end();
        return;
      }
      done = true;
      clearTimeout(timer);
      response
        .writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', Connection: 'close' })
        .end('Pinterest authorization received. Close this tab and return to the terminal.', closeAll);
      resolve({ code: url.searchParams.get('code'), state: url.searchParams.get('state'), error: url.searchParams.get('error') });
    };
    const timer = setTimeout(() => {
      done = true;
      closeAll();
      reject(new PinterestAuthError('no callback from Pinterest within 5 minutes'));
    }, timeoutMs);
    hosts.forEach((host, i) => {
      const server = createServer(handler);
      server.on('error', (error) => {
        // The first address must listen; the second (IPv6) is best effort
        if (i > 0) return;
        clearTimeout(timer);
        closeAll();
        reject(new PinterestAuthError(`could not listen on ${host}:${port} (${error.code ?? error.name})`));
      });
      server.listen(port, host, () => servers.push(server));
    });
  });
}

async function main() {
  const config = readPinterestConfig(process.env);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new PinterestAuthError('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY must be set');
  const { createClient } = await import('@supabase/supabase-js');
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  await runOAuthBootstrap({
    appId: config.appId,
    appSecret: config.appSecret,
    redirectUri: config.redirectUri,
    key: config.encryptionKey,
    scope: OAUTH_SCOPE,
    store: supabaseTokenStore(admin.rpc.bind(admin)),
    fetch,
    waitForCallback: listenForCallback,
    log: (line) => console.log(line),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`Pinterest OAuth failed: ${safeReason(error)}`);
    process.exit(1);
  });
}
