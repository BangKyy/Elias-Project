import { todayInJakarta } from '../../dates';
import { createAdminClient } from '../../supabase/admin';
import { createTmdbClient, fetchSnapshot } from './adapter';
import { collectTmdbContext, type SnapshotRow, type TmdbContext } from './compose';
import { readTmdbConfig } from './config';

// TMDB context for Entertainment cards (docs/MVP.md, TMDB). Server only, and
// called from one place: the daily cycle's generation step
// (../../insights/live), after the trends model has picked the cards, so the
// line is stored with the card (AR-9). It never reaches a model: TMDB's terms
// (§1.C) bar its data in connection with an AI application, so the per-role
// calls don't see it. That step is also the only place TMDB is called: four
// requests once per WIB day, never on a visit, a card open or Arsip (BR-6).
// TMDB never makes a card. Off until SOURCE_TMDB_ENABLED=true, and on a
// deployment also until TMDB_USE_BASIS records why it may run (./config).

// The whole TMDB step never holds the cycle longer
const DEADLINE_MS = 20_000;

/**
 * The TMDB line for each Entertainment trend naming a title on today's weekly
 * lists, by position. Empty when the source is off or anything fails. Never throws.
 */
export async function tmdbContextFor(trends: { tags: string[]; signal: string; brandCategories?: string[] }[]): Promise<Map<number, TmdbContext>> {
  const none = new Map<number, TmdbContext>();
  // Settings are read here, at the first use on a server, never at build time
  const config = readTmdbConfig(process.env);
  if (!config.enabled) return none;
  if (!config.usable) {
    console.warn('TMDB: not used,', config.problems.join('; '));
    return none;
  }
  const admin = createAdminClient();
  if (!admin) {
    console.warn('TMDB: not used, SUPABASE_SECRET_KEY is not set so the snapshot cannot be kept');
    return none;
  }

  const client = createTmdbClient({ config, fetch });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), DEADLINE_MS);
  });
  const lines = await Promise.race([
    collectTmdbContext(trends, {
      usable: config.usable,
      retentionDays: config.retentionDays,
      today: todayInJakarta(),
      log: console,
      fetchSnapshot: () => fetchSnapshot(client),
      onAuthFailure: (reason) =>
        console.error('TMDB: source unavailable, operator action needed', JSON.stringify({ event: 'tmdb_source_unavailable', reason })),
      store: {
        read: async (dates) => {
          const { data, error } = await admin.rpc('tmdb_read', { p_dates: dates });
          if (error) throw new Error(error.message);
          return (data ?? []) as SnapshotRow[];
        },
        save: async (date, rows, keepDays) => {
          const { error } = await admin.rpc('tmdb_store_snapshot', { p_date: date, p_rows: rows, p_keep_days: keepDays });
          if (error) throw new Error(error.message);
        },
      },
    }),
    expired,
  ]);
  clearTimeout(timer);
  if (!lines) console.warn('TMDB: no line today, the step passed its deadline');
  return lines ?? none;
}
