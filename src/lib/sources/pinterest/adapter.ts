// The Pinterest Trends adapter (DS-1): the only code that knows the shape of a
// Pinterest answer. It returns Elias's own types, and nothing outside this
// file may read a Pinterest response. Server only; no relative imports besides
// types, so scripts/pinterest.test.mjs loads it directly.
//
// GET https://api.pinterest.com/v5/trends/keywords/{region}/top/{trend_type}
// with `interests` and `limit` only: never a brand name or any brand-profile
// attribute (DM-5). Checked against the OpenAPI description v5.32.0: the
// answer is { trends: [{ keyword, pct_growth_wow, pct_growth_mom,
// pct_growth_yoy, time_series: { "<week end date>": 0-100, ... }, ... }] },
// today's data only. Of each keyword Elias keeps its text, the three growth
// figures and the latest weekly volume; the time series, demographics and
// predictions are dropped on arrival, and no answer is stored (Pinterest's
// Developer Guidelines).
//
// Pinterest never makes a card. collectPinterestSignals weighs cards the cycle
// already picked from Tier 1 sources; a card no Pinterest keyword matches
// gets nothing.

import type { Interest, PinterestConfig, TrendType } from './config';

export const TRENDS_BASE_URL = 'https://api.pinterest.com/v5';
const TIMEOUT_MS = 10_000;
// A Retry-After longer than this gives up rather than hold the cycle
const MAX_RETRY_AFTER_MS = 30_000;
const MAX_RETRIES = 2;
/** Keywords asked for per call: the endpoint's maximum */
export const KEYWORD_LIMIT = 50;

/** One trending keyword in Elias's own shape: its text and the few numbers Elias uses. */
export type PinterestTrend = {
  topic: string;
  /** Percent change in search volume: week, month and year over the period before */
  growth: { wow: number | null; mom: number | null; yoy: number | null };
  /** The latest weekly search volume, 0-100 against the keyword's own peak */
  relativeVolumeLatest: number | null;
};

export type FailureKind = 'auth' | 'rate' | 'server' | 'client' | 'network' | 'cap' | 'shape';

/** A failed Trends call. Its message holds the status and Pinterest's numeric code only. */
export class PinterestHttpError extends Error {
  readonly kind: FailureKind;
  readonly status: number;
  constructor(kind: FailureKind, status: number, message: string) {
    super(message);
    this.name = 'PinterestHttpError';
    this.kind = kind;
    this.status = status;
  }
}

const integer = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null);

/** The latest observation of a weekly series keyed by ISO date. */
function latestVolume(series: unknown): number | null {
  if (typeof series !== 'object' || series === null || Array.isArray(series)) return null;
  const dated = Object.entries(series as Record<string, unknown>).filter(([date, value]) => /^\d{4}-\d{2}-\d{2}$/.test(date) && integer(value) !== null);
  if (!dated.length) return null;
  dated.sort(([a], [b]) => a.localeCompare(b));
  return integer(dated[dated.length - 1][1]);
}

/** A Trends answer in Elias's shape, or null when it isn't one. Drops everything else. */
export function normalizeTrends(body: unknown): PinterestTrend[] | null {
  const trends = (body as { trends?: unknown } | null)?.trends;
  if (!Array.isArray(trends)) return null;
  return trends.flatMap((item) => {
    const data = (typeof item === 'object' && item !== null ? item : {}) as Record<string, unknown>;
    const topic = typeof data.keyword === 'string' ? data.keyword.trim().slice(0, 100) : '';
    if (!topic) return [];
    return [
      {
        topic,
        growth: { wow: integer(data.pct_growth_wow), mom: integer(data.pct_growth_mom), yoy: integer(data.pct_growth_yoy) },
        relativeVolumeLatest: latestVolume(data.time_series),
      },
    ];
  });
}

/** Requests left today: one counter per WIB day and server instance, shared by every cycle in it. */
export type RequestCounter = { take(): boolean; used(): number };

export function createRequestCounter(cap: number): RequestCounter {
  let used = 0;
  return { take: () => (used < cap ? (used++, true) : false), used: () => used };
}

/** Seconds, or an HTTP date, in milliseconds from now. */
function retryAfterMs(header: string | null, now: number): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(header);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

