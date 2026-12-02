// TMDB settings (docs/MVP.md, TMDB). Server only: nothing here may reach the
// client, and the token is never logged. No imports: scripts/tmdb.test.mjs
// and scripts/tmdb-check.mjs run this file directly.

/** Films and series; never /trending/person or /trending/all */
export const MEDIA_TYPES = ['movie', 'tv'] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];

/** A trending page holds 20 titles, and Elias reads the first page only */
const MAX_TOP_N = 20;

export type TmdbConfig = {
  /** SOURCE_TMDB_ENABLED=true */
  enabled: boolean;
  /** Enabled, a token set, and on a deployment a basis recorded */
  usable: boolean;
  token: string | null;
  /** Why TMDB may run: "non-commercial: …" or "agreement: …" (TMDB_USE_BASIS) */
  basis: string | null;
  deployed: boolean;
  topN: number;
  maxRps: number;
  retentionDays: number;
  /** Why an enabled source is still unusable, without any secret */
  problems: string[];
};

function positiveInt(value: string | undefined, fallback: number, max: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? Math.min(parsed, max) : fallback;
}

// "non-commercial: product owner, 2 Dec 2026" or "agreement: TMDB-2027-001"
const BASIS = /^(non-commercial|agreement):\s*\S/;

/**
 * Reads the TMDB settings. A Developer key is for non-commercial use only
 * (TMDB API terms §2.A), so on a deployment (VERCEL_ENV set) the source stays
 * off, whatever the flag says, until TMDB_USE_BASIS records why it may run:
 * the owner's statement that Elias earns no revenue, or TMDB's written
 * agreement. Once Elias earns money, only an agreement will do.
 */
export function readTmdbConfig(env: Record<string, string | undefined>): TmdbConfig {
  const enabled = env.SOURCE_TMDB_ENABLED === 'true';
  const token = env.TMDB_ACCESS_TOKEN?.trim() || null;
  const basis = env.TMDB_USE_BASIS?.trim() || null;
  const deployed = Boolean(env.VERCEL_ENV);
  const problems: string[] = [];
  if (enabled && !token) problems.push('TMDB_ACCESS_TOKEN is empty');
  if (enabled && deployed && !(basis && BASIS.test(basis))) {
    problems.push('TMDB_USE_BASIS must start with "non-commercial:" or "agreement:": a Developer key is for non-commercial use, so deployments keep TMDB off without one');
  }
  return {
    enabled,
    usable: enabled && problems.length === 0,
    token,
    basis,
    deployed,
    topN: positiveInt(env.TMDB_TOP_N, MAX_TOP_N, MAX_TOP_N),
    maxRps: positiveInt(env.TMDB_MAX_RPS, 4, 20),
    retentionDays: Math.max(positiveInt(env.TMDB_SNAPSHOT_RETENTION_DAYS, 30, 365), 8),
    problems,
  };
}

/** TMDB on Entertainment cards and in the legal attribution: on, with a token, and allowed here. */
export const tmdbEnabled = () => readTmdbConfig(process.env).usable;
