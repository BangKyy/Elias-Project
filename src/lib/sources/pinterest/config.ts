// Pinterest Trends settings and flags (docs/MVP.md, Pinterest Trends;
// docs/pinterest-runbook.md). Server only; no imports, so scripts and
// scripts/pinterest.test.mjs load it directly.
//
// Checked against Pinterest's OpenAPI description, v5.32.0 (github.com/
// pinterest/api-description, updated 19 Nov 2026), which developers.pinterest.com
// renders: the regions, trend types and interests below are its enums as
// written. Indonesia ("ID") is not among the regions, and the live API
// rejected it on 30 Nov 2026 (docs/pinterest-verification.md). Elias read
// Malaysia ("MY"), the nearest market, until 2 Dec 2026, when the product
// owner moved it to the United States ("US"), Pinterest's largest market;
// its keywords are English, so they meet Indonesian trend tags mostly on
// names (people, brands, events) rather than Indonesian words.
//
// Both flags default to false. SOURCE_PINTEREST_ENABLED lets the daily cycle
// and the weekly token job call Pinterest; PINTEREST_KEYWORDS_IN_CARDS lets a
// Pinterest keyword appear in a stored card. Missing settings with the source
// off never throw: they are listed in `problems` and the source stays unused.

/** Regions the Trends endpoint accepts (TrendsSupportedRegion, v5.32.0). */
export const SUPPORTED_REGIONS = [
  'US', 'CA', 'DE', 'FR', 'ES', 'IT', 'DE+AT+CH', 'GB+IE', 'IT+ES+PT+GR+MT', 'PL+RO+HU+SK+CZ', 'SE+DK+FI+NO', 'NL+BE+LU',
  'AR', 'BR', 'CO', 'MX', 'MX+AR+CO+CL', 'AU+NZ', 'MY', 'PH', 'TH', 'EG', 'CR+DO+EC+GT+PE', 'CY+CZ+GR+HU+MT+PL+RO+SK',
  'TR', 'KR', 'AE+KW+QA+OM+BH+EG+IQ+DZ', 'IL+NG+PK+ZA+TR+MA',
] as const;

/** How Pinterest ranks a keyword (TrendType, v5.32.0). */
export const TREND_TYPES = ['growing', 'monthly', 'yearly', 'seasonal'] as const;
export type TrendType = (typeof TREND_TYPES)[number];

/** The `interests` filter values (TrendsL1Interest, v5.32.0), lowercase as the API takes them. */
export const INTERESTS = [
  'animals', 'architecture', 'art', 'beauty', 'childrens_fashion', 'design', 'diy_and_crafts', 'education', 'electronics',
  'entertainment', 'event_planning', 'finance', 'food_and_drinks', 'gardening', 'health', 'home_decor', 'mens_fashion',
  'parenting', 'quotes', 'sport', 'travel', 'vehicles', 'wedding', 'womens_fashion',
] as const;
export type Interest = (typeof INTERESTS)[number];

/** The only scope Elias asks for: the Trends endpoint lists user_accounts:read, and nothing else is needed. */
export const OAUTH_SCOPE = 'user_accounts:read';

// One trend type a cycle: "growing" is upward growth in search volume over the
// last quarter, the closest to "what is moving". One call per interest
export const CYCLE_TREND_TYPES: readonly TrendType[] = ['growing'];

// The minimum signal: a keyword must have grown at least this much month over
// month, and its latest weekly volume be at least this share of its own peak
// (0-100), to weigh on a card. Below either, the card gets no Pinterest signal
export const MIN_GROWTH_MOM_PCT = 25;
export const MIN_RELATIVE_VOLUME = 20;
/** Month-over-month growth that earns the full score of 1 */
export const FULL_SCORE_GROWTH_PCT = 200;

/** When the cycle refreshes the access token itself; the weekly job uses a wider margin */
export const CYCLE_REFRESH_DAYS_LEFT = 5;
export const JOB_REFRESH_DAYS_LEFT = 10;

const DEFAULT_REGION = 'US';

