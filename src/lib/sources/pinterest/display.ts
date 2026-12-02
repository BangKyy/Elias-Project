// What a signed-in reader sees of a card's Pinterest signal, and the rows the
// cycle stores for it. Nothing shows until PINTEREST_INTEGRATION_LIVE
// (../../legal), passed in as `live`: before that, no UI trace at all (BR-5,
// AR-1). Pinterest is never a card's source and never in a source picker:
// it is not a SourceId (../../insights/types). Type-only imports:
// scripts/pinterest.test.mjs loads this file directly.

import type { StoredCard } from '../../insights/store';
import type { Insight } from '../../insights/types';

/**
 * Shown in a card's source details when its ranking used a Pinterest signal:
 * names the region, since it is never Indonesia (BR-5). No logo, no endorsement.
 */
export const pinterestAttributionText = (regionName: string) =>
  `Urutan tren ini juga mempertimbangkan data Pinterest Trends ${regionName}. Elias tidak berafiliasi dengan Pinterest.`;

/** The attribution, only when the integration is live and this card used a signal. */
export function pinterestAttribution(insight: Pick<Insight, 'pinterestSignal'>, live: boolean, regionName: string): string | null {
  return live && insight.pinterestSignal ? pinterestAttributionText(regionName) : null;
}

/** Elias's Pinterest sentence, only when the integration is live and the card stored one. */
export function pinterestLine(insight: Pick<Insight, 'pinterestSignal'>, live: boolean): string | null {
  return live && insight.pinterestSignal?.line ? insight.pinterestSignal.line : null;
}

/**
 * Signed-in feeds only: within each day and verdict, cards with a higher
 * Pinterest weight first, the rest in the generator's order. The stored
 * order, which guests see, never changes (BR-4). Nothing moves until the
 * integration is live, whatever scores are stored.
 */
export function rankWithPinterest(cards: StoredCard[], live: boolean): StoredCard[] {
  if (!live) return cards;
  const weight = (card: StoredCard) => card.insight.pinterestSignal?.score ?? 0;
  const ranked: StoredCard[] = [];
  for (let start = 0; start < cards.length; ) {
    const { cycleDate, insight } = cards[start];
    let end = start;
    while (end < cards.length && cards[end].cycleDate === cycleDate && cards[end].insight.verdict === insight.verdict) end++;
    // Array.prototype.sort is stable: equal weights keep their order
    ranked.push(...cards.slice(start, end).sort((a, b) => weight(b) - weight(a)));
    start = end;
  }
  return ranked;
}

/** The insight_pinterest rows for a day's cards: a score, and a sentence only when the card carries one. */
export function pinterestRows(insights: Pick<Insight, 'id' | 'pinterestSignal'>[]): { insight_id: string; score: number; line: string | null }[] {
  return insights.flatMap((insight) =>
    insight.pinterestSignal ? [{ insight_id: insight.id, score: insight.pinterestSignal.score, line: insight.pinterestSignal.line ?? null }] : [],
  );
}
