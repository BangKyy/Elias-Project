// The Open Library sentence on an Arts card, composed in code from the stored
// counts so the model never writes a number (docs/MVP.md, Open Library).
// Two parts: availability (works matching a curated topic in Open Library's
// catalogue, and how many have an Indonesian edition) and activity (works on
// the topic rising among Open Library users against their own previous week,
// and works active today). Activity comes from Open Library users worldwide:
// the "ind" scope narrows the WORKS to those with an Indonesian edition, never
// the readers, so no sentence says anything about Indonesian readers or
// interest, the book market, sales or quality. "naik" belongs to the rising
// count alone. No runtime imports: scripts/openlibrary.test.mjs runs this file.

import type { AvailabilityRow, Scope, TrendRow } from './adapter';
import type { OpenLibraryConfig } from './config';
import type { OpenLibraryTopic } from './topics';

/**
 * Whether every rising work is also active, so the line may say "X dari Y".
 * The smoke test's subset check (3 Dec 2026) found it true for one topic
 * ("harry potter": 0 works rising but not active); one topic doesn't show it
 * holds for every topic and day, so the two numbers stay separate.
 */
export const OL_RISING_SUBSET_VERIFIED = false;

/** A stored availability row, as public.openlibrary_read returns it */
export type StoredAvailability = AvailabilityRow & { refreshed_at: string };

type Thresholds = Pick<OpenLibraryConfig, 'minTotal' | 'refreshIntervalDays' | 'trendMinActive' | 'trendMinRising' | 'trendMaxAgeHours'>;

export type ScopeActivity = { nRising: number | null; risingApprox: boolean; nActive: number; activeApprox: boolean };

