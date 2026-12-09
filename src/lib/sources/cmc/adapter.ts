// The CoinMarketCap client (docs/MVP.md, CoinMarketCap): the only code that
// knows CMC's answer. One endpoint, GET /v3/cryptocurrency/listings/latest,
// one request per daily run, by the ingest job alone (scripts/cmc-job.mjs,
// scripts/cmc-ingest-once.ts), never by the app. Keeps the id, name, slug,
// rank and the two USD percent changes of each asset: never price, market
// cap, volume, supply, platform, tags, symbol or another currency.
//
// Response shape: written from the build prompt; the setup document's
// sections 1 and 3.4 weren't available. Every field name and the type of
// error_code are TODO(verify) until the human's `scripts/cmc-smoke.ts` output
// proves them.
// Type imports only: scripts/cmc.test.mjs runs this file directly.

import type { CmcConfig, CmcEnvironment } from './config';

/** 401: the key was refused. The source is marked faulty and the run alerts; never retried with another key */
export class SourceAuthError extends Error {
  override name = 'SourceAuthError';
}
/** 402 or 403: the plan doesn't cover the call. Marked faulty and alerted */
export class SourcePlanError extends Error {
  override name = 'SourcePlanError';
}
/** 429 with error_code 1009, 1010 or 1011: a credit limit is used up. The run stops, no retry */
export class SourceQuotaExhausted extends Error {
  override name = 'SourceQuotaExhausted';
}
/** 429 still after the one retry, or with an unknown error_code. The run stops */
export class SourceRateLimited extends Error {
  override name = 'SourceRateLimited';
}
/** Another 4xx: Elias sent something wrong. No retry */
export class SourceQueryError extends Error {
  override name = 'SourceQueryError';
}
/** 5xx, timeouts and malformed answers after three attempts */
export class SourceUnavailable extends Error {
  override name = 'SourceUnavailable';
}

/** One stored asset: identity is cmc_id, never the symbol */
export type CmcAsset = {
  cmc_id: number;
  name: string;
  slug: string;
  cmc_rank: number;
  pct_change_24h: number | null;
  pct_change_7d: number | null;
};

