// The Open Library client and its two jobs (docs/MVP.md, Open Library): the
// only code that knows Open Library's answers. One endpoint, GET
// {OPENLIBRARY_BASE}/search.json with q, limit=1 and fields=key, reading the
// total only (numFound or num_found, and numFoundExact when present). No
// Works, Editions, Authors, Subjects, Covers, Search Inside, Lists or Recent
// Changes endpoint, no sort=trending, no dump, no write. Every request names
// Elias in its User-Agent and waits its turn in one queue per process, at
// OPENLIBRARY_MAX_RPS. Used by the jobs alone (scripts/openlibrary-job.mjs),
// never by the app, a web route or a card. Type imports only:
// scripts/openlibrary.test.mjs runs this file directly.
//
// The setup document the prompt points to (claude/open-library-setup.md) is
// not in the repository, so the details below come from the prompt, checked
// live on 3 Dec 2026 (`npm run openlibrary:smoke`, 8 requests): the answer
// carries numFound, num_found and numFoundExact (true on every query tried)
// next to start, offset, q, documentation_url and docs; limit=1&fields=key is
// accepted; language:ind, trending_z_score:{1 TO *] and
// trending_score_hourly_sum:[1 TO *] all return totals. Two failure shapes
// matter: a malformed query (an unbalanced parenthesis) answers HTTP 200 with
// a total of 0, so it never shows up as OlQueryError and only the curated map
// keeps queries well formed; an unknown field answers HTTP 500, so a field
// Open Library drops looks like an outage (retried, then OlUnavailable).
// TODO(verify): what 429 and 403 look like (none was seen), whether
// numFoundExact is ever false, and the exact windows behind trending_z_score
// ("against its own previous week") and trending_score_hourly_sum ("today").

import type { OpenLibraryConfig } from './config';
import type { OpenLibraryTopic } from './topics';

export type Scope = 'global' | 'ind';
export type Measure = 'all' | 'rising' | 'active';

/** 429: the whole run stops; never retried from another IP or worker */
export class OlRateLimited extends Error {
  override name = 'OlRateLimited';
}
/** 403: the whole run stops and the source is probably blocked */
export class OlBlocked extends Error {
  override name = 'OlBlocked';
}
/** Any other 4xx: the query itself is wrong; never retried */
export class OlQueryError extends Error {
  override name = 'OlQueryError';
}
/** 5xx, timeouts, network errors or malformed answers after the retries */
export class OlUnavailable extends Error {
  override name = 'OlUnavailable';
}

/** What a request needs to know */
export type OlConfig = {
  base: string;
  userAgent: string;
  maxRps: number;
  timeoutMs: number;
  /** Called once per HTTP response, retries included, right after fetch returns and before its status is handled */
  onResponse?: (status: number) => void;
};

export function loadOlConfig(config: Pick<OpenLibraryConfig, 'base' | 'userAgent' | 'maxRps' | 'timeoutMs'>, onResponse?: (status: number) => void): OlConfig {
  return { base: config.base, userAgent: config.userAgent, maxRps: config.maxRps, timeoutMs: config.timeoutMs, ...(onResponse && { onResponse }) };
}

const formatZ = (z: number) => String(z);

/**
 * The q for a topic, scope and measure, from the curated query alone: "batik";
 * "(batik) AND language:ind"; "(batik) AND trending_z_score:{1 TO *]" for
 * works rising against their own previous week; "(batik) AND
 * trending_score_hourly_sum:[1 TO *]" for works active today.
 * All three clauses checked live on 3 Dec 2026.
 */
export function buildQ(query: string, scope: Scope, measure: Measure, z = 1): string {
  const clauses: string[] = [];
  if (scope === 'ind') clauses.push('language:ind');
  if (measure === 'rising') clauses.push(`trending_z_score:{${formatZ(z)} TO *]`);
  if (measure === 'active') clauses.push('trending_score_hourly_sum:[1 TO *]');
  return clauses.length ? `(${query}) AND ${clauses.join(' AND ')}` : query;
}

type Sleep = (ms: number) => Promise<void>;
export type Throttle = (spacingMs: number) => Promise<void>;

/** One queue: each call waits until `spacingMs` after the previous one was let through. */
export function createThrottle({ sleep, now }: { sleep: Sleep; now: () => number }): Throttle {
  let nextAt = 0;
  return async (spacingMs) => {
    const delay = nextAt - now();
    if (delay > 0) await sleep(delay);
    nextAt = Math.max(now(), nextAt) + spacingMs;
  };
}

const realSleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// The process's one queue: every countWorks call without its own throttle shares it
const processThrottle = createThrottle({ sleep: realSleep, now: () => Date.now() });

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;
export type RequestDeps = { fetch: Fetch; sleep?: Sleep; throttle?: Throttle };
export type Count = { count: number; exact: boolean };

// One attempt and at most two retries, for 5xx, timeouts, network errors and malformed answers
const ATTEMPTS = 3;

