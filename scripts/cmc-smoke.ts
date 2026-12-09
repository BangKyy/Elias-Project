// CoinMarketCap smoke test, run ONLY by the human on their own machine with
// their own key (docs/runbooks/cmc-enable.md). Three live calls:
//   a. GET /v3/cryptocurrency/listings/latest?limit=5&convert=USD with the key
//   b. GET /v1/cryptocurrency/trending/latest?limit=1 with the key
//      (expected on Basic: HTTP 403, error_code 1006; Elias never uses trending)
//   c. the listings call with no key (expected: HTTP 401)
// For each it prints the HTTP status, error_code and its TYPE, and
// status.credit_count; for (a) also the FIELD NAMES on the first asset and on
// its first quote entry, whether quote is an array, and whether any percent
// change is null. Never a value, a body, a header or the key. Its output is
// INPUT A of the CoinMarketCap prompt. Refuses in production, in CI, and
// without CMC_API_KEY. Claude Code never runs this.
// `npm run cmc:smoke`

import { pathToFileURL } from 'node:url';
import { listingsUrl } from '../src/lib/sources/cmc/adapter.ts';
import { readCmcConfig } from '../src/lib/sources/cmc/config.ts';

/** Why this script must not run here, or null */
export function smokeRefusal(env: Record<string, string | undefined>): string | null {
  if (env.NODE_ENV === 'production') return 'refused: NODE_ENV=production';
  if (env.CI || env.GITHUB_ACTIONS) return 'refused: CI detected';
  if (!env.CMC_API_KEY?.trim()) return 'refused: CMC_API_KEY is empty (set it in .env.local, never in chat)';
  return null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const typeOf = (value: unknown) => (value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value);

/** The printable facts of one answer: names and types only */
export function describe(label: string, status: number, body: unknown, withShape: boolean): string[] {
  const envelope = isRecord(body) && isRecord(body.status) ? body.status : {};
  const lines = [
    `${label}`,
    `  HTTP status: ${status}`,
    `  status.error_code: ${'error_code' in envelope ? `${String(envelope.error_code)} (type ${typeOf(envelope.error_code)})` : 'absent'}`,
    `  status.credit_count: ${'credit_count' in envelope ? `${String(envelope.credit_count)} (type ${typeOf(envelope.credit_count)})` : 'absent'}`,
    `  status field names: ${Object.keys(envelope).sort().join(', ') || 'none'}`,
  ];
  if (!withShape) return lines;
  const data = isRecord(body) ? body.data : undefined;
  lines.push(`  data type: ${typeOf(data)}${Array.isArray(data) ? `, ${data.length} entries` : ''}`);
  const first = Array.isArray(data) && isRecord(data[0]) ? data[0] : null;
  if (!first) return [...lines, '  first asset: none'];
  lines.push(`  first asset field names: ${Object.keys(first).sort().join(', ')}`);
  lines.push(`  first asset field types: ${['id', 'name', 'slug', 'cmc_rank'].map((key) => `${key}=${key in first ? typeOf(first[key]) : 'absent'}`).join(', ')}`);
  const quote = first.quote;
  lines.push(`  quote is an array: ${Array.isArray(quote) ? `yes, ${quote.length} entries` : `no (type ${typeOf(quote)})`}`);
  const entry = Array.isArray(quote) ? quote[0] : isRecord(quote) ? Object.values(quote)[0] : undefined;
  lines.push(`  first quote entry field names: ${isRecord(entry) ? Object.keys(entry).sort().join(', ') : 'none'}`);
  const changes = (data as unknown[]).flatMap((asset) => {
    if (!isRecord(asset)) return [];
    const entries = Array.isArray(asset.quote) ? asset.quote : isRecord(asset.quote) ? Object.values(asset.quote) : [];
    return entries.flatMap((item) => (isRecord(item) ? [item.percent_change_24h, item.percent_change_7d] : []));
  });
  lines.push(`  any percent change null: ${changes.some((value) => value === null) ? 'yes' : 'no'} (${changes.length} read)`);
  lines.push(`  percent change types: ${[...new Set(changes.map(typeOf))].join(', ') || 'none'}`);
  return lines;
}

async function call(url: string, key: string | null): Promise<{ status: number; body: unknown }> {
  const headers: Record<string, string> = { accept: 'application/json' };
  if (key) headers['X-CMC_PRO_API_KEY'] = key;
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
  return { status: response.status, body: await response.json().catch(() => undefined) };
}

async function main() {
  const refusal = smokeRefusal(process.env);
  if (refusal) {
    console.error(refusal);
    process.exit(1);
  }
  const key = process.env.CMC_API_KEY!.trim();
  const config = readCmcConfig(process.env);
  const listings = listingsUrl(config, 5);
  const trending = `${config.base}/v1/cryptocurrency/trending/latest?limit=1`;
  const out: string[] = [`CoinMarketCap smoke test, ${new Date().toISOString()}`];
  const a = await call(listings, key);
  out.push(...describe('a. listings/latest, limit=5, convert=USD, with the key', a.status, a.body, true));
  await new Promise((resolve) => setTimeout(resolve, 2500));
  const b = await call(trending, key);
  out.push(...describe('b. trending/latest, limit=1, with the key (expected 403, error_code 1006)', b.status, b.body, false));
  await new Promise((resolve) => setTimeout(resolve, 2500));
  const c = await call(listings, null);
  out.push(...describe('c. listings/latest with no key (expected 401)', c.status, c.body, false));
  console.log(out.join('\n'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`CoinMarketCap smoke test failed: ${error instanceof Error ? error.name : 'unknown error'}`);
    process.exit(1);
  });
}
