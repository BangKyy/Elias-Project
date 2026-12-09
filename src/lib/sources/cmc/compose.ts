// The CoinMarketCap sentence on a Finance card (docs/MVP.md, CoinMarketCap),
// composed in code from Elias's own stored snapshot, so the model never
// writes a CMC number. The same deterministic template serves both paths of
// CMC_LLM_PROCESSING_ALLOWED: when false the line is only stored and shown,
// when true it may also enter the role calls' prompt (cmcPromptPart).
//
// Copy (the setup document's section 3.5 wasn't available; these follow the
// build prompt): figures first, Indonesian, no emoji, no exclamation mark;
// always a price change in USD according to CoinMarketCap, never rupiah or an
// Indonesian exchange; something that happened, never a prediction, a cause,
// a buy/sell/hold call, a target, a return or promotional wording; nothing
// about Indonesian interest. The rank change only from two of Elias's own
// snapshots exactly seven days apart, and never "baru masuk".
// No runtime imports: scripts/cmc.test.mjs runs this file directly.

import type { CmcAsset, MarketAggregate } from './adapter';

/** What the cycle reads from cmc_derived (public.cmc_read_context); never CMC itself */
export type StoredContext = {
  /** The newest snapshot's WIB date, or null when there is none */
  latestDate: string | null;
  fetchedAt: string | null;
  /** The oldest snapshot still kept, for CMC_MIN_HISTORY_DAYS */
  earliestDate: string | null;
  assets: CmcAsset[];
  aggregate: MarketAggregate | null;
  /** cmc_id and rank in the snapshot exactly seven days before the newest one; empty when there is none */
  weekBefore: { cmc_id: number; cmc_rank: number }[];
  /** The team's alias table: alias_normalized → cmc_id */
  aliases: { alias_normalized: string; cmc_id: number }[];
};

export type CmcContext = { line: string; fetchedAt: string };

type Trend = { category?: string; brandCategories?: string[]; tags: string[]; signal: string };

const DAY = 86_400_000;

