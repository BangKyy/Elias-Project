// OpenAlex settings (docs/MVP.md, OpenAlex). Server only: the key never
// reaches the client, a log, an error message or a card. No imports:
// scripts/openalex.test.mjs and the refresh job run this file directly.

/** The card's attribution, plain text, no logo (the data is CC0, so credit is courtesy) */
export const OPENALEX_ATTRIBUTION = 'Data hitungan dari OpenAlex';

export type OpenAlexConfig = {
  /** SOURCE_OPENALEX_ENABLED=true */
  enabled: boolean;
  base: string;
  key: string | null;
  maxRps: number;
  budgetFloorUsd: number;
  minBase: number;
  refreshIntervalDays: number;
};

function num(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return value?.trim() && Number.isFinite(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

export function readOpenAlexConfig(env: Record<string, string | undefined>): OpenAlexConfig {
  return {
    enabled: env.SOURCE_OPENALEX_ENABLED === 'true',
    base: env.OPENALEX_API_BASE?.trim() || 'https://api.openalex.org',
    key: env.OPENALEX_API_KEY?.trim() || null,
    maxRps: num(env.OPENALEX_MAX_RPS, 10, 1, 50),
    budgetFloorUsd: num(env.OPENALEX_BUDGET_FLOOR_USD, 0.2, 0, 1000),
    minBase: Math.round(num(env.OPENALEX_MIN_BASE, 30, 1, 1_000_000)),
    refreshIntervalDays: Math.round(num(env.OPENALEX_REFRESH_INTERVAL_DAYS, 7, 1, 90)),
  };
}

/** OpenAlex on Education and Technology cards and on the legal pages. */
export const openAlexEnabled = () => readOpenAlexConfig(process.env).enabled;