/** The total of a search; nothing else of the answer is read. */
export async function countWorks(config: OlConfig, q: string, deps: RequestDeps): Promise<Count> {
  const sleep = deps.sleep ?? realSleep;
  const throttle = deps.throttle ?? processThrottle;
  const url = `${config.base}/search.json?${new URLSearchParams({ q, limit: '1', fields: 'key' })}`;
  let reason = 'no answer';
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    if (attempt > 0) await sleep(1000 * 2 ** (attempt - 1));
    await throttle(1000 / config.maxRps);
    let response: Response;
    try {
      response = await deps.fetch(url, { headers: { 'User-Agent': config.userAgent, accept: 'application/json' }, signal: AbortSignal.timeout(config.timeoutMs) });
    } catch (error) {
      reason = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network error';
      continue;
    }
    config.onResponse?.(response.status);
    // Never the URL or a header in an error: only the status
    if (response.status === 429) throw new OlRateLimited('Open Library answered HTTP 429');
    if (response.status === 403) throw new OlBlocked('Open Library answered HTTP 403');
    if (response.status >= 400 && response.status < 500) throw new OlQueryError(`Open Library refused the query (HTTP ${response.status})`);
    if (response.status >= 500) {
      reason = `HTTP ${response.status}`;
      continue;
    }
    const body = (await response.json().catch(() => null)) as { numFound?: unknown; num_found?: unknown; numFoundExact?: unknown } | null;
    // Both numFound and num_found arrive (3 Dec 2026); numFound first, num_found if it is ever dropped
    const total = body?.numFound ?? body?.num_found;
    if (Number.isInteger(total) && (total as number) >= 0) return { count: total as number, exact: body?.numFoundExact !== false };
    reason = 'malformed answer';
  }
  throw new OlUnavailable(`Open Library failed: ${reason}`);
}

// ---------------------------------------------------------------------------
// The two jobs. Each writes one run_log row; any outcome but "ok" alerts.

export type Outcome = 'ok' | 'rate_limited' | 'blocked' | 'query_error' | 'failed';
export type Job = 'availability' | 'trend';

/** One run_log row: status codes and counts only, never a URL, query or topic */
export type RunLog = { job: Job; started_at: string; finished_at: string; requests: number; status_counts: Record<string, number>; outcome: Outcome };

export type AvailabilityRow = { topic_id: string; scope: Scope; query: string; n_all: number; n_all_exact: boolean };
export type TrendRow = {
  captured_at: string;
  topic_id: string;
  scope: Scope;
  n_rising: number;
  n_rising_exact: boolean;
  n_active: number;
  n_active_exact: boolean;
  z_min: number;
};

export type JobStore = {
  /** When each topic's availability was last refreshed (ISO, the older of its scopes), by topic id */
  availabilityRefreshedAt: () => Promise<Record<string, string>>;
  upsertAvailability: (rows: AvailabilityRow[]) => Promise<void>;
  insertTrend: (rows: TrendRow[]) => Promise<void>;
  /** Retention: snapshots older than `trendDays`, run_log older than 90 days */
  cleanup: (trendDays: number) => Promise<void>;
  logRun: (row: RunLog) => Promise<void>;
  /** Requests of all runs in the last 30 days */
  requests30d: () => Promise<number>;
  /** Empties topic_availability and topic_trend_snapshot */
  purge: () => Promise<void>;
};

/** Why the team should look: a run outcome other than "ok", or the 30-day request volume */
export type Alert = (job: Job, reason: Outcome | 'volume') => void;

/**
 * Tells the team. The jobs run in GitHub Actions, whose failed run emails the
 * repository owner: that is Elias's alert mechanism, so this writes an error
 * annotation and the runner exits non-zero. Only the job and the outcome,
 * never a URL, header or query.
 */
export function alertTeam(job: Job, reason: Outcome | 'volume', log: Pick<Console, 'error'> = console): void {
  log.error(`::error title=Open Library ${job}::run ended with ${reason}`);
}

export type JobDeps = {
  topics: OpenLibraryTopic[];
  config: OpenLibraryConfig;
  store: JobStore;
  fetch: Fetch;
  sleep?: Sleep;
  throttle?: Throttle;
  now?: () => number;
  log: Pick<Console, 'log' | 'warn' | 'error'>;
  alert?: Alert;
};

export type JobResult = RunLog & { stored: number };

const DAY = 86_400_000;

function outcomeOf(error: unknown): Outcome {
  if (error instanceof OlRateLimited) return 'rate_limited';
  if (error instanceof OlBlocked) return 'blocked';
  if (error instanceof OlQueryError) return 'query_error';
  return 'failed';
}

