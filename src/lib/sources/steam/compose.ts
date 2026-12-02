// The Steam sentence on a game card, composed in code from Elias's own
// snapshots so the model never writes a number (docs/MVP.md, Steam). Always
// "pemain serempak … di Steam": never total players, sales, an Indonesian
// audience or another platform, and never why it moved. "Naik" and "turun"
// only from two of Elias's snapshots exactly seven days apart at the same
// hour. No runtime imports: scripts/steam.test.mjs runs this file directly.

import type { SnapshotInput } from './adapter';
import type { SteamGame } from './seed';

/** A stored count, as public.steam_read returns it */
export type SnapshotRow = SnapshotInput & { fetched_at: string };

export type SteamContext = { line: string; fetchedAt: string };

type Trend = { tags: string[]; signal: string; brandCategories?: string[] };

const DAY = 86_400_000;
// A count read more than two days after it was taken is too old for a card
const MAX_AGE_DAYS = 2;

/** Lowercase, accents, punctuation and symbols dropped, single spaces: "Baldur's Gate 3" → "baldur s gate 3". */
export function normalizeName(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export const daysBetween = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY);
export const daysBefore = (isoDate: string, days: number) => new Date(Date.parse(`${isoDate}T00:00:00Z`) - days * DAY).toISOString().slice(0, 10);

/**
 * The one curated game this trend names exactly; null when none does, when
 * the name is shorter than STEAM_MIN_NAME_LEN, or when it names more than one
 * (never a guess). A name of two or more words matches a tag equal to it or
 * the claim containing it as whole words; a single word only a tag equal to
 * it. Never fuzzy, never a model.
 */
export function matchGame(trend: Trend, games: SteamGame[], minLength: number): SteamGame | null {
  const tags = trend.tags.map(normalizeName);
  const claim = ` ${normalizeName(trend.signal)} `;
  const found = games.filter((game) =>
    game.names.some((raw) => {
      const name = normalizeName(raw);
      if (name.length < minLength) return false;
      return tags.includes(name) || (name.includes(' ') && claim.includes(` ${name} `));
    }),
  );
  return found.length === 1 ? found[0] : null;
}

const count = (value: number) => new Intl.NumberFormat('id-ID').format(value);
const ratio = (value: number) => new Intl.NumberFormat('id-ID', { maximumFractionDigits: 1 }).format(value);
const wibDay = (isoDate: string) =>
  new Intl.DateTimeFormat('id-ID', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'short' }).format(new Date(`${isoDate}T00:00:00Z`));
const hourLabel = (hour: number) => `${String(hour).padStart(2, '0')}.00 WIB`;

/**
 * "Pemain serempak Dota 2 di Steam naik 2,4x dibanding tujuh hari lalu pada
 * jam yang sama, ke 85.000." Without a change, the count and when it was
 * taken: "Pemain serempak Dota 2 di Steam tercatat 85.000 pada Senin, 1 Des,
 * pukul 20.00 WIB."
 */
export function composeSteamLine(game: SteamGame, latest: SnapshotRow, before: SnapshotRow | null): string {
  const subject = `Pemain serempak ${game.name} di Steam`;
  const now = latest.current_players;
  if (!before || before.current_players === 0) {
    return `${subject} tercatat ${count(now)} pada ${wibDay(latest.snapshot_date)}, pukul ${hourLabel(latest.snapshot_hour_wib)}.`;
  }
  const change = now / before.current_players;
  const since = 'dibanding tujuh hari lalu pada jam yang sama';
  if (change >= 1.5) return `${subject} naik ${ratio(Math.floor(change * 10) / 10)}x ${since}, ke ${count(now)}.`;
  if (change >= 1.05) return `${subject} naik ${Math.round((change - 1) * 100)}% ${since}, ke ${count(now)}.`;
  if (change <= 0.95) return `${subject} turun ${Math.round((1 - change) * 100)}% ${since}, ke ${count(now)}.`;
  return `${subject} ${count(now)}, hampir sama ${since}.`;
}

export type CollectOptions = {
  usable: boolean;
  games: SteamGame[];
  minNameLength: number;
  /** Today's WIB date */
  today: string;
  /** Stored counts of these games since a day (public.steam_read) */
  read: (appids: number[], since: string) => Promise<SnapshotRow[]>;
  log: Pick<Console, 'warn'>;
};

/**
 * The Steam line for each Entertainment or Technology trend naming a curated
 * game, by position, from the newest count no older than two days and the one
 * exactly seven days before it at the same hour. Never calls Steam. Empty
 * when the source is off or anything fails. Never throws.
 */
export async function collectSteamContext(trends: Trend[], options: CollectOptions): Promise<Map<number, SteamContext>> {
  const lines = new Map<number, SteamContext>();
  if (!options.usable) return lines;
  const matched = trends.flatMap((trend, i) => {
    if (!trend.brandCategories?.some((category) => category === 'entertainment' || category === 'technology')) return [];
    const game = matchGame(trend, options.games, options.minNameLength);
    return game ? [{ i, game }] : [];
  });
  if (!matched.length) return lines;

  let rows: SnapshotRow[];
  try {
    rows = await options.read([...new Set(matched.map(({ game }) => game.appid))], daysBefore(options.today, MAX_AGE_DAYS + 7));
  } catch (error) {
    options.log.warn('Steam: reading the snapshot failed', error instanceof Error ? error.message : 'unknown error');
    return lines;
  }
  for (const { i, game } of matched) {
    const own = rows.filter((row) => row.appid === game.appid).sort((a, b) => b.snapshot_date.localeCompare(a.snapshot_date));
    const latest = own[0];
    if (!latest || daysBetween(latest.snapshot_date, options.today) > MAX_AGE_DAYS) continue;
    const weekBefore = daysBefore(latest.snapshot_date, 7);
    const before = own.find((row) => row.snapshot_date === weekBefore && row.snapshot_hour_wib === latest.snapshot_hour_wib) ?? null;
    lines.set(i, { line: composeSteamLine(game, latest, before), fetchedAt: latest.fetched_at });
  }
  return lines;
}
