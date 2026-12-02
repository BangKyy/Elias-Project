// The OpenAlex sentence on an Education or Technology card, composed in code
// from the stored counts so the model never writes a number (docs/MVP.md,
// OpenAlex). Counts are works that mention a topic (OpenAlex searches full
// text, so not works about it), rounded and said with
// "sekitar"; every number carries its 12-month window; "naik" and "turun" only
// from the two windows. Publication volume lags attention and says nothing
// about quality, whether something works, or Indonesian audience interest; the
// Indonesia figure is works with an author at an Indonesian institution,
// nothing more. No runtime imports: scripts/openalex.test.mjs runs this file.

import type { TopicStats } from './adapter';
import type { OpenAlexTopic } from './topics';

/** A stored topic row, as public.openalex_read returns it */
export type StoredTopic = TopicStats & { refreshed_at: string };

export type OpenAlexContext = { line: string; fetchedAt: string };

type Trend = { tags: string[]; signal: string; brandCategories?: string[] };

const DAY = 86_400_000;
// Counts refresh weekly; a month without a refresh means the job stopped
const MAX_AGE_DAYS = 30;

const escape = (term: string) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasTerm = (text: string, term: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(term)}(?![\\p{L}\\p{N}])`, 'iu').test(text);

/**
 * The topic a trend is about, among those of its categories: the one named
 * by its earliest tag that names exactly one, else the one its claim names
 * when it names exactly one; null otherwise.
 */
export function matchTopic(trend: Trend, topics: OpenAlexTopic[]): OpenAlexTopic | null {
  const eligible = topics.filter((topic) => trend.brandCategories?.includes(topic.category));
  const named = (text: string) => eligible.filter((topic) => topic.names.some((name) => hasTerm(text, name)));
  for (const tag of trend.tags) {
    const found = named(tag);
    if (found.length === 1) return found[0];
  }
  const inClaim = named(trend.signal);
  return inClaim.length === 1 ? inClaim[0] : null;
}

/** "sekitar 12.400" from 12,387; small counts stay exact. */
export function approx(count: number): string {
  const step = count < 100 ? 1 : count < 1000 ? 10 : count < 10_000 ? 100 : 1000;
  const rounded = Math.round(count / step) * step;
  const text = new Intl.NumberFormat('id-ID').format(rounded);
  return step === 1 ? text : `sekitar ${text}`;
}

/** Whole-number percentage change from `before` to `now`. */
export const percentChange = (now: number, before: number) => Math.round(((now - before) / before) * 100);

const change = (now: number, before: number) => {
  const pct = percentChange(now, before);
  return pct > 0 ? `naik ${pct}% dari ${approx(before)}` : pct < 0 ? `turun ${Math.abs(pct)}% dari ${approx(before)}` : `sama dengan ${approx(before)}`;
};

const day = (iso: string) => new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${iso}T00:00:00Z`));
const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * "Sekitar 12.400 karya ilmiah di OpenAlex menyebut AI generatif
 * dalam 12 bulan terakhir (3 Des 2025–2 Des 2026), naik 38% dari sekitar 9.000
 * pada 12 bulan sebelumnya." plus, when both Indonesia counts reach the
 * threshold, "Sekitar 640 di antaranya punya penulis dari institusi di
 * Indonesia, naik 56% dari sekitar 410 pada 12 bulan sebelumnya." Null when
 * either global count is under OPENALEX_MIN_BASE.
 */
export function composeOpenAlexLine(topic: OpenAlexTopic, row: StoredTopic, minBase: number): string | null {
  if (row.n_w0 < minBase || row.n_w1 < minBase) return null;
  const window = `dalam 12 bulan terakhir (${day(row.window_start)}–${day(row.window_end)})`;
  const sentences = [
    `${capitalise(approx(row.n_w0))} karya ilmiah di OpenAlex menyebut ${topic.label} ${window}, ${change(row.n_w0, row.n_w1)} pada 12 bulan sebelumnya.`,
  ];
  if (row.n_id_w0 >= minBase && row.n_id_w1 >= minBase) {
    sentences.push(
      `${capitalise(approx(row.n_id_w0))} di antaranya punya penulis dari institusi di Indonesia, ${change(row.n_id_w0, row.n_id_w1)} pada 12 bulan sebelumnya.`,
    );
  }
  return sentences.join(' ');
}

export type CollectOptions = {
  enabled: boolean;
  topics: OpenAlexTopic[];
  minBase: number;
  now: number;
  /** Stored rows of these topics (public.openalex_read); never OpenAlex itself */
  read: (topicIds: string[]) => Promise<StoredTopic[]>;
  log: Pick<Console, 'warn'>;
};

/**
 * The OpenAlex line for each Education or Technology trend naming a curated
 * topic, by position. Empty when the source is off, a row is missing, stale
 * or under the threshold, or anything fails. Never throws.
 */
export async function collectOpenAlexContext(trends: Trend[], options: CollectOptions): Promise<Map<number, OpenAlexContext>> {
  const lines = new Map<number, OpenAlexContext>();
  if (!options.enabled) return lines;
  const matched = trends.flatMap((trend, i) => {
    const topic = matchTopic(trend, options.topics);
    return topic ? [{ i, topic }] : [];
  });
  if (!matched.length) return lines;
  let rows: StoredTopic[];
  try {
    rows = await options.read([...new Set(matched.map(({ topic }) => topic.id))]);
  } catch (error) {
    options.log.warn('OpenAlex: reading the counts failed', error instanceof Error ? error.message : 'unknown error');
    return lines;
  }
  for (const { i, topic } of matched) {
    const row = rows.find((r) => r.topic_id === topic.id);
    if (!row || options.now - Date.parse(row.refreshed_at) > MAX_AGE_DAYS * DAY) continue;
    const line = composeOpenAlexLine(topic, row, options.minBase);
    if (line) lines.set(i, { line, fetchedAt: row.refreshed_at });
  }
  return lines;
}
