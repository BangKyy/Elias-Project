// CoinMarketCap settings (docs/MVP.md, CoinMarketCap). Server only, never a
// NEXT_PUBLIC_ variable. No imports: next.config.ts (the licence gate),
// scripts/cmc.test.mjs and the jobs run this file directly.
//
// CoinMarketCap corroborates Finance cards the cycle already picked: the
// 24-hour and 7-day price change in USD of a crypto asset against the median
// of the top 100. Never a card trigger, never a source in a picker, coverage
// claim or the guest feed (BR-4, BR-5). Off until SOURCE_CMC_ENABLED=true.

/** The card's attribution, plain text, no logo or trademark artwork (INPUT B Q3 decides any other form) */
export const CMC_ATTRIBUTION = 'Perubahan harga dari CoinMarketCap (coinmarketcap.com).';

/** Where a run or a cap is counted: the scheduled job, a person's machine, or the app */
export type CmcEnvironment = 'actions' | 'vercel' | 'local';

export type CmcConfig = {
  /** SOURCE_CMC_ENABLED=true */
  enabled: boolean;
  /** Enabled, and nothing in `problems` */
  usable: boolean;
  environment: CmcEnvironment;
  base: string;
  /** CMC_API_KEY is set; its value never leaves the job's request header */
  hasKey: boolean;
  hasLicenseRef: boolean;
  maxRpm: number;
  topN: number;
  retentionDays: number;
  minHistoryDays: number;
  snapshotMaxAgeDays: number;
  monthlyCreditCap: number;
  /** CMC_LLM_PROCESSING_ALLOWED=true: the line may enter the role calls' prompt; otherwise it is only stored and shown */
  llmProcessingAllowed: boolean;
  /** Why an enabled source is still unusable */
  problems: string[];
};

function int(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

const DEFAULT_BASE = 'https://pro-api.coinmarketcap.com';

/** The environment marker Elias already uses (Steam, TMDB): a Vercel deployment, the GitHub job, or else a local machine */
export function cmcEnvironment(env: Record<string, string | undefined>): CmcEnvironment {
  if (env.GITHUB_ACTIONS) return 'actions';
  if (env.VERCEL_ENV) return 'vercel';
  return 'local';
}

/**
 * The licence gate: anywhere but a local machine, the flag on with an empty
 * CMC_LICENSE_REF is a configuration that must not start. next.config.ts
 * throws this message, so a Vercel build fails, and the job exits with it.
 * Null when there is nothing to stop.
 */
export function cmcBootProblem(env: Record<string, string | undefined>): string | null {
  if (env.SOURCE_CMC_ENABLED !== 'true' || cmcEnvironment(env) === 'local') return null;
  if (env.CMC_LICENSE_REF?.trim()) return null;
  return 'SOURCE_CMC_ENABLED=true needs CMC_LICENSE_REF (the path or reference of CoinMarketCap\'s written reply); set it, or set the flag back to false (docs/runbooks/cmc-enable.md)';
}

/** Reads the CoinMarketCap settings. Missing values with the flag off never matter. */
export function readCmcConfig(env: Record<string, string | undefined>): CmcConfig {
  const enabled = env.SOURCE_CMC_ENABLED === 'true';
  const environment = cmcEnvironment(env);
  const base = (env.CMC_API_BASE?.trim() || DEFAULT_BASE).replace(/\/+$/, '');
  const retentionDays = int(env.CMC_SNAPSHOT_RETENTION_DAYS, 30, 1, 365);
  const problems: string[] = [];
  const boot = cmcBootProblem(env);
  if (enabled && boot) problems.push(boot);
  // The Keyless Public API is never used, under either prefix
  if (/\/(public-api|trial-pro-api)(\/|$)/.test(base)) problems.push('CMC_API_BASE points at the Keyless Public API, which Elias never uses');
  return {
    enabled,
    usable: enabled && problems.length === 0,
    environment,
    base,
    hasKey: Boolean(env.CMC_API_KEY?.trim()),
    hasLicenseRef: Boolean(env.CMC_LICENSE_REF?.trim()),
    maxRpm: int(env.CMC_MAX_RPM, 10, 1, 50),
    topN: int(env.CMC_TOP_N, 200, 100, 5000),
    retentionDays,
    // Never more history required than is kept
    minHistoryDays: Math.min(int(env.CMC_MIN_HISTORY_DAYS, 7, 1, 365), retentionDays),
    snapshotMaxAgeDays: int(env.CMC_SNAPSHOT_MAX_AGE_DAYS, 2, 1, 30),
    monthlyCreditCap: int(env.CMC_MONTHLY_CREDIT_CAP, 500, 1, 15_000),
    llmProcessingAllowed: env.CMC_LLM_PROCESSING_ALLOWED === 'true',
    problems,
  };
}

/** CoinMarketCap lines on Finance cards and their attribution: on, and allowed here. */
export const cmcEnabled = () => readCmcConfig(process.env).usable;
