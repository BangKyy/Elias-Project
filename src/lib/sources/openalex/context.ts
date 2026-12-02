import { createAdminClient } from '../../supabase/admin';
import { collectOpenAlexContext, type OpenAlexContext, type StoredTopic } from './compose';
import { readOpenAlexConfig } from './config';
import { OPENALEX_TOPICS } from './topics';

// OpenAlex context for Education and Technology cards (docs/MVP.md,
// OpenAlex). Server only, and called from one place: the daily cycle's
// generation step (../../insights/live), after the trends model has picked
// the cards, so the line reaches the per-role calls and is stored with the
// card (BR-6, AR-9). Reads the counts the refresh job stores
// (scripts/openalex-refresh.mjs) and never calls OpenAlex, so the app needs
// no key. Off until SOURCE_OPENALEX_ENABLED=true.

/**
 * The OpenAlex line for each Education or Technology trend naming a curated
 * topic, by position. Empty when the source is off or anything fails. Never throws.
 */
export async function openAlexContextFor(trends: { tags: string[]; signal: string; brandCategories?: string[] }[]): Promise<Map<number, OpenAlexContext>> {
  const config = readOpenAlexConfig(process.env);
  if (!config.enabled) return new Map();
  const admin = createAdminClient();
  if (!admin) return new Map();
  return collectOpenAlexContext(trends, {
    enabled: config.enabled,
    topics: OPENALEX_TOPICS,
    minBase: config.minBase,
    now: Date.now(),
    log: console,
    read: async (topicIds) => {
      const { data, error } = await admin.rpc('openalex_read', { p_topic_ids: topicIds });
      if (error) throw new Error(error.message);
      return (data ?? []) as StoredTopic[];
    },
  }).catch(() => new Map());
}