export type Listings = {
  assets: CmcAsset[];
  /** status.credit_count, or null when the envelope had none */
  creditCount: number | null;
  /** Assets left out because their shape was wrong (an object-shaped quote, a missing id) */
  skipped: number;
};

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** A finite number, or null for null or anything else. TODO(verify): whether CMC sends null for a missing change */
function pct(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * status.error_code as a number, whether CMC sends it as a number or a
 * string. TODO(verify): its actual type (the smoke test prints it).
 */
export function errorCode(body: unknown): number | null {
  const status = isRecord(body) ? body.status : undefined;
  const code = isRecord(status) ? status.error_code : undefined;
  const parsed = typeof code === 'number' ? code : typeof code === 'string' && code.trim() !== '' ? Number(code) : NaN;
  return Number.isFinite(parsed) ? parsed : null;
}

/** status.credit_count, or null. TODO(verify): the field name */
export function creditCount(body: unknown): number | null {
  const status = isRecord(body) ? body.status : undefined;
  const count = isRecord(status) ? status.credit_count : undefined;
  return typeof count === 'number' && Number.isInteger(count) && count >= 0 ? count : null;
}

/**
 * The assets in a listings answer, or null when `data` isn't an array (the
 * whole answer is rejected). In v3 `quote` is an array; with one convert the
 * first entry is the USD one. An asset whose quote isn't an array (the v1
 * object shape), or whose id, name, slug or rank is missing, is skipped, not
 * guessed. Unknown fields are ignored; price, market_cap and volume are
 * never read.
 * TODO(verify): data[].id, .name, .slug, .cmc_rank, .quote[] and
 * .quote[0].percent_change_24h / .percent_change_7d.
 */
export function parseListings(body: unknown): Listings | null {
  if (!isRecord(body) || !Array.isArray(body.data)) return null;
  const assets: CmcAsset[] = [];
  let skipped = 0;
  for (const raw of body.data) {
    if (!isRecord(raw) || !Array.isArray(raw.quote) || !isRecord(raw.quote[0])) {
      skipped++;
      continue;
    }
    const { id, name, slug, cmc_rank: rank } = raw;
    if (!Number.isInteger(id) || (id as number) <= 0 || typeof name !== 'string' || !name.trim() || typeof slug !== 'string' || !slug.trim()) {
      skipped++;
      continue;
    }
    if (!Number.isInteger(rank) || (rank as number) <= 0) {
      skipped++;
      continue;
    }
    const usd = raw.quote[0];
    assets.push({
      cmc_id: id as number,
      name: name.trim(),
      slug: slug.trim(),
      cmc_rank: rank as number,
      pct_change_24h: pct(usd.percent_change_24h),
      pct_change_7d: pct(usd.percent_change_7d),
    });
  }
  return { assets, creditCount: creditCount(body), skipped };
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export type CmcClientOptions = {
  config: Pick<CmcConfig, 'base' | 'maxRpm' | 'topN'>;
  /** Sent only in the X-CMC_PRO_API_KEY header, never in a URL, log or error */
  apiKey: string;
  fetch: Fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  timeoutMs?: number;
};

const ATTEMPTS = 3;
const RATE_LIMIT_WAIT_MS = 60_000;

/** The listings URL: start=1, limit=CMC_TOP_N, one convert (USD), by market cap descending. No key in it. */
export function listingsUrl(config: Pick<CmcConfig, 'base' | 'topN'>, limit = config.topN): string {
  const query = new URLSearchParams({ start: '1', limit: String(limit), convert: 'USD', sort: 'market_cap', sort_dir: 'desc' });
  return `${config.base}/v3/cryptocurrency/listings/latest?${query}`;
}

/**
 * fetchTopListings: one request, spaced to CMC_MAX_RPM with any retry. 401,
 * 402/403, quota 429s and other 4xx throw at once; a 429 with error_code
 * 1008 waits 60 seconds and retries once; 5xx, timeouts and malformed
 * answers are tried three times with backoff. Errors carry the status and
 * error_code only, never a body, header or the key.
 */
export function createCmcClient({ config, apiKey, fetch, sleep, now = Date.now, timeoutMs = 30_000 }: CmcClientOptions) {
  const wait = sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const spacing = 60_000 / config.maxRpm;
  let nextAt = 0;
  let requests = 0;

  async function request(url: string): Promise<Response> {
    const delay = nextAt - now();
    if (delay > 0) await wait(delay);
    nextAt = Math.max(now(), nextAt) + spacing;
    requests++;
    return fetch(url, {
      headers: { accept: 'application/json', 'X-CMC_PRO_API_KEY': apiKey },
      signal: AbortSignal.timeout(timeoutMs),
    });
  }

  async function fetchTopListings(): Promise<Listings> {
    const url = listingsUrl(config);
    let reason = 'no answer';
    let retriedRateLimit = false;
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      if (attempt) await wait(1000 * 2 ** attempt);
      let response: Response;
      try {
        response = await request(url);
      } catch (error) {
        reason = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network error';
        continue;
      }
      const body = await response.json().catch(() => undefined);
      const code = errorCode(body);
      const tag = `HTTP ${response.status}${code === null ? '' : `, error_code ${code}`}`;
      if (response.status === 401) throw new SourceAuthError(`CoinMarketCap refused the key (${tag})`);
      if (response.status === 402 || response.status === 403) throw new SourcePlanError(`CoinMarketCap plan doesn't cover the call (${tag})`);
      if (response.status === 429) {
        if (code === 1009 || code === 1010 || code === 1011) throw new SourceQuotaExhausted(`CoinMarketCap credit limit reached (${tag})`);
        if (code === 1008 && !retriedRateLimit) {
          retriedRateLimit = true;
          await wait(RATE_LIMIT_WAIT_MS);
          attempt--;
          continue;
        }
        throw new SourceRateLimited(`CoinMarketCap rate limit (${tag})`);
      }
      if (response.status >= 500) {
        reason = tag;
        continue;
      }
      if (!response.ok) throw new SourceQueryError(`CoinMarketCap answered ${tag}`);
      const listings = parseListings(body);
      if (listings && listings.assets.length) return listings;
      reason = 'malformed answer';
    }
    throw new SourceUnavailable(`CoinMarketCap listings failed: ${reason}`);
  }

  return { fetchTopListings, requests: () => requests };
}

export type CmcClient = ReturnType<typeof createCmcClient>;

export type MarketAggregate = {
  median_pct_24h: number | null;
  median_pct_7d: number | null;
  advancers_24h: number;
  decliners_24h: number;
  /** How many of the top 100 were counted */
  assets_counted: number;
};

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * From one snapshot: over the top 100 by cmc_rank, the median 24-hour and
 * 7-day change ignoring nulls, and how many rose or fell over 24 hours.
 * Computed by Elias, never requested from CMC.
 */
export function computeAggregate(assets: CmcAsset[]): MarketAggregate {
  const top = [...assets].sort((a, b) => a.cmc_rank - b.cmc_rank).slice(0, 100);
  const day = top.map((asset) => asset.pct_change_24h).filter((value): value is number => value !== null);
  const week = top.map((asset) => asset.pct_change_7d).filter((value): value is number => value !== null);
  return {
    median_pct_24h: median(day),
    median_pct_7d: median(week),
    advancers_24h: day.filter((value) => value > 0).length,
    decliners_24h: day.filter((value) => value < 0).length,
    assets_counted: top.length,
  };
}

/** The WIB date (YYYY-MM-DD) at this moment: one snapshot per WIB day */
export function wibDate(at: Date): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

/** The first day of the current month (UTC), for month-to-date credits */
export function monthStart(at: Date): string {
  return `${at.toISOString().slice(0, 7)}-01`;
}

export type RunStatus = 'ok' | 'auth_error' | 'plan_error' | 'quota_exhausted' | 'rate_limited' | 'failed' | 'skipped_cap';
const FAILED: RunStatus[] = ['auth_error', 'plan_error', 'quota_exhausted', 'rate_limited', 'failed'];

/** One fetch_run row: no URL, body, header, key or value */
export type FetchRun = {
  environment: CmcEnvironment;
  started_at: string;
  finished_at: string;
  status: RunStatus;
  credit_count: number;
  assets_stored: number;
  aggregate_computed: boolean;
};

export type JobState = {
  /** Sum of credit_count this month for this environment */
  monthCredits: number;
  /** The newest runs first */
  recent: Pick<FetchRun, 'status' | 'started_at'>[];
  lastSuccessAt: string | null;
};

/** What alerts: the kind and counts only, never the key, headers or bodies */
export type AlertKind = 'auth_error' | 'plan_error' | 'quota_exhausted' | 'consecutive_failures' | 'credits_80' | 'credit_cap_reached' | 'stale_snapshot' | 'licence_gate';
export type Alert = { kind: AlertKind; detail: string };

export type IngestDeps = {
  config: CmcConfig;
  /** The CMC_API_KEY value, passed straight to the client; never logged */
  apiKey: string;
  fetch: Fetch;
  state: (environment: CmcEnvironment, monthStart: string) => Promise<JobState>;
  saveSnapshot: (date: string, assets: CmcAsset[], aggregate: MarketAggregate, keepDays: number) => Promise<void>;
  recordRun: (run: FetchRun) => Promise<void>;
  alert: (alert: Alert) => void;
  log: Pick<Console, 'log' | 'warn'>;
  now?: () => Date;
  sleep?: (ms: number) => Promise<void>;
};

export type IngestResult = {
  status: RunStatus | 'disabled' | 'blocked';
  snapshotDate: string | null;
  assetsStored: number;
  aggregateComputed: boolean;
  creditCount: number | null;
  requests: number;
  alerts: Alert[];
};

const DAY = 86_400_000;

/**
 * One daily ingest: no request while the source is off or unusable; stops
 * before the request at the monthly cap; otherwise one listings request,
 * stored with Elias's own aggregate and one fetch_run row. Alerts at once on
 * an auth, plan or quota error, after two failed runs in a row, at 80% and
 * 100% of CMC_MONTHLY_CREDIT_CAP, and when no snapshot succeeded within
 * CMC_SNAPSHOT_MAX_AGE_DAYS. A failed run never touches the cards (V6).
 */
export async function runCmcIngest(deps: IngestDeps): Promise<IngestResult> {
  const { config } = deps;
  const now = deps.now ?? (() => new Date());
  const alerts: Alert[] = [];
  const raise = (alert: Alert) => {
    alerts.push(alert);
    deps.alert(alert);
  };
  const result: IngestResult = { status: 'disabled', snapshotDate: null, assetsStored: 0, aggregateComputed: false, creditCount: null, requests: 0, alerts };
  if (!config.enabled) {
    deps.log.log('CoinMarketCap: SOURCE_CMC_ENABLED is not true, nothing fetched');
    return result;
  }
  if (!config.usable || !deps.apiKey.trim()) {
    const problems = [...config.problems, ...(deps.apiKey.trim() ? [] : ['CMC_API_KEY is empty'])];
    raise({ kind: 'licence_gate', detail: problems.join('; ') });
    return { ...result, status: 'blocked' };
  }

  const started = now();
  const state = await deps.state(config.environment, monthStart(started));
  const cap = config.monthlyCreditCap;
  const finish = async (status: RunStatus, credits: number, assets: number, aggregate: boolean) => {
    await deps.recordRun({
      environment: config.environment,
      started_at: started.toISOString(),
      finished_at: now().toISOString(),
      status,
      credit_count: credits,
      assets_stored: assets,
      aggregate_computed: aggregate,
    });
  };

  if (state.monthCredits >= cap) {
    raise({ kind: 'credit_cap_reached', detail: `${state.monthCredits} of ${cap} credits used this month; the job stops until next month or a higher cap` });
    await finish('skipped_cap', 0, 0, false);
    return { ...result, status: 'skipped_cap' };
  }

  const client = createCmcClient({ config, apiKey: deps.apiKey, fetch: deps.fetch, sleep: deps.sleep, now: () => now().getTime() });
  let status: RunStatus = 'ok';
  let credits = 0;
  try {
    const listings = await client.fetchTopListings();
    credits = listings.creditCount ?? 0;
    const date = wibDate(started);
    const aggregate = computeAggregate(listings.assets);
    await deps.saveSnapshot(date, listings.assets, aggregate, config.retentionDays);
    await finish('ok', credits, listings.assets.length, true);
    if (listings.skipped) deps.log.warn(`CoinMarketCap: ${listings.skipped} assets skipped for an unexpected shape`);
    Object.assign(result, { snapshotDate: date, assetsStored: listings.assets.length, aggregateComputed: true, creditCount: listings.creditCount });
  } catch (error) {
    status =
      error instanceof SourceAuthError
        ? 'auth_error'
        : error instanceof SourcePlanError
          ? 'plan_error'
          : error instanceof SourceQuotaExhausted
            ? 'quota_exhausted'
            : error instanceof SourceRateLimited
              ? 'rate_limited'
              : 'failed';
    deps.log.warn(`CoinMarketCap: run ended ${status}${error instanceof Error ? ` (${error.message})` : ''}`);
    await finish(status, 0, 0, false);
    if (status === 'auth_error' || status === 'plan_error' || status === 'quota_exhausted') {
      raise({ kind: status, detail: 'the source is marked faulty in fetch_run; see docs/runbooks/cmc-enable.md' });
    } else if (state.recent[0] && FAILED.includes(state.recent[0].status)) {
      raise({ kind: 'consecutive_failures', detail: `two failed runs in a row (${state.recent[0].status}, then ${status})` });
    }
  }
  result.status = status;
  result.requests = client.requests();

  const used = state.monthCredits + credits;
  if (used >= cap) raise({ kind: 'credit_cap_reached', detail: `${used} of ${cap} credits used this month; the next run stops` });
  else if (used >= 0.8 * cap && state.monthCredits < 0.8 * cap) raise({ kind: 'credits_80', detail: `${used} of ${cap} credits used this month` });

  const lastSuccess = status === 'ok' ? started.toISOString() : state.lastSuccessAt;
  if (!lastSuccess || started.getTime() - Date.parse(lastSuccess) > config.snapshotMaxAgeDays * DAY) {
    raise({ kind: 'stale_snapshot', detail: `no successful snapshot within ${config.snapshotMaxAgeDays} days` });
  }
  return result;
}

/** The job's alert line: GitHub turns it into an annotation, and the failed run emails the owner */
export function alertLine(alert: Alert): string {
  return `::error title=CoinMarketCap ${alert.kind}::${alert.detail}`;
}