/** How a card names a region, in Indonesian; never Indonesia, which the API doesn't serve. */
const REGION_NAMES: Record<string, string> = {
  US: 'Amerika Serikat', CA: 'Kanada', DE: 'Jerman', FR: 'Prancis', ES: 'Spanyol', IT: 'Italia', 'GB+IE': 'Inggris dan Irlandia',
  BR: 'Brasil', MX: 'Meksiko', 'AU+NZ': 'Australia dan Selandia Baru', MY: 'Malaysia', PH: 'Filipina', TH: 'Thailand',
  TR: 'Turki', KR: 'Korea Selatan',
};

export const regionName = (region: string) => REGION_NAMES[region] ?? `wilayah ${region}`;
// Below the Trial access limit of 1,000 trends_read requests a day per app
const DEFAULT_DAILY_REQUEST_CAP = 800;
const DEFAULT_RPS = 2;

export type PinterestConfig = {
  /** SOURCE_PINTEREST_ENABLED === "true" */
  enabled: boolean;
  /** PINTEREST_KEYWORDS_IN_CARDS === "true" */
  keywordsInCards: boolean;
  appId: string | null;
  appSecret: string | null;
  redirectUri: string | null;
  encryptionKey: string | null;
  region: string;
  /** Whether the region is in SUPPORTED_REGIONS; the cycle never calls an unlisted one */
  regionSupported: boolean;
  /** "Amerika Serikat": how cards name the region */
  regionName: string;
  trendTypes: readonly TrendType[];
  dailyRequestCap: number;
  rps: number;
  /** The minimum signal and the scoring (MIN_GROWTH_MOM_PCT, MIN_RELATIVE_VOLUME, FULL_SCORE_GROWTH_PCT) */
  minGrowthMomPct: number;
  minRelativeVolume: number;
  fullScoreGrowthPct: number;
  /** What keeps the source from running: setting names and reasons, never a value */
  problems: string[];
};

type Env = Record<string, string | undefined>;

const text = (value: string | undefined) => (value && value.trim() ? value.trim() : null);

function positive(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** Reads the settings once per caller. Never throws and never returns a reason that holds a value. */
export function readPinterestConfig(env: Env): PinterestConfig {
  const region = (text(env.PINTEREST_REGION) ?? DEFAULT_REGION).toUpperCase();
  const config: PinterestConfig = {
    enabled: env.SOURCE_PINTEREST_ENABLED === 'true',
    keywordsInCards: env.PINTEREST_KEYWORDS_IN_CARDS === 'true',
    appId: text(env.PINTEREST_APP_ID),
    appSecret: text(env.PINTEREST_APP_SECRET),
    redirectUri: text(env.PINTEREST_REDIRECT_URI),
    encryptionKey: text(env.PINTEREST_TOKEN_ENCRYPTION_KEY),
    region,
    regionSupported: (SUPPORTED_REGIONS as readonly string[]).includes(region),
    regionName: regionName(region),
    trendTypes: CYCLE_TREND_TYPES,
    dailyRequestCap: Math.floor(positive(env.PINTEREST_DAILY_REQUEST_CAP, DEFAULT_DAILY_REQUEST_CAP)),
    rps: positive(env.PINTEREST_RPS, DEFAULT_RPS),
    minGrowthMomPct: MIN_GROWTH_MOM_PCT,
    minRelativeVolume: MIN_RELATIVE_VOLUME,
    fullScoreGrowthPct: FULL_SCORE_GROWTH_PCT,
    problems: [],
  };
  for (const [name, value] of [
    ['PINTEREST_APP_ID', config.appId],
    ['PINTEREST_APP_SECRET', config.appSecret],
    ['PINTEREST_TOKEN_ENCRYPTION_KEY', config.encryptionKey],
  ] as const) {
    if (!value) config.problems.push(`${name} is not set`);
  }
  if (!config.regionSupported) config.problems.push(`PINTEREST_REGION ${region} is not a supported Trends region (API v5.32.0)`);
  return config;
}

/** Whether trends store and show a Pinterest sentence; the privacy policy's section 6 follows it */
export const pinterestKeywordsInCards = () => process.env.PINTEREST_KEYWORDS_IN_CARDS === 'true';
