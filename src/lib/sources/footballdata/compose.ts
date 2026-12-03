// The football-data.org sentence on a Sports card, composed in code from the
// stored snapshot so the model never writes a date or a number. Schedule and
// standings as a record, never a prediction, odds or betting; times in WIB.
// No imports: scripts/football.test.mjs runs this file directly.

export type CachedCompetition = { competition_code: string; name: string; type: string; current_matchday: number | null; fetched_at: string };
export type CachedFixture = { competition_code: string; kickoff_utc: string; status: string; matchday: number | null };
export type CachedStanding = { competition_code: string; position: number; team_name: string; played: number; points: number };

type Topic = { match: string[]; name: string };

// Postponed, cancelled or suspended matches are not on the schedule
const UPCOMING = new Set(['SCHEDULED', 'TIMED']);
const DAY = 86_400_000;

const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    // "U-17" and "U 17" read as one word, like "u17"
    .replace(/\bu (\d{2})\b/g, 'u$1')
    .trim()
    .split(' ');

// A competition's name next to one of these words names another competition,
// which the free plan doesn't carry: an age group ("Piala Dunia U-17"), the
// women's or club edition ("Piala Dunia Antarklub", "Club World Cup"), Asia's
// ("Liga Champions AFC") or another sport's ("Futsal World Cup")
const AGE_GROUP = /^u\d{2}$/;
const QUALIFIER_AFTER = new Set(['antarklub', 'wanita', 'putri', 'women', 'junior', 'remaja', 'asia', 'afc', 'futsal', 'esports']);
const QUALIFIER_BEFORE = new Set(['club', 'antarklub', 'women', 'wanita', 'afc', 'caf', 'concacaf', 'futsal', 'esports', 'rugby', 'cricket', 'kriket']);

function qualified(tokens: string[], start: number, length: number): boolean {
  const before = tokens.slice(Math.max(0, start - 2), start);
  const after = tokens.slice(start + length, start + length + 2);
  // The age group right next to the name, so "Piala Dunia U17, Piala Dunia" still names the senior one
  return (
    AGE_GROUP.test(before.at(-1) ?? '') ||
    AGE_GROUP.test(after[0] ?? '') ||
    before.some((word) => QUALIFIER_BEFORE.has(word)) ||
    after.some((word) => QUALIFIER_AFTER.has(word))
  );
}

/**
 * The first competition the trend's tags or claim name, whole words only and
 * not qualified as another competition; null when none does.
 */
export function matchCompetition<T extends Topic>(topics: Record<string, T>, tags: string[], signal: string): string | null {
  // Each tag and the claim on their own, so one tag's "u17" never qualifies the next tag
  const pieces = [...tags, signal].map(words);
  const names = (phrase: string[]) =>
    pieces.some((tokens) =>
      tokens.some((_, i) => phrase.every((word, j) => tokens[i + j] === word) && !qualified(tokens, i, phrase.length)),
    );
  const found = Object.entries(topics).find(([, topic]) => topic.match.some((word) => names(words(word))));
  return found ? found[0] : null;
}

const wib = (iso: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', ...options }).format(new Date(iso));

/** "Sabtu, 29 Nov, 22.00 WIB" */
export function wibKickoff(iso: string): string {
  return `${wib(iso, { weekday: 'long' })}, ${wib(iso, { day: 'numeric', month: 'short' })}, ${wib(iso, { hour: '2-digit', minute: '2-digit', hour12: false }).replace(':', '.')} WIB`;
}

/**
 * "Liga Inggris memasuki pekan 12. Pertandingan berikutnya Sabtu, 29 Nov,
 * 22.00 WIB, dengan 10 laga dalam 7 hari ke depan. Klasemen per 24 Nov:
 * Arsenal memimpin dengan 28 poin dari 11 laga." Null when the snapshot is
 * older than `maxAgeHours` or has neither an upcoming match nor a table.
 */
export function composeFootballLine(
  name: string,
  competition: CachedCompetition | undefined,
  fixtures: CachedFixture[],
  standings: CachedStanding[],
  { now = Date.now(), maxAgeHours = 36, windowDays = 7 } = {},
): string | null {
  if (!competition || now - Date.parse(competition.fetched_at) > maxAgeHours * 3_600_000) return null;
  const upcoming = fixtures
    .filter((match) => UPCOMING.has(match.status))
    .filter((match) => {
      const kickoff = Date.parse(match.kickoff_utc);
      return kickoff > now && kickoff <= now + windowDays * DAY;
    })
    .sort((a, b) => a.kickoff_utc.localeCompare(b.kickoff_utc));
  const leader = standings.find((row) => row.position === 1);

  const sentences: string[] = [];
  if (upcoming.length) {
    const matchday = competition.type === 'LEAGUE' ? (upcoming[0].matchday ?? competition.current_matchday) : null;
    const opening = matchday ? `${name} memasuki pekan ${matchday}. Pertandingan berikutnya` : `${name}: pertandingan berikutnya`;
    sentences.push(`${opening} ${wibKickoff(upcoming[0].kickoff_utc)}, dengan ${upcoming.length} laga dalam ${windowDays} hari ke depan.`);
  }
  if (leader) {
    const asOf = wib(competition.fetched_at, { day: 'numeric', month: 'short' });
    sentences.push(`Klasemen ${name} per ${asOf}: ${leader.team_name} memimpin dengan ${leader.points} poin dari ${leader.played} laga.`);
  }
  return sentences.length ? sentences.join(' ') : null;
}
