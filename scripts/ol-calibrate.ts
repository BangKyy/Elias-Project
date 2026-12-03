// Open Library calibration (docs/MVP.md, Open Library): read-only, prints to
// the console. For the last 7 days of openlibrary_derived.topic_trend_snapshot,
// per scope: the share of topic-days with n_active >= OPENLIBRARY_TREND_MIN_ACTIVE
// and n_rising >= OPENLIBRARY_TREND_MIN_RISING, the median of n_rising /
// n_active, and the z_min values present; then the rules to apply. It never
// changes a setting or a row. Repeat the trend job for a few days at another
// OPENLIBRARY_TREND_MIN_Z and run this again to compare.
// `npm run openlibrary:calibrate`

import { pathToFileURL } from 'node:url';
import { readOpenLibraryConfig, type OpenLibraryConfig } from '../src/lib/sources/openlibrary/config.ts';

type Row = { captured_at: string; topic_id: string; scope: 'global' | 'ind'; n_rising: number; n_active: number; z_min: number };
type Thresholds = Pick<OpenLibraryConfig, 'trendMinActive' | 'trendMinRising'>;

export type ScopeSummary = { scope: 'global' | 'ind'; topicDays: number; passing: number; passShare: number | null; medianRatio: number | null; zValues: number[] };

const wibDay = (iso: string) => new Date(Date.parse(iso) + 7 * 3_600_000).toISOString().slice(0, 10);

function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Per scope, one topic-day per topic and WIB day (that day's last snapshot). */
export function summarise(rows: Row[], t: Thresholds): ScopeSummary[] {
  return (['global', 'ind'] as const).map((scope) => {
    const last = new Map<string, Row>();
    for (const row of rows.filter((r) => r.scope === scope)) {
      const key = `${row.topic_id}|${wibDay(row.captured_at)}`;
      const seen = last.get(key);
      if (!seen || seen.captured_at < row.captured_at) last.set(key, row);
    }
    const days = [...last.values()];
    const passing = days.filter((r) => r.n_active >= t.trendMinActive && r.n_rising >= t.trendMinRising).length;
    return {
      scope,
      topicDays: days.length,
      passing,
      passShare: days.length ? passing / days.length : null,
      medianRatio: median(days.filter((r) => r.n_active > 0).map((r) => r.n_rising / r.n_active)),
      zValues: [...new Set(days.map((r) => Number(r.z_min)))].sort((a, b) => a - b),
    };
  });
}

/**
 * The rules to apply by hand. The setup document's section 7 item 7 isn't in
 * the repository, so these are Elias's own reading of the prompt: the Z rule
 * and the 20% rule for the Indonesian-edition scope.
 */
export const RULES = [
  'Z rule: keep OPENLIBRARY_TREND_MIN_Z where scope global passes on at least half of its topic-days and the median rising/active ratio stays under 0.5.',
  '  Fewer passing days: lower Z (1 -> 0.5) for a few days and compare. A median ratio of 0.5 or more: rising is barely narrower than active, raise Z (1 -> 1.5).',
  'Indonesian-edition rule: when under 20% of scope ind topic-days pass, set OPENLIBRARY_TREND_IND_ENABLED=false; the ind lead then falls back to global.',
  'Compare runs only at the same z_min; a mix of z_min values in one window is not one calibration.',
];

export function report(summaries: ScopeSummary[], t: Thresholds, log: (line: string) => void = console.log): void {
  log(`Open Library calibration, last 7 days (n_active >= ${t.trendMinActive}, n_rising >= ${t.trendMinRising})`);
  for (const s of summaries) {
    const share = s.passShare === null ? 'no data' : `${Math.round(s.passShare * 100)}% (${s.passing} of ${s.topicDays} topic-days)`;
    const ratio = s.medianRatio === null ? 'no data' : s.medianRatio.toFixed(2);
    log(`  ${s.scope}: passing ${share}; median rising/active ${ratio}; z_min ${s.zValues.join(', ') || 'none'}`);
  }
  const ind = summaries.find((s) => s.scope === 'ind');
  if (ind?.passShare !== null && ind?.passShare !== undefined && ind.passShare < 0.2) log('  -> scope ind passes on under 20% of topic-days: the rule below says turn OPENLIBRARY_TREND_IND_ENABLED off');
  log('Rules:');
  for (const rule of RULES) log(`  ${rule}`);
}

async function main() {
  const { createClient } = await import('@supabase/supabase-js');
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!base || !key) throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY are needed');
  const admin = createClient(base, key, { auth: { persistSession: false, autoRefreshToken: false } });
  // Read-only: one select through openlibrary_calibration, nothing written
  const { data, error } = await admin.rpc('openlibrary_calibration', { p_days: 7 });
  if (error) throw new Error(`reading the snapshots failed: ${error.message}`);
  const config = readOpenLibraryConfig(process.env);
  report(summarise((data ?? []) as Row[], config), config);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`Open Library calibration failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exit(1);
  });
}
