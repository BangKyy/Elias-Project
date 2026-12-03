import { createAdminClient } from '../../supabase/admin';
import { buildOlContext, collectOpenLibraryContext, type OlContext, type OpenLibraryLines, type StoredCounts } from './compose';
import { readOpenLibraryConfig } from './config';
import { OPENLIBRARY_TOPICS } from './topics';

// Open Library context for Arts cards (docs/MVP.md, Open Library). Server
// only, and called from one place: the daily cycle's generation step
// (../../insights/live), after the trends model has picked the cards, so the
// line reaches the per-role calls and is stored with the card (BR-6, AR-9).
// Reads the counts the jobs store (scripts/openlibrary-job.mjs) and never calls
// Open Library. Off until SOURCE_OPENLIBRARY_ENABLED=true; the activity part
// also needs SOURCE_OPENLIBRARY_TRENDING_ENABLED=true.
//
// One shared cycle serves every brand, so the brand's Local checkbox can't be
// known here: the cycle stores both leads, and the card shows the
// Indonesian-edition one to a reader whose brand has Local checked
// (openLibraryLineFor in ./compose). The role calls get the global lead.

async function readCounts(topicIds: string[]): Promise<StoredCounts> {
  const admin = createAdminClient();
  if (!admin) throw new Error('no admin client');
  const { data, error } = await admin.rpc('openlibrary_read', { p_topic_ids: topicIds });
  if (error) throw new Error(error.message);
  const counts = (data ?? {}) as Partial<StoredCounts>;
  return { availability: counts.availability ?? [], trend: counts.trend ?? [] };
}

/**
 * One topic's usable counts for one lead: "ind" when the brand's Local
 * checkbox is checked, otherwise "global". Takes the checkbox as a boolean
 * only, never a brand name or profile (DM-5). Null when the source is off,
 * nothing usable remains, or anything fails. Never calls Open Library.
 */
export async function getOpenLibraryContext(topicId: string, brandIsLocal: boolean): Promise<OlContext | null> {
  const config = readOpenLibraryConfig(process.env);
  if (!config.enabled) return null;
  const topic = OPENLIBRARY_TOPICS.find((t) => t.topicId === topicId);
  if (!topic) return null;
  try {
    const counts = await readCounts([topicId]);
    return buildOlContext({
      topic,
      availability: counts.availability,
      trend: config.trendingEnabled ? counts.trend : null,
      requestedLead: brandIsLocal ? 'ind' : 'global',
      thresholds: config,
      now: Date.now(),
    });
  } catch {
    return null;
  }
}

/**
 * Both leads' lines for each Arts trend naming a curated topic, by position.
 * Empty when the source is off or anything fails. Never throws.
 */
export async function openLibraryContextFor(trends: { tags: string[]; signal: string; brandCategories?: string[] }[]): Promise<Map<number, OpenLibraryLines>> {
  const config = readOpenLibraryConfig(process.env);
  if (!config.enabled) return new Map();
  return collectOpenLibraryContext(trends, { config, topics: OPENLIBRARY_TOPICS, now: Date.now(), log: console, read: readCounts }).catch(() => new Map());
}