type ClientDeps = {
  fetch: typeof fetch;
  accessToken: string;
  rps: number;
  counter: RequestCounter;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  baseUrl?: string;
};

export type TrendsQuery = { region: string; trendType: TrendType; interest?: Interest; limit: number };

const REGION_FORMAT = /^[A-Z]{2}(\+[A-Z]{2})*$/;

/**
 * Trends calls spaced to `rps`, each one counted against the day's cap.
 * Timeouts, 5xx and 429 are retried with backoff (429 waits its
 * Retry-After); 401 and 403 are never retried: they are auth failures.
 */
export function createTrendsClient(deps: ClientDeps) {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = deps.now ?? Date.now;
  const gap = Math.ceil(1000 / Math.max(deps.rps, 0.01));
  let nextSlot = 0;
  let calls = 0;

  const send = async (url: string): Promise<Response> => {
    if (!deps.counter.take()) throw new PinterestHttpError('cap', 0, 'PINTEREST_DAILY_REQUEST_CAP reached for today');
    const slot = Math.max(now(), nextSlot);
    nextSlot = slot + gap;
    if (slot > now()) await sleep(slot - now());
    calls++;
    try {
      return await deps.fetch(url, {
        headers: { Authorization: `Bearer ${deps.accessToken}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      throw new PinterestHttpError('network', 0, `Trends call did not answer (${error instanceof Error ? error.name : 'error'})`);
    }
  };

  return {
    /** Calls sent so far, retries included */
    calls: () => calls,
    async trends(query: TrendsQuery): Promise<PinterestTrend[]> {
      if (!REGION_FORMAT.test(query.region)) throw new PinterestHttpError('client', 0, 'region is not in the API format');
      const params = new URLSearchParams({ limit: String(query.limit) });
      if (query.interest) params.set('interests', query.interest);
      const url = `${deps.baseUrl ?? TRENDS_BASE_URL}/trends/keywords/${query.region}/top/${query.trendType}?${params}`;

      for (let attempt = 0; ; attempt++) {
        let response: Response;
        try {
          response = await send(url);
        } catch (error) {
          if (error instanceof PinterestHttpError && error.kind === 'network' && attempt < MAX_RETRIES) {
            await sleep(1000 * 2 ** attempt);
            continue;
          }
          throw error;
        }
        if (response.ok) {
          const trends = normalizeTrends(await response.json().catch(() => null));
          if (!trends) throw new PinterestHttpError('shape', response.status, 'Trends answer was not in the expected shape');
          return trends;
        }
        const code = await response
          .json()
          .then((body: unknown) => integer((body as { code?: unknown } | null)?.code))
          .catch(() => null);
        const message = `Trends answered ${response.status}${code !== null ? ` (code ${code})` : ''}`;
        if (response.status === 401 || response.status === 403) throw new PinterestHttpError('auth', response.status, message);
        if (response.status === 429) {
          const wait = retryAfterMs(response.headers.get('retry-after'), now()) ?? 1000 * 2 ** attempt;
          if (attempt >= MAX_RETRIES || wait > MAX_RETRY_AFTER_MS) throw new PinterestHttpError('rate', 429, message);
          await sleep(wait);
          continue;
        }
        if (response.status >= 500) {
          if (attempt >= MAX_RETRIES) throw new PinterestHttpError('server', response.status, message);
          await sleep(1000 * 2 ** attempt);
          continue;
        }
        throw new PinterestHttpError('client', response.status, message);
      }
    },
  };
}

export type TrendsClient = ReturnType<typeof createTrendsClient>;

// --- Weighing the day's cards -----------------------------------------------

/** What collectPinterestSignals needs of a card: its tags and brand categories, nothing about a brand. */
export type CardTrend = { tags: string[]; brandCategories?: string[] };

/** The best-matching keyword for one card, in memory only. */
export type PinterestSignal = { score: number; topic: string; growth: PinterestTrend['growth'] };

// Tags too generic to tie a card to a keyword: trend words, and the broad
// category and format words of both languages. With English keywords (region
// United States), a baju lebaran card's `fashion` tag met "mens winter
// fashion" on 2 Dec 2026. Seasons and occasions (christmas, lebaran) stay:
// they tie a card to a keyword
const GENERIC_TAGS = new Set([
  'tren', 'trend', 'trends', 'trending', 'viral', 'indonesia', 'video', 'konten', 'content', 'ide', 'ideas', 'idea', 'cara', 'tips',
  'terbaru', 'baru', 'hari ini', 'aesthetic', 'inspo', 'inspiration', 'inspirasi',
  'fashion', 'style', 'gaya', 'pakaian', 'outfit', 'outfits', 'baju', 'beauty', 'kecantikan', 'makeup', 'food', 'makanan', 'kuliner',
  'resep', 'recipe', 'recipes', 'masakan', 'minuman', 'drink', 'drinks', 'travel', 'wisata', 'liburan', 'home', 'rumah', 'decor',
  'dekorasi', 'interior', 'health', 'kesehatan', 'fitness', 'sport', 'sports', 'olahraga', 'teknologi', 'technology', 'tech',
  'gadget', 'aksesori', 'accessories', 'otomotif', 'mobil', 'motor', 'musik', 'music', 'film', 'movie', 'movies', 'game', 'games',
  'gaming', 'anak', 'kids', 'parenting', 'keluarga', 'family', 'gift', 'gifts', 'hadiah', 'wallpaper', 'art', 'seni', 'design',
  'desain', 'edukasi', 'education', 'bisnis', 'business', 'keuangan', 'finance',
]);

const words = (text: string) => text.toLowerCase().normalize('NFKC').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const phraseIn = (phrase: string, text: string) => ` ${text} `.includes(` ${phrase} `);

/** Whether one of the card's tags and the keyword contain each other as whole words. Tags only, never the claim's text. */
export function matchesTags(tags: string[], topic: string): boolean {
  const keyword = words(topic);
  if (!keyword) return false;
  return tags.some((tag) => {
    const phrase = words(tag);
    if (phrase.length < 4 || GENERIC_TAGS.has(phrase)) return false;
    return phraseIn(phrase, keyword) || phraseIn(keyword, phrase);
  });
}

/** Elias's weight for a keyword, 0.01 to 1, or null below the minimum signal. */
export function scoreTrend(trend: PinterestTrend, config: Pick<PinterestConfig, 'minGrowthMomPct' | 'minRelativeVolume' | 'fullScoreGrowthPct'>): number | null {
  const mom = trend.growth.mom;
  if (mom === null || mom < config.minGrowthMomPct) return null;
  if (trend.relativeVolumeLatest !== null && trend.relativeVolumeLatest < config.minRelativeVolume) return null;
  return Math.max(0.01, Math.min(1, Math.round((mom / config.fullScoreGrowthPct) * 100) / 100));
}

type InterestMap = Partial<Record<string, readonly Interest[]>>;

const interestsOf = (card: CardTrend, map: InterestMap): Interest[] => [...new Set((card.brandCategories ?? []).flatMap((category) => map[category] ?? []))];

/** The most calls one cycle can make: one per (region, trend type, mapped interest). */
export function expectedCallsPerCycle(map: InterestMap, trendTypes: readonly TrendType[]): number {
  return new Set(Object.values(map).flatMap((interests) => interests ?? [])).size * trendTypes.length;
}

type Log = { info: (...args: unknown[]) => void; warn: (...args: unknown[]) => void; error: (...args: unknown[]) => void };

export type CollectDeps = {
  config: PinterestConfig;
  interestMap: InterestMap;
  /** ensureValidAccessToken with the cycle's margin */
  getAccessToken: () => Promise<string>;
  fetch: typeof fetch;
  counter: RequestCounter;
  /** Marks the source unavailable and raises the operator alert */
  onAuthFailure: (reason: string) => Promise<void>;
  /** Running on a deployment, where PINTEREST_INTEGRATION_LIVE must be true before anything is read */
  deployed: boolean;
  /** PINTEREST_INTEGRATION_LIVE */
  live: boolean;
  log: Log;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

/**
 * The best Pinterest keyword for each card, by position, from one call per
 * interest the day's cards need. Empty, with no call made, when the source
 * is off, misconfigured, not live on a deployment, or no card maps to an
 * interest; empty or partial on any failure. Never throws.
 */
export async function collectPinterestSignals(cards: CardTrend[], deps: CollectDeps): Promise<Map<number, PinterestSignal>> {
  const signals = new Map<number, PinterestSignal>();
  const { config, log } = deps;
  if (!config.enabled) return signals;
  if (deps.deployed && !deps.live) {
    log.warn('Pinterest: not read, PINTEREST_INTEGRATION_LIVE is false and the privacy policy says Elias reads no Pinterest data');
    return signals;
  }
  if (config.problems.length) {
    log.warn('Pinterest: not used,', config.problems.join('; '));
    return signals;
  }
  const expected = expectedCallsPerCycle(deps.interestMap, config.trendTypes);
  if (expected > config.dailyRequestCap) {
    log.warn(`Pinterest: not used, a cycle can make ${expected} calls and PINTEREST_DAILY_REQUEST_CAP is ${config.dailyRequestCap}`);
    return signals;
  }
  const wanted = [...new Set(cards.flatMap((card) => interestsOf(card, deps.interestMap)))];
  if (!wanted.length) return signals;

  let accessToken: string;
  try {
    accessToken = await deps.getAccessToken();
  } catch (error) {
    log.warn('Pinterest: not used,', error instanceof Error && /^Pinterest(Auth|Http)Error$/.test(error.name) ? error.message : 'no access token');
    return signals;
  }

  const client = createTrendsClient({ fetch: deps.fetch, accessToken, rps: config.rps, counter: deps.counter, sleep: deps.sleep, now: deps.now });
  const byInterest = new Map<Interest, PinterestTrend[]>();
  try {
    for (const trendType of config.trendTypes) {
      for (const interest of wanted) {
        const trends = await client.trends({ region: config.region, trendType, interest, limit: KEYWORD_LIMIT });
        byInterest.set(interest, [...(byInterest.get(interest) ?? []), ...trends]);
      }
    }
  } catch (error) {
    const failure = error instanceof PinterestHttpError ? error : new PinterestHttpError('client', 0, 'Trends call failed');
    if (failure.kind === 'auth') {
      await deps.onAuthFailure(failure.message).catch(() => {});
      return signals;
    }
    // What answered before the failure still weighs; the cycle goes on either way
    log.error(`Pinterest: ${failure.kind} failure, ${failure.message}; using ${byInterest.size} of ${wanted.length} interests`);
  }

  cards.forEach((card, i) => {
    let best: PinterestSignal | null = null;
    for (const interest of interestsOf(card, deps.interestMap)) {
      for (const trend of byInterest.get(interest) ?? []) {
        if (!matchesTags(card.tags, trend.topic)) continue;
        const score = scoreTrend(trend, config);
        if (score !== null && (!best || score > best.score)) best = { score, topic: trend.topic, growth: trend.growth };
      }
    }
    if (best) signals.set(i, best);
  });
  log.info(`Pinterest: ${client.calls()} calls, ${signals.size} of ${cards.length} cards weighted`);
  return signals;
}

// --- What a card keeps ------------------------------------------------------------

/**
 * Elias's own sentence on a card, number first, in Indonesian: "Pencarian
 * kebaya modern di Pinterest Malaysia naik 120% dibanding bulan
 * sebelumnya." The keyword is plain text, never quoted, and the region is
 * always named (config regionName). Null when the keyword has nothing left
 * after dropping symbols.
 */
export function composePinterestLine(signal: PinterestSignal, regionName: string): string | null {
  const topic = signal.topic.replace(/[^\p{L}\p{N}\s&'-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  const mom = signal.growth.mom;
  if (!topic || mom === null) return null;
  const growth = mom > 10_000 ? 'lebih dari 10.000%' : `${mom.toLocaleString('id-ID')}%`;
  return `Pencarian ${topic} di Pinterest ${regionName} naik ${growth} dibanding bulan sebelumnya.`;
}

/**
 * What a card stores of its signal: Elias's score, plus the sentence only
 * when PINTEREST_KEYWORDS_IN_CARDS is true. Without it, the keyword and its
 * figures stay in memory and are gone when the cycle ends.
 */
export function storedSignal(signal: PinterestSignal, config: Pick<PinterestConfig, 'keywordsInCards' | 'regionName'>): { score: number; line?: string } {
  if (!config.keywordsInCards) return { score: signal.score };
  const line = composePinterestLine(signal, config.regionName);
  return line ? { score: signal.score, line } : { score: signal.score };
}