/** What a card's line is built from, and all a model ever sees of Open Library (through the line) */
export type OlContext = {
  topicId: string;
  label: string;
  lead: Scope;
  availability: { nAll: number; nAllApprox: boolean; nInd: number | null; nIndApprox: boolean } | null;
  activity: { global: ScopeActivity | null; ind: ScopeActivity | null } | null;
  /** The newest date behind the numbers used */
  fetchedAt: string;
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function usableActivity(row: TrendRow | undefined, t: Thresholds, now: number): ScopeActivity | null {
  if (!row) return null;
  const at = Date.parse(row.captured_at);
  // An unreadable date, a date in the future or a stale snapshot is ignored
  if (Number.isNaN(at) || at > now || now - at > t.trendMaxAgeHours * HOUR) return null;
  if (row.n_active < t.trendMinActive) return null;
  const rising = row.n_rising >= t.trendMinRising;
  return { nRising: rising ? row.n_rising : null, risingApprox: rising && !row.n_rising_exact, nActive: row.n_active, activeApprox: !row.n_active_exact };
}

/**
 * The usable part of a topic's stored counts. Availability under
 * OPENLIBRARY_MIN_TOTAL is dropped (the Indonesian-edition count on its own
 * threshold, never above the global one); activity needs a fresh snapshot,
 * at least OPENLIBRARY_TREND_MIN_ACTIVE active works, and keeps the rising
 * count only from OPENLIBRARY_TREND_MIN_RISING. The lead is "ind" only when
 * asked for and the Indonesian-edition scope has usable activity (or, with
 * trending off, a usable count); otherwise "global". Null when nothing usable
 * remains.
 */
export function buildOlContext(input: {
  topic: Pick<OpenLibraryTopic, 'topicId' | 'labelId'>;
  availability: StoredAvailability[];
  trend: TrendRow[] | null;
  requestedLead: Scope;
  thresholds: Thresholds;
  now: number;
}): OlContext | null {
  const { topic, thresholds: t, now } = input;
  const dates: string[] = [];

  const fresh = (row: StoredAvailability | undefined) =>
    row && !Number.isNaN(Date.parse(row.refreshed_at)) && now - Date.parse(row.refreshed_at) <= 2 * t.refreshIntervalDays * DAY ? row : undefined;
  const global = fresh(input.availability.find((row) => row.topic_id === topic.topicId && row.scope === 'global'));
  const ind = fresh(input.availability.find((row) => row.topic_id === topic.topicId && row.scope === 'ind'));
  let availability: OlContext['availability'] = null;
  if (global && global.n_all >= t.minTotal) {
    const nInd = ind ? Math.min(ind.n_all, global.n_all) : 0;
    const keepInd = Boolean(ind) && nInd >= t.minTotal;
    availability = { nAll: global.n_all, nAllApprox: !global.n_all_exact, nInd: keepInd ? nInd : null, nIndApprox: keepInd && !ind!.n_all_exact };
    dates.push(global.refreshed_at);
  }

  let activity: OlContext['activity'] = null;
  if (input.trend) {
    const row = (scope: Scope) => input.trend!.find((r) => r.topic_id === topic.topicId && r.scope === scope);
    const g = usableActivity(row('global'), t, now);
    const i = usableActivity(row('ind'), t, now);
    if (g || i) {
      activity = { global: g, ind: i };
      dates.push((g ? row('global') : row('ind'))!.captured_at);
    }
  }

  if (!availability && !activity) return null;
  const indUsable = input.trend ? Boolean(activity?.ind) : availability?.nInd != null;
  const lead: Scope = input.requestedLead === 'ind' && indUsable ? 'ind' : 'global';
  // Under the global lead the Indonesian-edition activity isn't said
  if (lead === 'global' && activity && !activity.global) activity = null;
  if (!availability && !activity) return null;
  return { topicId: topic.topicId, label: topic.labelId, lead, availability, activity, fetchedAt: dates.sort().at(-1)! };
}

const format = (n: number, approx: boolean) => `${approx ? 'sekitar ' : ''}${new Intl.NumberFormat('id-ID').format(n)}`;
const capitalise = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

function activitySentence(a: ScopeActivity, label: string, lead: Scope): string {
  const users = lead === 'ind' ? 'pengguna Open Library (pengguna global)' : 'pengguna Open Library';
  const works = lead === 'ind' ? `karya tentang ${label} yang punya edisi berbahasa Indonesia` : `karya tentang ${label}`;
  const active = format(a.nActive, a.activeApprox);
  if (a.nRising === null) return `${capitalise(active)} ${works} aktif di antara ${users} hari ini.`;
  const rising = format(a.nRising, a.risingApprox);
  if (OL_RISING_SUBSET_VERIFIED) {
    return `${capitalise(rising)} dari ${active} ${works} yang aktif di antara ${users} hari ini naik aktivitasnya dibanding pekan sebelumnya.`;
  }
  // Two separate numbers: nothing here says the rising works are among the active ones
  return `${capitalise(rising)} ${works} naik aktivitasnya di antara ${users} dibanding pekan sebelumnya; ${active} ${works} aktif di antara pengguna Open Library hari ini.`;
}

function availabilitySentence(av: NonNullable<OlContext['availability']>, label: string, lead: Scope): string {
  const all = format(av.nAll, av.nAllApprox);
  if (av.nInd === null) return `${capitalise(all)} karya tentang ${label} tercatat di katalog Open Library.`;
  const ind = format(av.nInd, av.nIndApprox);
  return lead === 'ind'
    ? `${capitalise(ind)} karya tentang ${label} di katalog Open Library punya edisi berbahasa Indonesia, dari ${all} karya seluruhnya.`
    : `${capitalise(all)} karya tentang ${label} tercatat di katalog Open Library, ${ind} di antaranya punya edisi berbahasa Indonesia.`;
}

/**
 * The line, number first: activity (when usable), then availability. "7
 * karya tentang batik naik aktivitasnya di antara pengguna Open Library
 * dibanding pekan sebelumnya; 42 karya aktif di antara pengguna Open Library
 * hari ini. 990 karya tentang batik tercatat di katalog Open Library, 278 di
 * antaranya punya edisi berbahasa Indonesia."
 */
export function composeOpenLibraryLine(context: OlContext): string {
  const sentences: string[] = [];
  const activity = context.activity?.[context.lead] ?? null;
  if (activity) sentences.push(activitySentence(activity, context.label, context.lead));
  if (context.availability) sentences.push(availabilitySentence(context.availability, context.label, context.lead));
  return sentences.join(' ');
}

type Trend = { tags: string[]; signal: string; brandCategories?: string[] };

const escape = (term: string) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hasTerm = (text: string, term: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(term)}(?![\\p{L}\\p{N}])`, 'iu').test(text);

/**
 * The topic an Arts trend is about: the one named by its earliest tag that
 * names exactly one, else the one its claim names when it names exactly one;
 * null otherwise, and for any trend outside Arts.
 */
export function matchTopic(trend: Trend, topics: OpenLibraryTopic[]): OpenLibraryTopic | null {
  if (!trend.brandCategories?.includes('arts')) return null;
  const named = (text: string) => topics.filter((topic) => topic.names.some((name) => hasTerm(text, name)));
  for (const tag of trend.tags) {
    const found = named(tag);
    if (found.length === 1) return found[0];
  }
  const inClaim = named(trend.signal);
  return inClaim.length === 1 ? inClaim[0] : null;
}

export type OpenLibraryLine = { line: string; fetchedAt: string };
/** Both leads of one card: `global` for everyone, `ind` for a brand with Local checked */
export type OpenLibraryLines = { global: OpenLibraryLine | null; ind: OpenLibraryLine | null };

export type StoredCounts = { availability: StoredAvailability[]; trend: TrendRow[] };

export type CollectOptions = {
  config: Pick<OpenLibraryConfig, 'enabled' | 'trendingEnabled'> & Thresholds;
  topics: OpenLibraryTopic[];
  now: number;
  /** Stored counts of these topics (public.openlibrary_read); never Open Library itself */
  read: (topicIds: string[]) => Promise<StoredCounts>;
  log: Pick<Console, 'warn'>;
};

/**
 * Both leads' lines for each Arts trend naming a curated topic, by position.
 * The ind line only when the Indonesian-edition lead holds. Empty when the
 * source is off, nothing is usable, or anything fails. Never throws.
 */
export async function collectOpenLibraryContext(trends: Trend[], options: CollectOptions): Promise<Map<number, OpenLibraryLines>> {
  const lines = new Map<number, OpenLibraryLines>();
  if (!options.config.enabled) return lines;
  const matched = trends.flatMap((trend, i) => {
    const topic = matchTopic(trend, options.topics);
    return topic ? [{ i, topic }] : [];
  });
  if (!matched.length) return lines;
  let counts: StoredCounts;
  try {
    counts = await options.read([...new Set(matched.map(({ topic }) => topic.topicId))]);
  } catch (error) {
    options.log.warn('Open Library: reading the counts failed', error instanceof Error ? error.message : 'unknown error');
    return lines;
  }
  for (const { i, topic } of matched) {
    const build = (requestedLead: Scope) =>
      buildOlContext({
        topic,
        availability: counts.availability,
        trend: options.config.trendingEnabled ? counts.trend : null,
        requestedLead,
        thresholds: options.config,
        now: options.now,
      });
    const global = build('global');
    const ind = build('ind');
    const entry: OpenLibraryLines = {
      global: global ? { line: composeOpenLibraryLine(global), fetchedAt: global.fetchedAt } : null,
      ind: ind?.lead === 'ind' ? { line: composeOpenLibraryLine(ind), fetchedAt: ind.fetchedAt } : null,
    };
    if (entry.global || entry.ind) lines.set(i, entry);
  }
  return lines;
}

/**
 * The line a reader sees: the Indonesian-edition lead when their brand has
 * Local checked and the card has one, otherwise the global lead. Takes the
 * checkbox as a boolean only, never a brand or profile (DM-5).
 */
export function openLibraryLineFor(
  card: { openLibraryContext?: OpenLibraryLine; openLibraryIndContext?: OpenLibraryLine },
  brandIsLocal: boolean,
): OpenLibraryLine | null {
  return (brandIsLocal && card.openLibraryIndContext) || card.openLibraryContext || null;
}
