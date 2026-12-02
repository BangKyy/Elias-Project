// The TMDB client (docs/MVP.md, TMDB): the only code that knows TMDB's answer.
// Reads /trending/{movie|tv}/week, first page only, with the API Read Access
// Token in the Authorization header, never an api_key in the URL. Keeps the
// id, titles and release date of each place; synopsis, images, ratings, votes,
// popularity and crew never leave this file. Server only. Type imports only:
// scripts/tmdb.test.mjs runs this file directly.

import type { MediaType, TmdbConfig } from './config';

/** The token was refused: the source is unusable until someone replaces it */
export class TmdbAuthError extends Error {
  override name = 'TmdbAuthError';
}
/** TMDB asked Elias to slow down: the whole run stops, with no retry */
export class TmdbRateLimitError extends Error {
  override name = 'TmdbRateLimitError';
}

export type TrendingItem = {
  /** The place on TMDB's list, 1 first */
  rank: number;
  tmdbId: number;
  title: string;
  originalTitle: string | null;
  /** YYYY-MM-DD: release_date for films, first_air_date for series */
  releaseDate: string | null;
};

/** One stored place, as public.tmdb_store_snapshot takes it */
export type SnapshotInput = {
  media_type: MediaType;
  time_window: 'week';
  rank: number;
  tmdb_id: number;
  title: string;
  title_en: string | null;
  original_title: string | null;
  release_date: string | null;
};

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);
const isoDate = (value: unknown) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);

/**
 * The first `topN` places of a /trending answer ({ page, results: [...] }),
 * without titles flagged `adult` or `softcore`; null when the answer isn't
 * shaped like one. Films carry title, original_title and release_date; series
 * name, original_name and first_air_date (checked live with `npm run
 * tmdb:check` on 2 Dec 2026).
 */
export function normalizeTrending(body: unknown, mediaType: MediaType, topN: number): TrendingItem[] | null {
  const results = (body as { results?: unknown } | null)?.results;
  if (!Array.isArray(results)) return null;
  const film = mediaType === 'movie';
  return results.slice(0, topN).flatMap((raw, i) => {
    const item = raw as Record<string, unknown> | null;
    if (!item || item.adult === true || item.softcore === true) return [];
    const title = text(film ? item.title : item.name);
    if (!Number.isInteger(item.id) || !title) return [];
    return [
      {
        rank: i + 1,
        tmdbId: item.id as number,
        title,
        originalTitle: text(film ? item.original_title : item.original_name),
        releaseDate: isoDate(film ? item.release_date : item.first_air_date),
      },
    ];
  });
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export type TmdbClientOptions = {
  config: Pick<TmdbConfig, 'token' | 'maxRps' | 'topN'>;
  fetch: Fetch;
  base?: string;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  timeoutMs?: number;
};

const RETRIES = 2;

/** Requests spaced to TMDB_MAX_RPS; 5xx, timeouts and malformed answers retried twice; 401 and 429 never. */
export function createTmdbClient({ config, fetch, base = 'https://api.themoviedb.org/3', sleep, now = Date.now, timeoutMs = 8_000 }: TmdbClientOptions) {
  const wait = sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const spacing = 1000 / config.maxRps;
  let nextAt = 0;

  async function request(url: string): Promise<Response> {
    const delay = nextAt - now();
    if (delay > 0) await wait(delay);
    nextAt = Math.max(now(), nextAt) + spacing;
    return fetch(url, {
      headers: { Authorization: `Bearer ${config.token}`, accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
  }

  /** One weekly list in one language. Throws TmdbAuthError, TmdbRateLimitError, or an Error after the retries. */
  async function trending(mediaType: MediaType, language: string): Promise<TrendingItem[]> {
    const url = `${base}/trending/${mediaType}/week?language=${encodeURIComponent(language)}`;
    let reason = 'no answer';
    for (let attempt = 0; attempt <= RETRIES; attempt++) {
      if (attempt) await wait(1000 * attempt);
      let response: Response;
      try {
        response = await request(url);
      } catch (error) {
        reason = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network error';
        continue;
      }
      if (response.status === 401) throw new TmdbAuthError('TMDB refused the token (401)');
      if (response.status === 429) throw new TmdbRateLimitError('TMDB rate limit (429)');
      if (response.status >= 500) {
        reason = `HTTP ${response.status}`;
        continue;
      }
      if (!response.ok) throw new Error(`TMDB answered HTTP ${response.status}`);
      const items = normalizeTrending(await response.json().catch(() => null), mediaType, config.topN);
      if (items) return items;
      reason = 'malformed answer';
    }
    throw new Error(`TMDB ${mediaType} list failed: ${reason}`);
  }

  return { trending };
}

export type TmdbClient = ReturnType<typeof createTmdbClient>;

/**
 * Today's snapshot: both weekly lists in Indonesian and English, four
 * requests one after another, merged by TMDB id. The first failure stops it.
 */
export async function fetchSnapshot(client: TmdbClient): Promise<SnapshotInput[]> {
  const rows: SnapshotInput[] = [];
  for (const mediaType of ['movie', 'tv'] as const) {
    const indonesian = await client.trending(mediaType, 'id-ID');
    const english = new Map((await client.trending(mediaType, 'en-US')).map((item) => [item.tmdbId, item.title]));
    for (const item of indonesian) {
      rows.push({
        media_type: mediaType,
        time_window: 'week',
        rank: item.rank,
        tmdb_id: item.tmdbId,
        title: item.title,
        title_en: english.get(item.tmdbId) ?? null,
        original_title: item.originalTitle,
        release_date: item.releaseDate,
      });
    }
  }
  return rows;
}
