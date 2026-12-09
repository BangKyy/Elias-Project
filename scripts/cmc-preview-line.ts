// Prints the CoinMarketCap line Elias would put on a Finance card naming an
// asset, from cmc_derived only (no CoinMarketCap call, no model call), for
// copy review before release (docs/runbooks/cmc-enable.md). Refuses in
// production. `npm run cmc:preview -- "Bitcoin"`

import { pathToFileURL } from 'node:url';
import { wibDate } from '../src/lib/sources/cmc/adapter.ts';
import { buildCmcContext, type StoredContext } from '../src/lib/sources/cmc/compose.ts';
import { readCmcConfig } from '../src/lib/sources/cmc/config.ts';

/** Why this script must not run here, or null */
export function previewRefusal(env: Record<string, string | undefined>, assetName: string | undefined): string | null {
  if (env.NODE_ENV === 'production' || env.VERCEL_ENV === 'production') return 'refused: production';
  if (!assetName?.trim()) return 'usage: npm run cmc:preview -- "<asset name>"';
  return null;
}

/** The line for an asset name as a Finance trend's tag, or why there is none */
export function previewLine(assetName: string, stored: StoredContext, options: { today: string; snapshotMaxAgeDays: number; minHistoryDays: number }): string {
  const trend = { category: 'Finance', brandCategories: ['finance'], tags: [assetName, 'kripto'], signal: `${assetName} aset kripto` };
  const context = buildCmcContext(trend, stored, { enabled: true, ...options });
  return context ? context.line : `no line: "${assetName}" matches no stored asset exactly, its changes are null, or the newest snapshot is too old`;
}

async function main() {
  const name = process.argv.slice(2).join(' ');
  const refusal = previewRefusal(process.env, name);
  if (refusal) {
    console.error(refusal);
    process.exit(1);
  }
  const config = readCmcConfig(process.env);
  const { supabaseStore } = await import('./cmc-job.mjs');
  const store = await supabaseStore(process.env);
  const raw = ((await store.readContext()) ?? {}) as Partial<StoredContext>;
  const stored: StoredContext = {
    latestDate: raw.latestDate ?? null,
    fetchedAt: raw.fetchedAt ?? null,
    earliestDate: raw.earliestDate ?? null,
    assets: raw.assets ?? [],
    aggregate: raw.aggregate ?? null,
    weekBefore: raw.weekBefore ?? [],
    aliases: raw.aliases ?? [],
  };
  console.log(previewLine(name, stored, { today: wibDate(new Date()), snapshotMaxAgeDays: config.snapshotMaxAgeDays, minHistoryDays: config.minHistoryDays }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`CoinMarketCap preview failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exit(1);
  });
}
