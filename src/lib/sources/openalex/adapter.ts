// The OpenAlex client (docs/MVP.md, OpenAlex): the only code that knows
// OpenAlex's answers. GET /works with search, filter, per_page=1 and select=id,
// reading meta.count only, and GET /rate-limit for the day's budget. No other
// endpoint or parameter shape. The key travels in the Authorization header,
// never in a URL; no URL, header or body is ever logged or put in an error.
// Used by the refresh job alone (scripts/openalex-refresh.mjs). Type imports
// only: scripts/openalex.test.mjs runs this file directly.
//
// Checked live on 2 Dec 2026 (`npm run openalex:check`): the Bearer header,
// the /rate-limit fields, meta.count, the authorships.countries:ID filter, and
// a search call's cost ($0.001). TODO(verify): the 403 and 429 body shapes and
// Retry-After on a 429, and whether quoted phrases in `search` match as phrases.

import type { OpenAlexConfig } from './config';
import type { OpenAlexTopic } from './topics';

/** The key was refused or isn't activated: no retry, the job fails and someone looks */
export class OpenAlexKeyError extends Error {
  override name = 'OpenAlexKeyError';
}
/** The day's budget is spent: the whole run stops */
export class OpenAlexBudgetError extends Error {
  override name = 'OpenAlexBudgetError';
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export type ClientOptions = {
  config: Pick<OpenAlexConfig, 'base' | 'key' | 'maxRps'>;
  fetch: Fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  timeoutMs?: number;
};

const ATTEMPTS = 4;
// A new account is paced ($0.10 per 5 minutes), so a Retry-After may be minutes long
const MAX_RETRY_AFTER_MS = 330_000;
// 429 reasons that pace requests without spending the daily budget
const PACING = ['requests_per_second', 'broad_boolean_query', 'wide_or_filter', 'semantic_search'];

/** The reason in a 429 or 403 body, wherever it sits. TODO(verify): the body shape isn't documented. */
export function errorReason(body: unknown): string | null {
  const text = typeof body === 'string' ? body : JSON.stringify(body ?? '');
  const known = ['daily_budget', 'key_not_activated', ...PACING].find((reason) => text.includes(reason));
  return known ?? null;
}

/** Retry-After in ms: seconds or an HTTP date; null when absent or unreadable. */
export function retryAfterMs(header: string | null, now = Date.now()): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
  const at = Date.parse(header);
  return Number.isNaN(at) ? null : Math.min(Math.max(at - now, 0), MAX_RETRY_AFTER_MS);
}

export type Budget = { dailyRemainingUsd: number; resetsAt: string | null };

