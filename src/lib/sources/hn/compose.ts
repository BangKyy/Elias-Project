// The Hacker News sentence on a Technology card, composed in code from the
// stored snapshot so the model never writes a number (docs/MVP.md, Hacker
// News). Every number carries its time: the front page at the snapshot's
// hour, the counts over seven days. "Naik" and "turun" only from the two
// counts. HN is English-speaking developers and founders, never Indonesian
// interest or a brand's audience. No titles or links reach the model. No
// runtime imports: scripts/hn.test.mjs runs this file directly.

import type { FrontStory, TopicCount } from './adapter';
import type { HnTopic } from './watchlist';

/** The latest stored snapshot, as public.hn_latest returns it */
export type StoredSnapshot = { snapshot_at: string; stories: FrontStory[]; counts: TopicCount[] };

/** The line, when the snapshot was taken, and the HN item page it cites */
export type HnContext = { line: string; fetchedAt: string; link: string };

type Trend = { tags: string[]; signal: string; brandCategories?: string[] };

// A snapshot is taken every 6 hours; one older than a day means the job stopped
const MAX_AGE_MS = 24 * 3_600_000;
const HN_HOME = 'https://news.ycombinator.com/';

const escape = (term: string) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Whether `text` holds `term` as whole words, ignoring case: "AI" in "New AI model", not in "said". */
export function hasTerm(text: string, term: string): boolean {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escape(term)}(?![\\p{L}\\p{N}])`, 'iu').test(text);
}

/** The front-page stories whose title names the topic, best rank first. */
export function matchingStories(topic: HnTopic, stories: FrontStory[]): FrontStory[] {
  return stories.filter((story) => topic.terms.some((term) => hasTerm(story.title, term))).sort((a, b) => a.rank - b.rank);
}

/**
 * The watchlist topic a Technology trend is about: the one named by its
 * earliest tag that names exactly one topic, else the one its claim names
 * when it names exactly one; null otherwise.
 */
export function matchTopic(trend: Trend, topics: HnTopic[]): HnTopic | null {
  const named = (text: string) => topics.filter((topic) => topic.names.some((name) => hasTerm(text, name)));
  for (const tag of trend.tags) {
    const found = named(tag);
    if (found.length === 1) return found[0];
  }
  const inClaim = named(trend.signal);
  return inClaim.length === 1 ? inClaim[0] : null;
}

const number = (value: number) => new Intl.NumberFormat('id-ID').format(value);
const when = (iso: string) => {
  const at = new Date(iso);
  const day = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', weekday: 'long', day: 'numeric', month: 'short' }).format(at);
  const time = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(at).replace(':', '.');
  return `${day}, ${time} WIB`;
};

/**
 * "3 dari 30 cerita teratas Hacker News pada Rabu, 2 Des, 14.00 WIB membahas
 * OpenAI dan ChatGPT, tertinggi di peringkat 4 dengan 512 poin dan 230
 * komentar. Dalam 7 hari terakhir ada 48 cerita tentang OpenAI dan ChatGPT
 * dengan minimal 20 poin, naik dari 31 pada 7 hari sebelumnya." Either part
 * alone when only it passes; null when neither does: no front-page match and
 * fewer than HN_MIN_TOPIC_HITS recent stories.
 */
export function composeHnLine(topic: HnTopic, snapshot: StoredSnapshot, minTopicHits: number): { line: string; link: string } | null {
  const front = matchingStories(topic, snapshot.stories);
  const count = snapshot.counts.find((row) => row.topic_id === topic.id);
  const sentences: string[] = [];
  if (front.length) {
    const best = front[0];
    sentences.push(
      `${number(front.length)} dari ${number(snapshot.stories.length)} cerita teratas Hacker News pada ${when(snapshot.snapshot_at)} membahas ${topic.label}, ${front.length > 1 ? 'tertinggi ' : ''}di peringkat ${number(best.rank)} dengan ${number(best.score)} poin dan ${number(best.comments)} komentar.`,
    );
  }
  if (count && count.recent >= minTopicHits) {
    const about = count.exhaustive ? '' : 'sekitar ';
    const change =
      count.recent > count.previous ? `naik dari ${about}${number(count.previous)}` : count.recent < count.previous ? `turun dari ${about}${number(count.previous)}` : 'sama dengan';
    sentences.push(
      `Dalam ${count.window_days} hari terakhir ada ${about}${number(count.recent)} cerita tentang ${topic.label} dengan minimal ${number(count.min_points)} poin, ${change} pada ${count.window_days} hari sebelumnya.`,
    );
  }
  if (!sentences.length) return null;
  return { line: sentences.join(' '), link: front.length ? `https://news.ycombinator.com/item?id=${front[0].story_id}` : HN_HOME };
}

export type CollectOptions = {
  enabled: boolean;
  topics: HnTopic[];
  minTopicHits: number;
  now: number;
  /** The latest stored snapshot (public.hn_latest); never HN itself */
  read: () => Promise<StoredSnapshot | null>;
  log: Pick<Console, 'warn'>;
};

/**
 * The HN line for each Technology trend naming a watchlist topic, by
 * position. Empty when the source is off, the snapshot is older than a day,
 * or anything fails. Never throws.
 */
export async function collectHnContext(trends: Trend[], options: CollectOptions): Promise<Map<number, HnContext>> {
  const lines = new Map<number, HnContext>();
  if (!options.enabled) return lines;
  const matched = trends.flatMap((trend, i) => {
    if (!trend.brandCategories?.includes('technology')) return [];
    const topic = matchTopic(trend, options.topics);
    return topic ? [{ i, topic }] : [];
  });
  if (!matched.length) return lines;
  let snapshot: StoredSnapshot | null;
  try {
    snapshot = await options.read();
  } catch (error) {
    options.log.warn('Hacker News: reading the snapshot failed', error instanceof Error ? error.message : 'unknown error');
    return lines;
  }
  if (!snapshot || options.now - Date.parse(snapshot.snapshot_at) > MAX_AGE_MS) return lines;
  for (const { i, topic } of matched) {
    const composed = composeHnLine(topic, snapshot, options.minTopicHits);
    if (composed) lines.set(i, { ...composed, fetchedAt: snapshot.snapshot_at });
  }
  return lines;
}

/**
 * Watchlist topics busy enough on HN to nominate as Technology candidates:
 * a front-page match or HN_MIN_TOPIC_HITS recent stories. Empty unless
 * HN_TRIGGER_ENABLED, and for any other category. Not wired into the cycle:
 * the trends call has no extension point for extra candidate sources.
 */
export function getHnCandidates(snapshot: StoredSnapshot | null, options: { triggerEnabled: boolean; topics: HnTopic[]; minTopicHits: number; category: string }): string[] {
  if (!options.triggerEnabled || options.category !== 'technology' || !snapshot) return [];
  return options.topics
    .filter((topic) => matchingStories(topic, snapshot.stories).length > 0 || (snapshot.counts.find((row) => row.topic_id === topic.id)?.recent ?? 0) >= options.minTopicHits)
    .map((topic) => topic.id);
}
