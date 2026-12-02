import { todayInJakarta } from '../../dates';
import type { Insight } from '../../insights/types';
import { PINTEREST_INTEGRATION_LIVE } from '../../legal';
import { createAdminClient } from '../../supabase/admin';
import { collectPinterestSignals, createRequestCounter, storedSignal, type CardTrend, type RequestCounter } from './adapter';
import { ensureValidAccessToken, refreshTokens, supabaseTokenStore } from './auth';
import { CYCLE_REFRESH_DAYS_LEFT, readPinterestConfig } from './config';
import { PINTEREST_INTERESTS } from './interestMap';

// Pinterest Trends weights for the day's cards (docs/MVP.md, Pinterest
// Trends). Server only, and called from one place: the daily cycle's
// generation step (../../insights/live), after the trends model has picked
// the cards and before the per-role calls, so whatever a card keeps is stored
// with it (BR-6). Never on a later visit, a card open, a detail view or Arsip.
// Off until SOURCE_PINTEREST_ENABLED=true; on a deployment also until
// PINTEREST_INTEGRATION_LIVE (../../legal).

// The whole Pinterest step, token refresh included, never holds the cycle longer
const DEADLINE_MS = 45_000;

export type PinterestCardSignal = NonNullable<Insight['pinterestSignal']>;

// One request counter per WIB day, on globalThis so dev reloads keep it
const counters = globalThis as typeof globalThis & { eliasPinterestCounter?: { date: string; counter: RequestCounter } };

function todaysCounter(cap: number): RequestCounter {
  const date = todayInJakarta();
  if (counters.eliasPinterestCounter?.date !== date) counters.eliasPinterestCounter = { date, counter: createRequestCounter(cap) };
  return counters.eliasPinterestCounter.counter;
}

/** The operator alert: one structured line, without a token or the secret. */
function alert(reason: string): void {
  console.error('Pinterest: source unavailable, operator action needed', JSON.stringify({ event: 'pinterest_source_unavailable', reason }));
}

/**
 * What each card keeps of its Pinterest signal, by position: Elias's score,
 * and a sentence only while PINTEREST_KEYWORDS_IN_CARDS is true. Empty when
 * the source is off or anything fails. Never throws.
 */
export async function pinterestSignalsFor(cards: CardTrend[]): Promise<Map<number, PinterestCardSignal>> {
  const kept = new Map<number, PinterestCardSignal>();
  // Settings are read here, at the first use on a server, never at build time
  const config = readPinterestConfig(process.env);
  if (!config.enabled) return kept;
  // A local cycle writes to the same database as production, so the cycle
  // reads Pinterest nowhere, local runs included, until the integration is
  // live: on 2 Dec 2026 a local cycle put Pinterest Malaysia figures into the
  // day's live recommendations. The dry run, which stores nothing, still can
  if (!PINTEREST_INTEGRATION_LIVE) {
    console.warn('Pinterest: not read, PINTEREST_INTEGRATION_LIVE is false and the privacy policy says Elias reads no Pinterest data');
    return kept;
  }
  const admin = createAdminClient();
  if (!admin) {
    console.warn('Pinterest: not used, SUPABASE_SECRET_KEY is not set so the token cannot be read');
    return kept;
  }
  const store = supabaseTokenStore(admin.rpc.bind(admin));

  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), DEADLINE_MS);
  });
  const signals = await Promise.race([
    collectPinterestSignals(cards, {
      config,
      interestMap: PINTEREST_INTERESTS,
      fetch,
      counter: todaysCounter(config.dailyRequestCap),
      deployed: Boolean(process.env.VERCEL_ENV),
      live: PINTEREST_INTEGRATION_LIVE,
      log: console,
      getAccessToken: () =>
        ensureValidAccessToken({
          store,
          key: config.encryptionKey ?? '',
          minDaysLeft: CYCLE_REFRESH_DAYS_LEFT,
          alert,
          refresh: (refreshToken) => refreshTokens({ fetch, appId: config.appId ?? '', appSecret: config.appSecret ?? '', refreshToken }),
        }),
      onAuthFailure: async (reason) => {
        await store.markUnavailable(reason).catch(() => {});
        alert(reason);
      },
    }).catch(() => null),
    expired,
  ]).finally(() => clearTimeout(timer));
  if (!signals) {
    console.error(`Pinterest: no weights, the step did not finish within ${DEADLINE_MS / 1000}s`);
    return kept;
  }
  for (const [i, signal] of signals) kept.set(i, storedSignal(signal, config));
  return kept;
}
