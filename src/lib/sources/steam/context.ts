import { todayInJakarta } from '../../dates';
import { createAdminClient } from '../../supabase/admin';
import { collectSteamContext, type SnapshotRow, type SteamContext } from './compose';
import { readSteamConfig } from './config';
import { STEAM_GAMES } from './seed';

// Steam context for game trends (docs/MVP.md, Steam). Server only, and called
// from one place: the daily cycle's generation step (../../insights/live),
// after the trends model has picked the cards, so the line reaches the
// per-role calls and is stored with the card (BR-6, AR-9). Reads the counts
// the snapshot job stores each evening (scripts/steam-snapshot.mjs) and never
// calls Steam. Steam never makes a card. Off until SOURCE_STEAM_ENABLED=true,
// and on a deployment also until STEAM_TERMS_ACK_REF is set (./config).

/**
 * The Steam line for each game trend naming a curated game, by position.
 * Empty when the source is off or anything fails. Never throws.
 */
export async function steamContextFor(trends: { tags: string[]; signal: string; brandCategories?: string[] }[]): Promise<Map<number, SteamContext>> {
  const config = readSteamConfig(process.env);
  if (!config.enabled) return new Map();
  if (!config.usable) {
    console.warn('Steam: not used,', config.problems.join('; '));
    return new Map();
  }
  const admin = createAdminClient();
  if (!admin) return new Map();
  return collectSteamContext(trends, {
    usable: config.usable,
    games: STEAM_GAMES.slice(0, config.watchlistMax),
    minNameLength: config.minNameLength,
    today: todayInJakarta(),
    log: console,
    read: async (appids, since) => {
      const { data, error } = await admin.rpc('steam_read', { p_appids: appids, p_since: since });
      if (error) throw new Error(error.message);
      return (data ?? []) as SnapshotRow[];
    },
  }).catch(() => new Map());
}
