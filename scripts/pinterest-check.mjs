// Manual Trends check for the runbook (docs/pinterest-runbook.md): one call
// per region given, trend type "growing", no interest filter, 5 keywords. It
// prints only whether each region answered and how many keywords came back,
// never a keyword, a token or the secret, and stores nothing. Run by hand
// after the OAuth bootstrap; the app's flags don't apply to it.
//
// `npm run pinterest:check -- ID US`

import { pathToFileURL } from 'node:url';
import { createRequestCounter, createTrendsClient, PinterestHttpError } from '../src/lib/sources/pinterest/adapter.ts';
import { CYCLE_REFRESH_DAYS_LEFT, readPinterestConfig, SUPPORTED_REGIONS } from '../src/lib/sources/pinterest/config.ts';
import { ensureValidAccessToken, PinterestAuthError, refreshTokens, safeReason, supabaseTokenStore } from '../src/lib/sources/pinterest/auth.ts';

/** "ID: answered 400 (code 1), not supported" or "US: 5 keywords" per region. */
export async function checkRegions({ regions, client }) {
  const lines = [];
  for (const region of regions) {
    const listed = SUPPORTED_REGIONS.includes(region) ? 'listed in API v5.32.0' : 'not listed in API v5.32.0';
    try {
      const trends = await client.trends({ region, trendType: 'growing', limit: 5 });
      lines.push(`${region} (${listed}): answered with ${trends.length} keywords`);
    } catch (error) {
      const reason = error instanceof PinterestHttpError ? error.message : safeReason(error);
      lines.push(`${region} (${listed}): ${reason}`);
    }
  }
  return lines;
}

async function main() {
  const regions = process.argv.slice(2).map((region) => region.toUpperCase());
  if (!regions.length) throw new PinterestAuthError('name at least one region, e.g. npm run pinterest:check -- ID US');
  const config = readPinterestConfig(process.env);
  if (!config.appId || !config.appSecret || !config.encryptionKey) {
    throw new PinterestAuthError('PINTEREST_APP_ID, PINTEREST_APP_SECRET and PINTEREST_TOKEN_ENCRYPTION_KEY must be set');
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) throw new PinterestAuthError('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY must be set');
  const { createClient } = await import('@supabase/supabase-js');
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const accessToken = await ensureValidAccessToken({
    store: supabaseTokenStore(admin.rpc.bind(admin)),
    key: config.encryptionKey,
    minDaysLeft: CYCLE_REFRESH_DAYS_LEFT,
    alert: (reason) => console.error(`Pinterest token: ${reason}`),
    refresh: (refreshToken) => refreshTokens({ fetch, appId: config.appId, appSecret: config.appSecret, refreshToken }),
  });
  const client = createTrendsClient({ fetch, accessToken, rps: config.rps, counter: createRequestCounter(regions.length * 3) });
  for (const line of await checkRegions({ regions, client })) console.log(line);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`Pinterest check failed: ${safeReason(error)}`);
    process.exit(1);
  });
}
