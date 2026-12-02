// OpenAlex check (docs/MVP.md, OpenAlex): run by a person, once, with a real
// key in .env.local; never in CI and never by an automated session. Exactly
// three calls: /rate-limit, one /works count, and the same count with an
// Indonesia-affiliated author. Prints statuses, the budget figures, the names
// of the X-RateLimit-* headers, the works answer's top-level keys and
// meta.count. Never the key, the Authorization header or a full URL. Writes
// nothing.
// `npm run openalex:check`

import { pathToFileURL } from 'node:url';
import { windowsFor } from '../src/lib/sources/openalex/adapter.ts';
import { readOpenAlexConfig } from '../src/lib/sources/openalex/config.ts';

const SAMPLE_QUERY = '"generative artificial intelligence"';

/** Why this run must not happen here, or null. */
export function refusal(env) {
  if (env.NODE_ENV === 'production') return 'NODE_ENV is production';
  if (env.CI || env.GITHUB_ACTIONS) return 'this looks like CI';
  if (!env.OPENALEX_API_KEY?.trim()) return 'OPENALEX_API_KEY is empty in .env.local';
  return null;
}

/** The three calls; `fetch` and `log` are injected so the test can count them. */
export async function check({ env, fetch, log = console.log, now = Date.now() }) {
  const config = readOpenAlexConfig(env);
  const headers = { Authorization: `Bearer ${config.key}`, accept: 'application/json' };
  const call = async (label, path, params) => {
    const response = await fetch(`${config.base}${path}${params ? `?${new URLSearchParams(params)}` : ''}`, { headers });
    const body = await response.json().catch(() => null);
    const limits = [...response.headers.keys()].filter((name) => name.toLowerCase().startsWith('x-ratelimit'));
    log(`${label}: HTTP ${response.status}; X-RateLimit headers: ${limits.join(', ') || 'none'}; retry-after: ${response.headers.has('retry-after') ? 'present' : 'absent'}`);
    return { status: response.status, body };
  };

  const budget = await call('/rate-limit', '/rate-limit');
  const limit = budget.body?.rate_limit ?? {};
  log(`  top-level keys: ${Object.keys(budget.body ?? {}).join(', ')}; rate_limit keys: ${Object.keys(limit).join(', ')}`);
  log(`  daily_budget_usd ${JSON.stringify(limit.daily_budget_usd)}, daily_remaining_usd ${JSON.stringify(limit.daily_remaining_usd)}, endpoint_costs_usd ${JSON.stringify(limit.endpoint_costs_usd)}`);
  if (budget.status !== 200) log(`  error body keys: ${Object.keys(budget.body ?? {}).join(', ')}`);

  const { w0 } = windowsFor(now);
  const filter = `from_publication_date:${w0.from},to_publication_date:${w0.to}`;
  for (const [label, f] of [['/works (global)', filter], ['/works (authorships.countries:ID)', `${filter},authorships.countries:ID`]]) {
    const works = await call(label, '/works', { search: SAMPLE_QUERY, filter: f, per_page: '1', select: 'id' });
    log(`  top-level keys: ${Object.keys(works.body ?? {}).join(', ')}; meta.count: ${JSON.stringify(works.body?.meta?.count)}`);
  }
  log(`Sample: ${SAMPLE_QUERY}, ${w0.from} to ${w0.to}. Run /rate-limit again afterwards to see what two counts cost.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const refused = refusal(process.env);
  if (refused) {
    console.error(`Not running: ${refused}.`);
    process.exit(1);
  }
  check({ env: process.env, fetch }).catch((error) => {
    console.error(`OpenAlex check failed: ${error instanceof Error ? error.name : 'unknown error'}`);
    process.exit(1);
  });
}
