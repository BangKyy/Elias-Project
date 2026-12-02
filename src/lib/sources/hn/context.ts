import { createAdminClient } from '../../supabase/admin';
import { collectHnContext, type HnContext, type StoredSnapshot } from './compose';
import { readHnConfig } from './config';
import { HN_TOPICS } from './watchlist';

// Hacker News context for Technology cards (docs/MVP.md, Hacker News). Server
// only, and called from one place: the daily cycle's generation step
// (../../insights/live), after the trends model has picked the cards, so the
// line reaches the per-role calls and is stored with the card (BR-6, AR-9).
// Reads the snapshot GitHub Actions stores every 6 hours
// (scripts/hn-snapshot.mjs) and never calls HN. Off until SOURCE_HN_ENABLED=true.

/**
 * The HN line for each Technology trend naming a watchlist topic, by
 * position. Empty when the source is off or anything fails. Never throws.
 */
export async function hnContextFor(trends: { tags: string[]; signal: string; brandCategories?: string[] }[]): Promise<Map<number, HnContext>> {
  const config = readHnConfig(process.env);
  if (!config.enabled) return new Map();
  const admin = createAdminClient();
  if (!admin) return new Map();
  return collectHnContext(trends, {
    enabled: config.enabled,
    topics: HN_TOPICS,
    minTopicHits: config.minTopicHits,
    now: Date.now(),
    log: console,
    read: async () => {
      const { data, error } = await admin.rpc('hn_latest');
      if (error) throw new Error(error.message);
      return (data ?? null) as StoredSnapshot | null;
    },
  }).catch(() => new Map());
}
