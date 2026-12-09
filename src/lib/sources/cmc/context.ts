import { todayInJakarta } from '../../dates';
import { createAdminClient } from '../../supabase/admin';
import { buildCmcContext, type CmcContext, type StoredContext } from './compose';
import { readCmcConfig } from './config';

// CoinMarketCap context for Finance trends (docs/MVP.md, CoinMarketCap).
// Server only, and called from one place: the daily cycle's generation step
// (../../insights/live), after the trends model has picked the cards, so the
// line is stored with the card (BR-6, AR-9). Reads what the ingest job stored
// in cmc_derived and never calls CoinMarketCap; opening Beranda or a card
// never reaches this file. Off until SOURCE_CMC_ENABLED=true, and on a
// deployment also until CMC_LICENSE_REF is set (./config).

type Trend = { category?: string; brandCategories?: string[]; tags: string[]; signal: string };

/** Whether the role calls may see the line (CMC_LLM_PROCESSING_ALLOWED) */
export const cmcLlmProcessingAllowed = () => readCmcConfig(process.env).llmProcessingAllowed;

/**
 * The CoinMarketCap line for each Finance trend naming one asset, by
 * position. Empty when the source is off or anything fails. Never throws.
 */
export async function cmcContextFor(trends: Trend[]): Promise<Map<number, CmcContext>> {
  const lines = new Map<number, CmcContext>();
  const config = readCmcConfig(process.env);
  if (!config.enabled) return lines;
  if (!config.usable) {
    console.warn('CoinMarketCap: not used,', config.problems.join('; '));
    return lines;
  }
  if (!trends.some((trend) => trend.category === 'Finance' || trend.brandCategories?.includes('finance'))) return lines;
  const admin = createAdminClient();
  if (!admin) return lines;
  try {
    const { data, error } = await admin.rpc('cmc_read_context');
    if (error) throw new Error(error.message);
    const stored = (data ?? {}) as Partial<StoredContext>;
    const context: StoredContext = {
      latestDate: stored.latestDate ?? null,
      fetchedAt: stored.fetchedAt ?? null,
      earliestDate: stored.earliestDate ?? null,
      assets: stored.assets ?? [],
      aggregate: stored.aggregate ?? null,
      weekBefore: stored.weekBefore ?? [],
      aliases: stored.aliases ?? [],
    };
    const options = { enabled: config.usable, today: todayInJakarta(), snapshotMaxAgeDays: config.snapshotMaxAgeDays, minHistoryDays: config.minHistoryDays };
    trends.forEach((trend, i) => {
      const line = buildCmcContext(trend, context, options);
      if (line) lines.set(i, line);
    });
  } catch (error) {
    console.warn('CoinMarketCap: reading the snapshot failed', error instanceof Error ? error.message : 'unknown error');
  }
  return lines;
}
