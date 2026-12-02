// Steam settings (docs/MVP.md, Steam). Server only. No imports:
// scripts/steam.test.mjs and the snapshot job run this file directly.

/** The card's attribution, text only: no Valve or Steam logo, nothing implying partnership */
export const STEAM_ATTRIBUTION = 'Data pemain dari Steam (steampowered.com)';

export type SteamConfig = {
  /** SOURCE_STEAM_ENABLED=true */
  enabled: boolean;
  /** Enabled, and on a deployment a written risk decision recorded */
  usable: boolean;
  deployed: boolean;
  base: string;
  maxRps: number;
  watchlistMax: number;
  retentionDays: number;
  minNameLength: number;
  /** Why an enabled source is still unusable */
  problems: string[];
};

function int(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

/**
 * Reads the Steam settings. The Steam Web API terms (2010) say nothing about
 * commercial use and Valve can end access at any time, so on a deployment
 * (VERCEL_ENV set, or GITHUB_ACTIONS for the snapshot job) the source stays
 * off, whatever the flag says, until STEAM_TERMS_ACK_REF records the written
 * risk decision.
 */
export function readSteamConfig(env: Record<string, string | undefined>): SteamConfig {
  const enabled = env.SOURCE_STEAM_ENABLED === 'true';
  const deployed = Boolean(env.VERCEL_ENV || env.GITHUB_ACTIONS);
  const problems: string[] = [];
  if (enabled && deployed && !env.STEAM_TERMS_ACK_REF?.trim()) {
    problems.push('STEAM_TERMS_ACK_REF is empty: deployments keep Steam off until the risk decision is recorded');
  }
  return {
    enabled,
    usable: enabled && problems.length === 0,
    deployed,
    base: env.STEAM_API_BASE?.trim() || 'https://api.steampowered.com',
    maxRps: int(env.STEAM_MAX_RPS, 1, 1, 10),
    watchlistMax: int(env.STEAM_WATCHLIST_MAX, 50, 1, 200),
    retentionDays: Math.max(int(env.STEAM_SNAPSHOT_RETENTION_DAYS, 30, 1, 365), 9),
    minNameLength: int(env.STEAM_MIN_NAME_LEN, 5, 1, 50),
    problems,
  };
}

/** Steam on game cards and in the legal attribution: on, and allowed here. */
export const steamEnabled = () => readSteamConfig(process.env).usable;
