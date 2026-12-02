// The Hacker News client (docs/MVP.md, Hacker News): the only code that knows
// HN's answers. Firebase /topstories.json and /item/{id}.json for the front
// page, Algolia search_by_date (tags=story) for how many stories a curated
// topic had. No other endpoint. Keeps id, rank, title, score and comment
// count of a story; never its author, text, kids, comments or external URL.
// No retries: a 429 stops the whole run; a 5xx, timeout or malformed answer
// fails that call and the caller decides. Used by the snapshot job alone
// (scripts/hn-snapshot.mjs). Type imports only: scripts/hn.test.mjs runs it.

import type { HnConfig } from './config';
import type { HnTopic } from './watchlist';

/** HN asked Elias to slow down: the whole run stops */
export class SourceRateLimited extends Error {
  override name = 'SourceRateLimited';
}

/** A front-page story as stored in source_hn.story_snapshot */
export type FrontStory = { rank: number; story_id: number; title: string; score: number; comments: number };

/** One topic's story counts, as stored in source_hn.topic_count */
export type TopicCount = { topic_id: string; window_days: number; min_points: number; recent: number; previous: number; exhaustive: boolean };

type Fetch = (url: string, init: RequestInit) => Promise<Response>;
type Options = { config: HnConfig; fetch: Fetch };

const DAY_S = 86_400;

async function getJson(url: string, { config, fetch }: Options): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(url, { headers: { 'User-Agent': config.userAgent, accept: 'application/json' }, signal: AbortSignal.timeout(config.timeoutMs) });
  } catch (error) {
    throw new Error(error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network error');
  }
  if (response.status === 429) throw new SourceRateLimited('Hacker News rate limit (429)');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  try {
    return await response.json();
  } catch {
    throw new Error('malformed answer');
  }
}

/** A story worth keeping from /item/{id}.json; null for jobs, polls, deleted, dead, missing or title-less items. */
export function normalizeItem(body: unknown, rank: number): FrontStory | null {
  const item = body as Record<string, unknown> | null;
  if (!item || item.type !== 'story' || item.deleted === true || item.dead === true) return null;
  if (!Number.isInteger(item.id) || typeof item.title !== 'string' || !item.title.trim()) return null;
  return {
    rank,
    story_id: item.id as number,
    title: item.title.trim(),
    score: Number.isInteger(item.score) ? (item.score as number) : 0,
    comments: Number.isInteger(item.descendants) ? (item.descendants as number) : 0,
  };
}

/**
 * The front page: the first HN_TOP_LIMIT ids of /topstories.json, their items
 * fetched HN_CONCURRENCY at a time. A failed item is left out; a failed list
 * or a 429 throws.
 */
export async function fetchTopStories(options: Options): Promise<FrontStory[]> {
  const ids = await getJson(`${options.config.firebaseBase}/topstories.json`, options);
  if (!Array.isArray(ids)) throw new Error('malformed answer');
  const top = ids.slice(0, options.config.topLimit).filter((id): id is number => Number.isInteger(id));
  const stories: FrontStory[] = [];
  for (let start = 0; start < top.length; start += options.config.concurrency) {
    const batch = top.slice(start, start + options.config.concurrency);
    const items = await Promise.allSettled(batch.map((id) => getJson(`${options.config.firebaseBase}/item/${id}.json`, options)));
    items.forEach((result, i) => {
      if (result.status === 'rejected' && result.reason instanceof SourceRateLimited) throw result.reason;
      const story = result.status === 'fulfilled' ? normalizeItem(result.value, start + i + 1) : null;
      if (story) stories.push(story);
    });
  }
  return stories;
}

/** nbHits of one search_by_date answer, and whether Algolia counted exhaustively. */
function parseCount(body: unknown): { hits: number; exhaustive: boolean } {
  const answer = body as { nbHits?: unknown; exhaustiveNbHits?: unknown } | null;
  if (!answer || !Number.isInteger(answer.nbHits)) throw new Error('malformed answer');
  return { hits: answer.nbHits as number, exhaustive: answer.exhaustiveNbHits !== false };
}

/**
 * How many stories with at least HN_MIN_POINTS the topic's query found in the
 * last `windowDays` and the same span before: two search_by_date calls.
 */
export async function fetchTopicCount(topic: HnTopic, options: Options & { now: number; windowDays?: number }): Promise<TopicCount> {
  const windowDays = options.windowDays ?? 7;
  const to = Math.floor(options.now / 1000);
  const from = to - windowDays * DAY_S;
  const count = (start: number, end: number) => {
    const params = new URLSearchParams({
      query: topic.query,
      tags: 'story',
      numericFilters: `created_at_i>${start},created_at_i<=${end},points>=${options.config.minPoints}`,
      hitsPerPage: '1',
    });
    return getJson(`${options.config.algoliaBase}/search_by_date?${params}`, options).then(parseCount);
  };
  const recent = await count(from, to);
  const previous = await count(from - windowDays * DAY_S, from);
  return {
    topic_id: topic.id,
    window_days: windowDays,
    min_points: options.config.minPoints,
    recent: recent.hits,
    previous: previous.hits,
    exhaustive: recent.exhaustive && previous.exhaustive,
  };
}

export type HnSnapshot = { stories: FrontStory[]; counts: TopicCount[]; failedTopics: string[]; stopped: 'rate_limited' | null };

/** One snapshot: the front page, then each watchlist topic's counts. One topic failing never stops the rest; a 429 stops everything. */
export async function takeSnapshot(topics: HnTopic[], options: Options & { now: number }): Promise<HnSnapshot> {
  const snapshot: HnSnapshot = { stories: [], counts: [], failedTopics: [], stopped: null };
  try {
    snapshot.stories = await fetchTopStories(options);
    for (const topic of topics) {
      try {
        snapshot.counts.push(await fetchTopicCount(topic, options));
      } catch (error) {
        if (error instanceof SourceRateLimited) throw error;
        snapshot.failedTopics.push(topic.id);
      }
    }
  } catch (error) {
    if (!(error instanceof SourceRateLimited)) throw error;
    snapshot.stopped = 'rate_limited';
  }
  return snapshot;
}
