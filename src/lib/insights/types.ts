import type { BrandCategory } from '../brandCategories';
import type { CreativeRole } from '../creativeRoles';

/**
 * Sources Elias can actually query (PRD Ch. 9). TikTok and Instagram are
 * deliberately absent: no card may imply coverage of them (BR-5, DS-3).
 */
export type SourceId = 'google_trends' | 'youtube' | 'gdelt' | 'news' | 'wikipedia' | 'github' | 'reddit' | 'x';

export const sources: Record<SourceId, { label: string; tier: 1 | 2 }> = {
  google_trends: { label: 'Google Trends', tier: 1 },
  youtube: { label: 'YouTube', tier: 1 },
  gdelt: { label: 'GDELT', tier: 1 },
  // Indonesian outlets and industry media read from their RSS feeds (src/lib/newsFeeds.ts)
  news: { label: 'Media Indonesia', tier: 1 },
  // The most-read Indonesian Wikipedia articles (src/lib/wikimedia.ts)
  wikipedia: { label: 'Wikipedia', tier: 1 },
  // The week's most-starred new repositories (src/lib/github.ts), for tech-adjacent brands
  github: { label: 'GitHub', tier: 1 },
  reddit: { label: 'Reddit', tier: 2 },
  x: { label: 'X', tier: 2 },
};

/** Elias's call on the signal. "skip" is a first-class answer, not a missing one. */
export type Verdict = 'act' | 'watch' | 'skip';

/** A source item a card is based on: a trending video or a news article. */
export type Evidence = {
  title: string;
  url: string;
  /** Channel or domain, plus the view count for videos */
  detail: string;
  /** Where the item came from; absent on cards stored before 19 Nov 2026 */
  source?: SourceId;
};

/** The source of an item stored without one, told by its link. */
function sourceOfUrl(url: string): SourceId {
  const host = URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '') : '';
  if (host === 'youtube.com' || host === 'youtu.be') return 'youtube';
  if (host === 'trends.google.com') return 'google_trends';
  if (host.endsWith('wikipedia.org')) return 'wikipedia';
  if (host === 'github.com') return 'github';
  if (host === 'reddit.com') return 'reddit';
  return 'news';
}

/**
 * Every source a card rests on, its main one first. The main source is only
 * the majority of the evidence, so a YouTube card may also cite searches,
 * Wikipedia or news.
 */
export function cardSources(insight: Insight): SourceId[] {
  const cited = (insight.evidence ?? []).map((item) => item.source ?? sourceOfUrl(item.url));
  return [...new Set([insight.source, ...cited])];
}

/**
 * Minimum card anatomy from BR-2: signal, source, role-flavoured
 * recommendation. The full field list is Open Question 2.7.
 */
export type Insight = {
  id: string;
  source: SourceId;
  category: string;
  /**
   * Brand categories with a real angle in this trend, possibly none. Absent
   * on cards stored before the cycle tagged them: fall back to `category`
   */
  brandCategories?: BrandCategory[];
  /** Target markets (profiles.target_market ids) the trend reaches; absent on untagged cards */
  audiences?: string[];
  tags: string[];
  /** When the source observed the movement (ISO date) */
  observedOn: string;
  /** The claim. Only states what the evidence shows: no growth figures without a measured baseline */
  signal: string;
  /** Where the trend sits in its life cycle, when that decides the call */
  lifecycle?: string;
  verdict: Verdict;
  /** Same for every brand and every guest (V4) */
  whyItMatters: string;
  recommendations: Record<CreativeRole, string>;
  /** What the card is based on, shown as links so the reader can check it */
  evidence?: Evidence[];
  /**
   * One Open Food Facts sentence on some Food & Beverage cards, written with
   * the card (../sources/off/context). Signed-in users only (BR-4)
   */
  offContext?: { line: string; sample: number; refreshedAt: string };
  /**
   * One PubMed sentence on some Health & Wellness cards: how much literature
   * exists, never whether anything works (../sources/evidence/context).
   * Signed-in users only (BR-4)
   */
  pubmedContext?: { line: string; fetchedAt: string };
  /**
   * One football-data.org sentence on some Sports cards: the schedule and
   * the table, never a prediction (../sources/footballdata/context).
   * Signed-in users only (BR-4)
   */
  footballContext?: { line: string; fetchedAt: string };
  /**
   * One TMDB sentence on some Entertainment cards: the title's place on TMDB's
   * worldwide weekly trending list, never an Indonesian audience
   * (../sources/tmdb/context). Signed-in users only (BR-4)
   */
  tmdbContext?: { line: string; fetchedAt: string };
  /**
   * One Steam sentence on some game cards: concurrent players of a curated
   * game, from Elias's own evening counts (../sources/steam/context).
   * Signed-in users only (BR-4)
   */
  steamContext?: { line: string; fetchedAt: string };
  /**
   * One Hacker News sentence on some Technology cards: front-page rank and
   * story counts for a curated topic, and the HN item page it cites
   * (../sources/hn/context). Never Indonesian interest. Signed-in users only (BR-4)
   */
  hnContext?: { line: string; fetchedAt: string; link: string };
  /**
   * One OpenAlex sentence on some Education and Technology cards: works
   * matching a curated topic over 12 months against the 12 before
   * (../sources/openalex/context). Never quality, proof or Indonesian
   * audience interest. Signed-in users only (BR-4)
   */
  openAlexContext?: { line: string; fetchedAt: string };
  /**
   * One Open Library sentence on some Arts cards: works on a curated topic in
   * Open Library's catalogue and, with trending on, how many rise and are
   * active among Open Library users worldwide (../sources/openlibrary/context).
   * Never Indonesian readers, interest, the book market or quality.
   * Signed-in users only (BR-4)
   */
  openLibraryContext?: { line: string; fetchedAt: string };
  /**
   * The same led by the works with an Indonesian edition, shown instead to a
   * reader whose brand has Local checked (openLibraryLineFor). Never sent to a model
   */
  openLibraryIndContext?: { line: string; fetchedAt: string };
  /**
   * One CoinMarketCap sentence on some Finance cards: a crypto asset's USD
   * price change over 24 hours and 7 days against the top-100 median, from
   * Elias's own daily snapshot (../sources/cmc/context). Never a price,
   * prediction, cause or recommendation. Sent to a model only with
   * CMC_LLM_PROCESSING_ALLOWED. Signed-in users only (BR-4)
   */
  cmcContext?: { line: string; fetchedAt: string };
  /**
   * Elias's own weight from a matching Pinterest Trends keyword
   * (../sources/pinterest/context), and one sentence only while
   * PINTEREST_KEYWORDS_IN_CARDS is true. Never a Pinterest keyword otherwise.
   * Signed-in users only (BR-4)
   */
  pinterestSignal?: { score: number; line?: string };
};

/** One bounded batch of cards; the feed only changes when a new cycle runs (BR-1). */
export type Cycle = {
  /** Cycle date in WIB (ISO date) */
  date: string;
  /** Run time in WIB, "HH:MM" */
  time: string;
  /** Empty on a quiet day (V6) */
  insights: Insight[];
  /** "unavailable" when the sources or the model failed: not the same as a quiet day */
  status: 'ok' | 'unavailable';
};