/** Lowercase, accents and punctuation dropped, single spaces: "Shiba-Inu!" → "shiba inu". */
export function normalize(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Asset names that are also ordinary words: like names of four characters or
 * fewer, they match only next to a crypto context word. TODO(review): the
 * content team maintains this list.
 */
export const COMMON_WORD_NAMES = [
  'sun', 'ton', 'pi', 'story', 'sonic', 'jupiter', 'cosmos', 'gate', 'flare', 'maker', 'render', 'stellar', 'optimism',
  'immutable', 'polygon', 'sky', 'dash', 'movement', 'aurora', 'core', 'maple', 'kite', 'chiliz', 'theta', 'helium',
  'celestia', 'injective', 'arweave', 'pendle', 'ethena', 'jasmy', 'lido', 'ronin', 'beam', 'mantra', 'zcash', 'stacks',
  'raydium', 'aptos', 'bonk', 'pepe', 'floki', 'official trump', 'world liberty financial', 'virtual', 'virtuals protocol',
];

/**
 * Crypto context words a short or common-word name needs beside it (the
 * glossary's initial list). TODO(review): kept with the glossary owners.
 */
export const CRYPTO_CONTEXT_WORDS = ['kripto', 'crypto', 'cryptocurrency', 'coin', 'koin', 'token', 'aset kripto', 'blockchain'];

const contains = (haystack: string, needle: string) => ` ${haystack} `.includes(` ${needle} `);

/** A Finance card: the generator's category or the brand category */
export const isFinance = (trend: Trend) => trend.category === 'Finance' || Boolean(trend.brandCategories?.includes('finance'));

/**
 * The cmc_id a Finance trend is about: EXACT match only, after normalisation,
 * of a tag equal to an asset's name, slug or team alias, else the claim
 * containing one as whole words; the earliest tag naming exactly one asset
 * wins, then the claim naming exactly one. Never the symbol (Elias doesn't
 * keep it), never fuzzy, never a model. Names of four characters or fewer,
 * or on COMMON_WORD_NAMES, need a crypto context word in the tags or claim.
 * Null when nothing or more than one asset matches.
 */
export function matchAsset(trend: Trend, assets: Pick<CmcAsset, 'cmc_id' | 'name' | 'slug'>[], aliases: StoredContext['aliases'] = []): number | null {
  const all = normalize(`${trend.tags.join(' ')} ${trend.signal}`);
  const hasContext = CRYPTO_CONTEXT_WORDS.some((word) => contains(all, normalize(word)));
  const keys = new Map<string, Set<number>>();
  const add = (raw: string, id: number) => {
    const key = normalize(raw);
    if (!key) return;
    if (!keys.has(key)) keys.set(key, new Set());
    keys.get(key)!.add(id);
  };
  for (const asset of assets) {
    add(asset.name, asset.cmc_id);
    add(asset.slug, asset.cmc_id);
  }
  for (const alias of aliases) add(alias.alias_normalized, alias.cmc_id);
  const allowed = (key: string) => hasContext || (key.length > 4 && !COMMON_WORD_NAMES.includes(key));

  const named = (text: string, whole: boolean) => {
    const found = [...keys.keys()].filter((key) => allowed(key) && (whole ? text === key : contains(text, key)));
    // "Bitcoin Cash" also contains "Bitcoin": the longer name is read first and
    // masked, so "Bitcoin" counts only where it stands on its own
    let rest = ` ${text} `;
    const kept: string[] = [];
    for (const key of [...found].sort((a, b) => b.length - a.length)) {
      if (!rest.includes(` ${key} `)) continue;
      kept.push(key);
      rest = rest.split(` ${key} `).join(' # ');
    }
    const ids = new Set(kept.flatMap((key) => [...keys.get(key)!]));
    return ids.size === 1 ? [...ids][0] : null;
  };
  for (const tag of trend.tags) {
    const id = named(normalize(tag), true);
    if (id !== null) return id;
  }
  return named(normalize(trend.signal), false);
}

const percent = (value: number) => {
  const rounded = Math.round(value * 10) / 10;
  const text = new Intl.NumberFormat('id-ID', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Math.abs(rounded));
  return rounded > 0 ? `+${text}%` : rounded < 0 ? `−${text}%` : `${text}%`;
};

/** A name that could break the copy rules (an exclamation mark, an emoji) is never put in a line */
const safeName = (name: string) => /^[\p{L}\p{N} .,'&()\-]+$/u.test(name);

export type LineInput = {
  name: string;
  pct24h: number | null;
  pct7d: number | null;
  median24h: number | null;
  median7d: number | null;
  /** Places gained (positive) or lost (negative) since exactly seven days earlier, or null */
  rankChange: number | null;
};

/**
 * "−3,2% dalam 24 jam dan +5,1% dalam 7 hari: perubahan harga Bitcoin dalam
 * USD menurut CoinMarketCap. Median 100 aset kripto teratas di CoinMarketCap
 * pada periode yang sama: −1,4% dan +2,0%. 2 peringkat lebih tinggi di
 * CoinMarketCap dibanding tujuh hari lalu." Null when both changes are null
 * or the name isn't safe to print.
 */
export function composeCmcLine(input: LineInput): string | null {
  if (!safeName(input.name)) return null;
  const periods = [
    input.pct24h === null ? null : { own: input.pct24h, median: input.median24h, label: '24 jam' },
    input.pct7d === null ? null : { own: input.pct7d, median: input.median7d, label: '7 hari' },
  ].filter((period) => period !== null);
  if (!periods.length) return null;
  const own = periods.map((period) => `${percent(period.own)} dalam ${period.label}`).join(' dan ');
  const sentences = [`${own}: perubahan harga ${input.name} dalam USD menurut CoinMarketCap.`];
  const medians = periods.filter((period) => period.median !== null);
  if (medians.length === periods.length) {
    sentences.push(
      medians.length === 2
        ? `Median 100 aset kripto teratas di CoinMarketCap pada periode yang sama: ${percent(medians[0].median!)} dan ${percent(medians[1].median!)}.`
        : `Median 100 aset kripto teratas di CoinMarketCap pada periode yang sama: ${percent(medians[0].median!)}.`,
    );
  }
  if (input.rankChange !== null) {
    const places = Math.abs(input.rankChange);
    sentences.push(
      input.rankChange === 0
        ? 'Peringkatnya di CoinMarketCap sama dengan tujuh hari lalu.'
        : `${places} peringkat lebih ${input.rankChange > 0 ? 'tinggi' : 'rendah'} di CoinMarketCap dibanding tujuh hari lalu.`,
    );
  }
  return sentences.join(' ');
}

/** Words and marks no CMC line may carry (tests check every template output against them) */
export const FORBIDDEN_COPY = [
  /!/,
  /\p{Extended_Pictographic}/u,
  /\b(beli|jual|tahan|buy|sell|hold|target|prediksi|diprediksi|diperkirakan|akan|potensi|peluang|cuan|untung|profit|return|imbal hasil|keuntungan)\b/i,
  /\b(karena|akibat|disebabkan|dipicu|sebab)\b/i,
  /\b(meroket|pump|moon|to the moon|anjlok|ambruk|terbang|rekomendasi)\b/i,
  /\b(rupiah|idr|rp|indodax|tokocrypto|pintu)\b/i,
  /\b(populer|diminati|indonesia)\b/i,
  /\bbaru masuk\b/i,
];

export type BuildOptions = {
  enabled: boolean;
  /** Today's WIB date */
  today: string;
  snapshotMaxAgeDays: number;
  minHistoryDays: number;
};

const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);

/**
 * The CoinMarketCap line for one trend, from the stored context only: null
 * when the source is off, the trend isn't Finance, no asset matches, the
 * asset isn't in the newest snapshot, the snapshot is older than
 * CMC_SNAPSHOT_MAX_AGE_DAYS, or both changes are null. The rank change only
 * with at least CMC_MIN_HISTORY_DAYS of history and the asset present in the
 * snapshot exactly seven days earlier.
 */
export function buildCmcContext(trend: Trend, stored: StoredContext, options: BuildOptions): CmcContext | null {
  if (!options.enabled || !isFinance(trend) || !stored.latestDate || !stored.fetchedAt) return null;
  const age = daysBetween(stored.latestDate, options.today);
  if (age < 0 || age > options.snapshotMaxAgeDays) return null;
  const id = matchAsset(trend, stored.assets, stored.aliases);
  if (id === null) return null;
  const asset = stored.assets.find((candidate) => candidate.cmc_id === id);
  if (!asset) return null;
  const history = stored.earliestDate ? daysBetween(stored.earliestDate, stored.latestDate) : 0;
  const before = history >= options.minHistoryDays ? stored.weekBefore.find((row) => row.cmc_id === id) : undefined;
  const line = composeCmcLine({
    name: asset.name,
    pct24h: asset.pct_change_24h,
    pct7d: asset.pct_change_7d,
    median24h: stored.aggregate?.median_pct_24h ?? null,
    median7d: stored.aggregate?.median_pct_7d ?? null,
    rankChange: before ? before.cmc_rank - asset.cmc_rank : null,
  });
  return line ? { line, fetchedAt: stored.fetchedAt } : null;
}

/**
 * The CoinMarketCap part of a trend in the role calls' prompt: nothing at all
 * unless CMC_LLM_PROCESSING_ALLOWED is true. The line itself carries only the
 * asset name, its two changes, the two medians and the rank change.
 */
export function cmcPromptPart(context: CmcContext | undefined, llmProcessingAllowed: boolean): string {
  return context && llmProcessingAllowed ? ` <cmc>${context.line}</cmc>` : '';
}

/** The role calls' rule for <cmc> lines, sent only when one is in the prompt */
export const CMC_PROMPT_RULE = `Some finance trends end with a <cmc> line: a crypto asset's price change in USD over 24 hours and 7 days according to CoinMarketCap, against the median of the top 100 assets. Use it only to time or frame content, with its numbers as written and always as a USD price change according to CoinMarketCap. Never write a buy, sell or hold call, a price target, a return, a prediction or why the price moved, never rupiah or an Indonesian exchange, and never that the asset is popular in Indonesia.`;
