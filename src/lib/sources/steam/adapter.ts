// The Steam client (docs/MVP.md, Steam): the only code that knows Steam's
// answer. Reads ISteamUserStats/GetNumberOfCurrentPlayers/v1 for one app id
// at a time, which needs no key, so none is sent. Keeps the count only. Used
// by the snapshot job alone (scripts/steam-snapshot.mjs), never by the app.
// Type imports only: scripts/steam.test.mjs runs this file directly.

import type { SteamConfig } from './config';
import type { SteamGame } from './seed';

/** Steam asked Elias to slow down: the whole run stops, with no retry */
export class SourceRateLimited extends Error {
  override name = 'SourceRateLimited';
}
/** Steam refused the request: the run stops and the source needs a look */
export class SourceForbidden extends Error {
  override name = 'SourceForbidden';
}

/**
 * The count in { response: { player_count, result } }: a number when result
 * is 1, null when Steam answers but has no count for the app (result 42),
 * undefined when the answer isn't shaped like one. Field names checked live
 * with `npm run steam:check` on 2 Dec 2026.
 */
export function parsePlayers(body: unknown): number | null | undefined {
  const response = (body as { response?: { result?: unknown; player_count?: unknown } } | null)?.response;
  if (!response || typeof response.result !== 'number') return undefined;
  if (response.result !== 1) return null;
  const count = response.player_count;
  return Number.isInteger(count) && (count as number) >= 0 ? (count as number) : undefined;
}

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

export type SteamClientOptions = {
  config: Pick<SteamConfig, 'base' | 'maxRps'>;
  fetch: Fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  timeoutMs?: number;
};

const ATTEMPTS = 3;

/** Requests spaced to STEAM_MAX_RPS; 5xx, timeouts and malformed answers tried 3 times with backoff; 403 and 429 never retried. */
export function createSteamClient({ config, fetch, sleep, now = Date.now, timeoutMs = 20_000 }: SteamClientOptions) {
  const wait = sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const spacing = 1000 / config.maxRps;
  let nextAt = 0;

  async function request(url: string): Promise<Response> {
    const delay = nextAt - now();
    if (delay > 0) await wait(delay);
    nextAt = Math.max(now(), nextAt) + spacing;
    return fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(timeoutMs) });
  }

  /** The app's concurrent players, or null when Steam has none for it. Throws after the attempts. */
  async function currentPlayers(appid: number): Promise<number | null> {
    const url = `${config.base}/ISteamUserStats/GetNumberOfCurrentPlayers/v1/?appid=${appid}`;
    let reason = 'no answer';
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      if (attempt) await wait(1000 * 2 ** (attempt - 1));
      let response: Response;
      try {
        response = await request(url);
      } catch (error) {
        reason = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : 'network error';
        continue;
      }
      if (response.status === 429) throw new SourceRateLimited('Steam rate limit (429)');
      if (response.status === 403) throw new SourceForbidden('Steam refused the request (403)');
      // Steam answers an app it has no count for with 404 and { response: { result: 42 } }
      if (response.status >= 500) {
        reason = `HTTP ${response.status}`;
        continue;
      }
      const count = parsePlayers(await response.json().catch(() => null));
      if (count !== undefined) return count;
      if (!response.ok) throw new Error(`Steam answered HTTP ${response.status}`);
      reason = 'malformed answer';
    }
    throw new Error(`Steam app ${appid} failed: ${reason}`);
  }

  return { currentPlayers };
}

export type SteamClient = ReturnType<typeof createSteamClient>;

/** One stored count, as public.steam_store_snapshot takes it */
export type SnapshotInput = { snapshot_date: string; snapshot_hour_wib: number; appid: number; current_players: number };

/** The date (YYYY-MM-DD) and hour in Asia/Jakarta at this moment. */
export function wibStamp(at: Date): { date: string; hour: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(at)
      .map((part) => [part.type, part.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

export type SnapshotRun = {
  rows: SnapshotInput[];
  /** Games Steam had no count for */
  skipped: number[];
  /** Games whose request failed after its attempts */
  failed: number[];
  /** Why the run ended early: a 429 or a 403 */
  stopped: 'rate_limited' | 'forbidden' | null;
};

/**
 * Counts each curated game once, up to STEAM_WATCHLIST_MAX, one after
 * another. One game failing never stops the rest; a 429 or 403 stops the run
 * and keeps what was counted.
 */
export async function takeSnapshot(games: SteamGame[], client: SteamClient, { at, watchlistMax }: { at: Date; watchlistMax: number }): Promise<SnapshotRun> {
  const { date, hour } = wibStamp(at);
  const run: SnapshotRun = { rows: [], skipped: [], failed: [], stopped: null };
  for (const { appid } of games.slice(0, watchlistMax)) {
    try {
      const count = await client.currentPlayers(appid);
      if (count === null) run.skipped.push(appid);
      else run.rows.push({ snapshot_date: date, snapshot_hour_wib: hour, appid, current_players: count });
    } catch (error) {
      if (error instanceof SourceRateLimited) run.stopped = 'rate_limited';
      else if (error instanceof SourceForbidden) run.stopped = 'forbidden';
      else {
        run.failed.push(appid);
        continue;
      }
      break;
    }
  }
  return run;
}
