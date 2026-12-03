// Where the day's cycle may be generated (docs/MVP.md, Cycle generation gate).
// The first visit of the WIB day generates the cycle and saves it to the one
// shared database, with the settings of whatever served that visit. Three
// times that was the wrong place: an old deployment without a source flag
// (26 Nov 2026, a football line lost), and a local dev server with test flags
// (2 Dec 2026, Pinterest sentences in production recommendations; 3 Dec 2026).
// So only the current production deployment, reached on the production
// domain, generates. Everywhere else shows the stored days and waits for
// production's cycle. A local server may generate only with an explicit
// CYCLE_GENERATE_LOCAL=true, for testing against a database you may change.
// No imports: scripts/cycle-gate.test.mjs runs this file directly.

export type Gate = { allowed: boolean; reason: string };

const hostOf = (value: string | undefined): string | null => {
  if (!value?.trim()) return null;
  try {
    return new URL(value.includes('://') ? value : `https://${value}`).host.toLowerCase();
  } catch {
    return null;
  }
};

/**
 * The production hosts: APP_BASE_URL's and Vercel's own production domain
 * (VERCEL_PROJECT_PRODUCTION_URL, set by Vercel on every deployment).
 */
export function productionHosts(env: Record<string, string | undefined>): string[] {
  return [...new Set([hostOf(env.APP_BASE_URL), hostOf(env.VERCEL_PROJECT_PRODUCTION_URL)].filter((host): host is string => Boolean(host)))];
}

/** Whether this server, answering a request for `host`, may generate today's cycle. */
export function cycleGeneration(env: Record<string, string | undefined>, host: string | null): Gate {
  if (!env.VERCEL_ENV) {
    return env.CYCLE_GENERATE_LOCAL === 'true'
      ? { allowed: true, reason: 'local server with CYCLE_GENERATE_LOCAL=true' }
      : { allowed: false, reason: 'local server; set CYCLE_GENERATE_LOCAL=true to generate here' };
  }
  if (env.VERCEL_ENV !== 'production') return { allowed: false, reason: `${env.VERCEL_ENV} deployment` };
  const allowedHosts = productionHosts(env);
  // Fail closed: without a known production domain nothing here may write the day
  if (!allowedHosts.length) return { allowed: false, reason: 'no production domain known (APP_BASE_URL, VERCEL_PROJECT_PRODUCTION_URL)' };
  const requested = host?.trim().toLowerCase().replace(/:\d+$/, '') ?? '';
  return allowedHosts.includes(requested)
    ? { allowed: true, reason: `production on ${requested}` }
    : { allowed: false, reason: `${requested || 'no host'} is not the production domain (${allowedHosts.join(', ')})` };
}