/** Runs `work` with a counting onResponse, then writes the run_log row and alerts when needed. */
async function logged(job: Job, deps: JobDeps, work: (ol: OlConfig) => Promise<{ outcome: Outcome; stored: number }>): Promise<JobResult> {
  const now = deps.now ?? Date.now;
  const alert = deps.alert ?? ((j, reason) => alertTeam(j, reason, deps.log));
  const started = new Date(now()).toISOString();
  const statusCounts: Record<string, number> = {};
  let requests = 0;
  const ol = loadOlConfig(deps.config, (status) => {
    requests++;
    statusCounts[String(status)] = (statusCounts[String(status)] ?? 0) + 1;
  });
  let result: { outcome: Outcome; stored: number };
  try {
    result = await work(ol);
  } catch (error) {
    deps.log.error(`Open Library ${job}: ${error instanceof Error ? error.message : 'unknown error'}`);
    result = { outcome: outcomeOf(error), stored: 0 };
  }
  const row: RunLog = { job, started_at: started, finished_at: new Date(now()).toISOString(), requests, status_counts: statusCounts, outcome: result.outcome };
  try {
    await deps.store.logRun(row);
  } catch (error) {
    deps.log.error(`Open Library ${job}: writing run_log failed, ${error instanceof Error ? error.message : 'unknown error'}`);
    row.outcome = row.outcome === 'ok' ? 'failed' : row.outcome;
  }
  if (row.outcome !== 'ok') alert(job, row.outcome);
  try {
    if ((await deps.store.requests30d()) > deps.config.runAlertMonthlyRequests) alert(job, 'volume');
  } catch {
    // The volume check is advisory; the run's own outcome stands
  }
  return { ...row, stored: result.stored };
}

/**
 * The availability job, every OPENLIBRARY_REFRESH_INTERVAL_DAYS: for each due
 * topic, works matching its query in scope global and ind, both written
 * together. 429 and 403 stop the run; a query error stops it too; a topic
 * that failed after its retries is skipped and the run ends "failed".
 */
export async function runAvailabilityJob(deps: JobDeps): Promise<JobResult> {
  return logged('availability', deps, async (ol) => {
    const now = (deps.now ?? Date.now)();
    const last = await deps.store.availabilityRefreshedAt();
    const due = deps.topics.filter((topic) => !last[topic.topicId] || now - Date.parse(last[topic.topicId]) >= deps.config.refreshIntervalDays * DAY);
    if (!due.length) deps.log.log('Open Library availability: every topic is fresh, nothing to do');
    let stored = 0;
    let skipped = 0;
    for (const topic of due) {
      const rows: AvailabilityRow[] = [];
      try {
        for (const scope of ['global', 'ind'] as const) {
          const q = buildQ(topic.query, scope, 'all');
          const { count, exact } = await countWorks(ol, q, deps);
          rows.push({ topic_id: topic.topicId, scope, query: q, n_all: count, n_all_exact: exact });
        }
      } catch (error) {
        if (!(error instanceof OlUnavailable)) throw error;
        deps.log.warn(`Open Library availability: ${topic.topicId} skipped, ${error.message}`);
        skipped++;
        continue;
      }
      await deps.store.upsertAvailability(rows);
      stored += rows.length;
    }
    return { outcome: skipped ? 'failed' : 'ok', stored };
  });
}

/**
 * The trend job, every OPENLIBRARY_TREND_SNAPSHOT_INTERVAL_HOURS: for each
 * topic and scope (ind only while OPENLIBRARY_TREND_IND_ENABLED isn't
 * "false"), works rising against their previous week and works active today,
 * stored as one snapshot with a shared captured_at. Any error stops the job
 * and nothing of the run is stored, so a snapshot is always complete;
 * availability and the cards are untouched. Retention runs first.
 */
export async function runTrendJob(deps: JobDeps): Promise<JobResult> {
  return logged('trend', deps, async (ol) => {
    await deps.store.cleanup(deps.config.trendRetentionDays);
    const capturedAt = new Date((deps.now ?? Date.now)()).toISOString();
    const scopes: Scope[] = deps.config.trendIndEnabled ? ['global', 'ind'] : ['global'];
    const rows: TrendRow[] = [];
    for (const topic of deps.topics) {
      for (const scope of scopes) {
        const rising = await countWorks(ol, buildQ(topic.query, scope, 'rising', deps.config.trendMinZ), deps);
        const active = await countWorks(ol, buildQ(topic.query, scope, 'active'), deps);
        rows.push({
          captured_at: capturedAt,
          topic_id: topic.topicId,
          scope,
          n_rising: rising.count,
          n_rising_exact: rising.exact,
          n_active: active.count,
          n_active_exact: active.exact,
          z_min: deps.config.trendMinZ,
        });
      }
    }
    if (rows.length) await deps.store.insertTrend(rows);
    return { outcome: 'ok', stored: rows.length };
  });
}

/** Empties topic_availability and topic_trend_snapshot: the source was dropped. */
export async function purgeOpenLibrary(store: Pick<JobStore, 'purge'>): Promise<void> {
  await store.purge();
}
