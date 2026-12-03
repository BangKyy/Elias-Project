// Open Library settings (docs/MVP.md, Open Library). Server only, no
// NEXT_PUBLIC_ prefix, and no secret: Open Library needs no key, only a
// User-Agent that names Elias. No imports: scripts/openlibrary.test.mjs and
// the jobs run this file directly.

/** The card's attribution, plain text, no logo, no endorsement */
export const OPENLIBRARY_ATTRIBUTION =
  'Hitungan dari Open Library (openlibrary.org), proyek Internet Archive. Sinyal aktivitas berasal dari pengguna Open Library di seluruh dunia.';

export type OpenLibraryConfig = {
  /** SOURCE_OPENLIBRARY_ENABLED=true: the line on cards and the scheduled jobs */
  enabled: boolean;
  /** SOURCE_OPENLIBRARY_TRENDING_ENABLED=true: the activity part of the line */
  trendingEnabled: boolean;
  /** OPENLIBRARY_TREND_IND_ENABLED, true unless "false": the trend job also counts the Indonesian-edition scope */
  trendIndEnabled: boolean;
  base: string;
  userAgent: string;
  maxRps: number;
  timeoutMs: number;
  /** Availability below this gives no availability part */
  minTotal: number;
  refreshIntervalDays: number;
  /** trending_z_score above this counts a work as rising */
  trendMinZ: number;
  /** A scope's activity needs at least this many active works */
  trendMinActive: number;
  /** The rising count needs at least this many works */
  trendMinRising: number;
  /** A snapshot older than this is ignored */
  trendMaxAgeHours: number;
  trendSnapshotIntervalHours: number;
  trendRetentionDays: number;
  /** Requests in 30 days above which a run alerts */
  runAlertMonthlyRequests: number;
};

function num(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return value?.trim() && Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

const int = (value: string | undefined, fallback: number, min: number, max: number) => Math.round(num(value, fallback, min, max));

export const DEFAULT_OPENLIBRARY_USER_AGENT = 'Elias/1.0 (+https://elias-demo.vercel.app)';

export function readOpenLibraryConfig(env: Record<string, string | undefined>): OpenLibraryConfig {
  return {
    enabled: env.SOURCE_OPENLIBRARY_ENABLED === 'true',
    trendingEnabled: env.SOURCE_OPENLIBRARY_TRENDING_ENABLED === 'true',
    trendIndEnabled: env.OPENLIBRARY_TREND_IND_ENABLED !== 'false',
    base: (env.OPENLIBRARY_BASE?.trim() || 'https://openlibrary.org').replace(/\/+$/, ''),
    userAgent: env.OPENLIBRARY_USER_AGENT?.trim() || DEFAULT_OPENLIBRARY_USER_AGENT,
    maxRps: num(env.OPENLIBRARY_MAX_RPS, 1, 0.1, 3),
    timeoutMs: int(env.OPENLIBRARY_TIMEOUT_MS, 15_000, 1000, 120_000),
    minTotal: int(env.OPENLIBRARY_MIN_TOTAL, 30, 1, 1_000_000),
    refreshIntervalDays: int(env.OPENLIBRARY_REFRESH_INTERVAL_DAYS, 30, 1, 365),
    trendMinZ: num(env.OPENLIBRARY_TREND_MIN_Z, 1, 0, 100),
    trendMinActive: int(env.OPENLIBRARY_TREND_MIN_ACTIVE, 10, 1, 1_000_000),
    trendMinRising: int(env.OPENLIBRARY_TREND_MIN_RISING, 3, 1, 1_000_000),
    trendMaxAgeHours: num(env.OPENLIBRARY_TREND_MAX_AGE_HOURS, 36, 1, 24 * 30),
    trendSnapshotIntervalHours: num(env.OPENLIBRARY_TREND_SNAPSHOT_INTERVAL_HOURS, 24, 1, 24 * 7),
    trendRetentionDays: int(env.OPENLIBRARY_TREND_RETENTION_DAYS, 30, 8, 365),
    runAlertMonthlyRequests: int(env.OPENLIBRARY_RUN_ALERT_MONTHLY_REQUESTS, 6000, 1, 10_000_000),
  };
}

/** Open Library on Arts cards and on the legal pages. */
export const openLibraryEnabled = () => readOpenLibraryConfig(process.env).enabled;
