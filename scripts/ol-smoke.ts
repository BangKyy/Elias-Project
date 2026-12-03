// Open Library smoke test (docs/MVP.md, Open Library): run by a person, or
// once by the build session, against the real API; never in production, CI or
// a test. At most 9 requests, at least a second apart, each naming Elias in
// its User-Agent. Prints only HTTP statuses, the answer's top-level keys, the
// totals (numFound or num_found, numFoundExact) and one verdict per check.
// Never a key, title, author or any other text of a work. Writes nothing.
// `npm run openlibrary:smoke`

import { pathToFileURL } from 'node:url';
import { readOpenLibraryConfig } from '../src/lib/sources/openlibrary/config.ts';

type Env = Record<string, string | undefined>;
type Log = (line: string) => void;
type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Why this run must not happen here, or null. */
export function refusal(env: Env): string | null {
  if (env.NODE_ENV === 'production') return 'NODE_ENV is production';
  if (env.CI || env.GITHUB_ACTIONS || env.VERCEL_ENV) return 'this looks like CI or a deployment';
  return null;
}

type Answer = { status: number; json: boolean; keys: string[]; total: number | null; exact: boolean | null };

export const CHECKS = {
  a: 'batik',
  b: '(batik) AND language:ind',
  c: '(harry potter) AND trending_z_score:{1 TO *]',
  d: '(harry potter) AND trending_score_hourly_sum:[1 TO *]',
  e: '(harry potter) AND trending_z_score:{1 TO *] AND NOT trending_score_hourly_sum:[1 TO *]',
  f: '(batik AND language:ind',
  g: '(batik) AND language:may',
  h: '(batik) AND elias_unknown_field:[1 TO *]',
} as const;

const SPACING_MS = 1100;

/** The checks, in order; `fetch`, `sleep` and `log` are injected so the test can count calls and read the output. */
export async function smoke({ env, fetch, log = console.log, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)) }: { env: Env; fetch: Fetch; log?: Log; sleep?: (ms: number) => Promise<void> }) {
  const config = readOpenLibraryConfig(env);
  let first = true;
  const ask = async (label: string, q: string): Promise<Answer> => {
    if (!first) await sleep(SPACING_MS);
    first = false;
    const response = await fetch(`${config.base}/search.json?${new URLSearchParams({ q, limit: '1', fields: 'key' })}`, {
      headers: { 'User-Agent': config.userAgent, accept: 'application/json' },
    });
    const text = await response.text();
    let body: Record<string, unknown> | null = null;
    try {
      body = JSON.parse(text);
    } catch {
      body = null;
    }
    const raw = body?.numFound ?? body?.num_found;
    const answer: Answer = {
      status: response.status,
      json: body !== null && typeof body === 'object',
      keys: body && typeof body === 'object' ? Object.keys(body) : [],
      total: Number.isInteger(raw) ? (raw as number) : null,
      exact: typeof body?.numFoundExact === 'boolean' ? (body.numFoundExact as boolean) : null,
    };
    // Statuses, key names and totals only: never the docs, a key value or a title
    log(
      `${label}: HTTP ${answer.status}; JSON ${answer.json ? 'yes' : 'no'}; top-level keys: ${answer.keys.join(', ') || 'none'}; ` +
        `numFound ${JSON.stringify(body?.numFound ?? null)}, num_found ${JSON.stringify(body?.num_found ?? null)}, numFoundExact ${JSON.stringify(body?.numFoundExact ?? null)}`,
    );
    return answer;
  };
  const verdict = (line: string) => log(`  -> ${line}`);

  const a = await ask('a. q=batik', CHECKS.a);
  verdict(a.status === 200 && a.total !== null ? `accepted, numeric total ${a.total}` : 'NOT accepted or no numeric total');
  const b = await ask('b. language:ind', CHECKS.b);
  verdict(b.total !== null && a.total !== null ? (b.total <= a.total ? `accepted, ${b.total} <= ${a.total}` : `UNEXPECTED: ${b.total} > ${a.total}`) : 'no numeric total');
  const c = await ask('c. trending_z_score', CHECKS.c);
  verdict(c.total ? `rising total ${c.total} > 0` : 'TODO(verify): 0 or no total, probably a silent field failure');
  const d = await ask('d. trending_score_hourly_sum', CHECKS.d);
  verdict(d.total ? `active total ${d.total} > 0` : 'TODO(verify): 0 or no total, probably a silent field failure');
  const e = await ask('e. rising AND NOT active', CHECKS.e);
  verdict(e.total === 0 ? 'rising works are a subset of active works for this topic' : `NOT a subset here (${e.total ?? 'no total'} rising works are not active)`);
  const f = await ask('f. malformed query', CHECKS.f);
  verdict(`a malformed query answers HTTP ${f.status}, ${f.json ? 'JSON' : 'not JSON'}${f.total !== null ? `, total ${f.total}` : ''}`);
  const g = await ask('g. language:may', CHECKS.g);
  verdict(`language:may ${g.total ?? 'no total'} against language:ind ${b.total ?? 'no total'}`);
  const h = await ask('h. unknown field', CHECKS.h);
  verdict(h.status >= 400 ? `an unknown field fails loudly (HTTP ${h.status})` : `an unknown field fails silently (HTTP ${h.status}, total ${h.total ?? 'none'})`);
  return { a, b, c, d, e, f, g, h };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const why = refusal(process.env);
  if (why) {
    console.error(`Open Library smoke test refused: ${why}`);
    process.exit(1);
  }
  smoke({ env: process.env, fetch }).catch((error) => {
    console.error(`Open Library smoke test failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exit(1);
  });
}
