// Hacker News settings (docs/MVP.md, Hacker News). Server only. HN needs no
// account and no key. No imports: scripts/hn.test.mjs and the snapshot job
// run this file directly.

/** The card's attribution, plain text linking to the cited item: no HN logo, no "Y" mark */
export const HN_ATTRIBUTION = 'Sinyal dari Hacker News';

export type HnConfig = {
  /** SOURCE_HN_ENABLED=true: snapshots and the card line */
  enabled: boolean;
  /** HN_TRIGGER_ENABLED=true: HN may also nominate Technology candidates (not wired) */
  triggerEnabled: boolean;
  firebaseBase: string;
  algoliaBase: string;
  userAgent: string;
  topLimit: number;
  concurrency: number;
  minPoints: number;
  minTopicHits: number;
  timeoutMs: number;
  retentionDays: number;
};

function int(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max ? parsed : fallback;
}

export function readHnConfig(env: Record<string, string | undefined>): HnConfig {
  return {
    enabled: env.SOURCE_HN_ENABLED === 'true',
    triggerEnabled: env.HN_TRIGGER_ENABLED === 'true',
    firebaseBase: env.HN_FIREBASE_BASE?.trim() || 'https://hacker-news.firebaseio.com/v0',
    algoliaBase: env.HN_ALGOLIA_BASE?.trim() || 'https://hn.algolia.com/api/v1',
    userAgent: env.HN_USER_AGENT?.trim() || 'Elias/1.0 (trend context; contact via the Elias site)',
    topLimit: int(env.HN_TOP_LIMIT, 30, 1, 100),
    concurrency: int(env.HN_CONCURRENCY, 5, 1, 10),
    minPoints: int(env.HN_MIN_POINTS, 20, 0, 1000),
    minTopicHits: int(env.HN_MIN_TOPIC_HITS, 5, 1, 1000),
    timeoutMs: int(env.HN_TIMEOUT_MS, 10_000, 1000, 60_000),
    retentionDays: int(env.HN_RETENTION_DAYS, 14, 1, 90),
  };
}

/** Hacker News on Technology cards and on the legal pages. */
export const hnEnabled = () => readHnConfig(process.env).enabled;