export function createOpenAlexClient({ config, fetch, sleep, now = Date.now, timeoutMs = 20_000 }: ClientOptions) {
  const wait = sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const spacing = 1000 / config.maxRps;
  let nextAt = 0;
  let calls = 0;

  async function get(path: string, params: Record<string, string>): Promise<unknown> {
    if (!config.key) throw new OpenAlexKeyError('OPENALEX_API_KEY is empty');
    const url = `${config.base}${path}${Object.keys(params).length ? `?${new URLSearchParams(params)}` : ''}`;
    let reason = 'no answer';
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const delay = nextAt - now();
      if (delay > 0) await wait(delay);
      nextAt = Math.max(now(), nextAt) + spacing;
      let response: Response;
      try {
        calls++;
        response = await fetch(url, { headers: { Authorization: `Bearer ${config.key}`, accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
      } catch (error) {
        reason = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network error';
        await wait(1000 * 2 ** attempt);
        continue;
      }
      if (response.status === 401 || response.status === 403) {
        const why = errorReason(await response.text().catch(() => ''));
        throw new OpenAlexKeyError(`OpenAlex refused the key (HTTP ${response.status}${why ? `, ${why}` : ''})`);
      }
      if (response.status === 429) {
        const why = errorReason(await response.text().catch(() => ''));
        if (why === 'daily_budget') throw new OpenAlexBudgetError('OpenAlex daily budget spent (429 daily_budget)');
        reason = `HTTP 429${why ? ` ${why}` : ''}`;
        await wait(retryAfterMs(response.headers.get('retry-after'), now()) ?? 1000 * 2 ** attempt);
        continue;
      }
      if (response.status >= 500) {
        reason = `HTTP ${response.status}`;
        await wait(1000 * 2 ** attempt);
        continue;
      }
      if (!response.ok) throw new Error(`OpenAlex answered HTTP ${response.status}`);
      const body = await response.json().catch(() => undefined);
      if (body !== undefined) return body;
      reason = 'malformed answer';
      await wait(1000 * 2 ** attempt);
    }
    throw new Error(`OpenAlex ${path} failed: ${reason}`);
  }

  /** meta.count of a /works search; nothing else of the answer is read. */
  async function countWorks(search: string, filter: string): Promise<number> {
    const body = (await get('/works', { search, filter, per_page: '1', select: 'id' })) as { meta?: { count?: unknown } };
    const count = body?.meta?.count;
    if (!Number.isInteger(count) || (count as number) < 0) throw new Error('OpenAlex /works answered without meta.count');
    return count as number;
  }

  /** The day's remaining budget from /rate-limit, which costs nothing (fields checked live, 2 Dec 2026). */
  async function getBudget(): Promise<Budget> {
    const body = (await get('/rate-limit', {})) as { rate_limit?: { daily_remaining_usd?: unknown; resets_at?: unknown } };
    const remaining = Number(body?.rate_limit?.daily_remaining_usd);
    if (!Number.isFinite(remaining)) throw new Error('OpenAlex /rate-limit answered without daily_remaining_usd');
    const resets = body?.rate_limit?.resets_at;
    return { dailyRemainingUsd: remaining, resetsAt: typeof resets === 'string' ? resets : null };
  }

  return { countWorks, getBudget, calls: () => calls };
}

export type OpenAlexClient = ReturnType<typeof createOpenAlexClient>;

const DAY = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * The two 12-month windows for a run, in UTC dates, inclusive: w0 ends today,
 * w1 ends the day before w0 begins.
 */
export function windowsFor(now: number): { w0: { from: string; to: string }; w1: { from: string; to: string } } {
  const today = Date.parse(`${isoDay(now)}T00:00:00Z`);
  const w0From = Date.UTC(new Date(today).getUTCFullYear() - 1, new Date(today).getUTCMonth(), new Date(today).getUTCDate()) + DAY;
  const w1To = w0From - DAY;
  const w1From = Date.UTC(new Date(w1To).getUTCFullYear() - 1, new Date(w1To).getUTCMonth(), new Date(w1To).getUTCDate()) + DAY;
  return { w0: { from: isoDay(w0From), to: isoDay(today) }, w1: { from: isoDay(w1From), to: isoDay(w1To) } };
}

const dateFilter = (window: { from: string; to: string }, indonesia: boolean) =>
  `from_publication_date:${window.from},to_publication_date:${window.to}${indonesia ? ',authorships.countries:ID' : ''}`;

/** One stored topic, as public.openalex_upsert_topic takes it */
export type TopicStats = {
  topic_id: string;
  query: string;
  window_start: string;
  window_end: string;
  n_w0: number;
  n_w1: number;
  n_id_w0: number;
  n_id_w1: number;
};

export type RefreshStore = {
  /** When each topic was last refreshed (ISO), by id */
  refreshedAt: () => Promise<Record<string, string>>;
  upsert: (row: TopicStats) => Promise<void>;
};

export type RefreshResult = {
  refreshed: string[];
  failed: string[];
  /** Why the run stopped before the due topics were done, or skipped altogether */
  stopped: 'budget_floor' | 'daily_budget' | null;
};

/**
 * Refreshes the topics that are due (not refreshed within
 * OPENALEX_REFRESH_INTERVAL_DAYS), four counts each, one topic at a time. A
 * topic is written only when all four counts succeeded. The budget is checked
 * before the run and every 20 count calls; under the floor, or on a 429
 * daily_budget, the run stops and the next trigger resumes with what is
 * still due. A refused key throws.
 */
export async function refreshTopics(
  topics: OpenAlexTopic[],
  { client, store, config, now, log }: { client: OpenAlexClient; store: RefreshStore; config: Pick<OpenAlexConfig, 'budgetFloorUsd' | 'refreshIntervalDays'>; now: number; log: Pick<Console, 'log' | 'warn'> },
): Promise<RefreshResult> {
  const result: RefreshResult = { refreshed: [], failed: [], stopped: null };
  const underFloor = async () => {
    const budget = await client.getBudget();
    if (budget.dailyRemainingUsd >= config.budgetFloorUsd) return false;
    log.warn(`OpenAlex: $${budget.dailyRemainingUsd} left today, under the $${config.budgetFloorUsd} floor; stopping until ${budget.resetsAt ?? 'the reset'}`);
    return true;
  };
  if (await underFloor()) return { ...result, stopped: 'budget_floor' };

  const last = await store.refreshedAt();
  const due = topics.filter((topic) => !last[topic.id] || now - Date.parse(last[topic.id]) >= config.refreshIntervalDays * DAY);
  if (!due.length) log.log('OpenAlex: every topic is fresh, nothing to do');
  const { w0, w1 } = windowsFor(now);
  let counted = 0;
  for (const topic of due) {
    const counts: number[] = [];
    try {
      for (const [window, indonesia] of [[w0, false], [w1, false], [w0, true], [w1, true]] as const) {
        if (counted > 0 && counted % 20 === 0 && (await underFloor())) {
          result.stopped = 'budget_floor';
          return result;
        }
        counts.push(await client.countWorks(topic.query, dateFilter(window, indonesia)));
        counted++;
      }
    } catch (error) {
      if (error instanceof OpenAlexKeyError) throw error;
      if (error instanceof OpenAlexBudgetError) {
        log.warn('OpenAlex: the daily budget is spent, the rest waits for the next run');
        result.stopped = 'daily_budget';
        return result;
      }
      log.warn(`OpenAlex: ${topic.id} not refreshed, ${error instanceof Error ? error.message : 'unknown error'}`);
      result.failed.push(topic.id);
      continue;
    }
    const [n_w0, n_w1, n_id_w0, n_id_w1] = counts;
    await store.upsert({ topic_id: topic.id, query: topic.query, window_start: w0.from, window_end: w0.to, n_w0, n_w1, n_id_w0, n_id_w1 });
    result.refreshed.push(topic.id);
  }
  return result;
}
