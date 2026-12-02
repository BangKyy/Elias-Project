// The TMDB sentence on an Entertainment card, composed in code from the stored
// snapshot so the model never writes a rank (docs/MVP.md, TMDB). A title
// matches only exactly, after normalising; a rank is TMDB's worldwide list,
// never an Indonesian audience; "naik" and "turun" only from two of Elias's
// own snapshots seven days apart. No runtime imports: scripts/tmdb.test.mjs
// runs this file directly.

import type { SnapshotInput } from './adapter';

/** A stored place, as public.tmdb_read returns it */
export type SnapshotRow = SnapshotInput & { snapshot_date: string; fetched_at: string };

export type TmdbContext = { line: string; fetchedAt: string };

type Trend = { tags: string[]; signal: string; brandCategories?: string[] };

export type SnapshotStore = {
  read: (dates: string[]) => Promise<SnapshotRow[]>;
  save: (date: string, rows: SnapshotInput[], keepDays: number) => Promise<void>;
};

type Log = Pick<Console, 'warn' | 'error'>;

const DAY = 86_400_000;
// A one-word or short title must have come out in the last 18 months
const RECENT_DAYS = 548;
// Words a title can share with any trend; a title equal to one never matches
const GENERIC = new Set([
  'tren', 'trending', 'viral', 'indonesia', 'film', 'movie', 'serial', 'series', 'drama', 'anime', 'horor', 'horror',
  'netflix', 'bioskop', 'trailer', 'musik', 'konser', 'love', 'home', 'family', 'the', 'game', 'games',
]);

/** Lowercase, accents and punctuation dropped, single spaces: "Wicked: For Good" → "wicked for good". */
export function normalizeTitle(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export const daysBefore = (isoDate: string, days: number) => new Date(Date.parse(`${isoDate}T00:00:00Z`) - days * DAY).toISOString().slice(0, 10);

/**
 * Whether the trend names this title exactly. A title of two or more words
 * and 6+ letters matches a tag equal to it or the claim containing it as whole
 * words; a one-word or short title only a tag equal to it, and only when it
 * came out in the last 18 months. Never fuzzy, never a model.
 */
function names(trend: Trend, row: SnapshotRow, today: string): boolean {
  const tags = trend.tags.map(normalizeTitle);
  const claim = ` ${normalizeTitle(trend.signal)} `;
  const recent = row.release_date !== null && Date.parse(today) - Date.parse(row.release_date) <= RECENT_DAYS * DAY;
  return [row.title, row.title_en, row.original_title].some((raw) => {
    const title = raw ? normalizeTitle(raw) : '';
    if (!title || GENERIC.has(title)) return false;
    const weak = !title.includes(' ') || title.replace(/ /g, '').length < 6;
    if (weak) return recent && tags.includes(title);
    return tags.includes(title) || claim.includes(` ${title} `);
  });
}

/** The place on today's lists this trend names, the highest one when it names several; null when none. */
export function matchTitle(trend: Trend, today: SnapshotRow[], date: string): SnapshotRow | null {
  const found = today.filter((row) => names(trend, row, date)).sort((a, b) => a.rank - b.rank);
  return found[0] ?? null;
}

/** The title as the line shows it: Indonesian, or English when that one isn't in Latin letters. */
const shownTitle = (row: SnapshotRow) => (/\p{Script=Latin}/u.test(row.title) ? row.title : (row.title_en ?? row.title));

/**
 * "Wicked: For Good di peringkat 3 tren film mingguan TMDB (global), naik dari
 * peringkat 9 sepekan sebelumnya." Without a change when Elias has no
 * snapshot from exactly seven days earlier or the title wasn't on it.
 */
export function composeTmdbLine(row: SnapshotRow, previousRank: number | null): string {
  const kind = row.media_type === 'movie' ? 'film' : 'serial';
  const base = `${shownTitle(row)} di peringkat ${row.rank} tren ${kind} mingguan TMDB (global)`;
  if (previousRank === null) return `${base}.`;
  if (previousRank > row.rank) return `${base}, naik dari peringkat ${previousRank} sepekan sebelumnya.`;
  if (previousRank < row.rank) return `${base}, turun dari peringkat ${previousRank} sepekan sebelumnya.`;
  return `${base}, sama dengan sepekan sebelumnya.`;
}

export type CollectOptions = {
  usable: boolean;
  retentionDays: number;
  /** Today's WIB date */
  today: string;
  store: SnapshotStore;
  /** TMDB's lists right now (./adapter fetchSnapshot); only called when today has no snapshot yet */
  fetchSnapshot: () => Promise<SnapshotInput[]>;
  log: Log;
  /** The operator alert for a refused token */
  onAuthFailure: (reason: string) => void;
};

/**
 * The TMDB line for each Entertainment trend that names a title on today's
 * weekly lists, by position. Takes today's snapshot once per WIB day (a
 * retried cycle reuses it), stores it whatever the trends, and compares with
 * the one from seven days earlier. Empty when the source is off or anything
 * fails. Never throws.
 */
export async function collectTmdbContext(trends: Trend[], options: CollectOptions): Promise<Map<number, TmdbContext>> {
  const lines = new Map<number, TmdbContext>();
  if (!options.usable) return lines;
  const { today, store, log } = options;
  const weekBefore = daysBefore(today, 7);

  let rows: SnapshotRow[];
  try {
    rows = await store.read([today, weekBefore]);
  } catch (error) {
    log.warn('TMDB: reading the snapshot failed', error instanceof Error ? error.message : 'unknown error');
    return lines;
  }
  let current = rows.filter((row) => row.snapshot_date === today);
  if (!current.length) {
    try {
      const fresh = await options.fetchSnapshot();
      await options.store.save(today, fresh, options.retentionDays);
      const fetchedAt = new Date().toISOString();
      current = fresh.map((row) => ({ ...row, snapshot_date: today, fetched_at: fetchedAt }));
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'unknown error';
      if (error instanceof Error && error.name === 'TmdbAuthError') options.onAuthFailure(reason);
      else log.warn('TMDB: no snapshot today, cards go without a TMDB line', reason);
      return lines;
    }
  }
  const previous = rows.filter((row) => row.snapshot_date === weekBefore);

  trends.forEach((trend, i) => {
    if (!trend.brandCategories?.includes('entertainment')) return;
    const row = matchTitle(trend, current, today);
    if (!row) return;
    const before = previous.find((old) => old.media_type === row.media_type && old.time_window === row.time_window && old.tmdb_id === row.tmdb_id);
    lines.set(i, { line: composeTmdbLine(row, before?.rank ?? null), fetchedAt: row.fetched_at });
  });
  return lines;
}
