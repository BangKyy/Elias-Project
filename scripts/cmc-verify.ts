// Read-only checks on cmc_derived (docs/runbooks/cmc-enable.md): forbidden
// columns absent, at least one snapshot, the newest snapshot's age against
// CMC_SNAPSHOT_MAX_AGE_DAYS, the newest seven runs, and this month's credits
// against CMC_MONTHLY_CREDIT_CAP. Prints pass or fail and counts only. Never
// calls CoinMarketCap. `npm run cmc:verify [-- --environment actions|local]`

import { pathToFileURL } from 'node:url';
import { monthStart, wibDate } from '../src/lib/sources/cmc/adapter.ts';
import { readCmcConfig, type CmcEnvironment } from '../src/lib/sources/cmc/config.ts';

/** Column names that must never exist in cmc_derived */
export const FORBIDDEN_COLUMN = /(price|market_cap|marketcap|volume|supply|tag|platform|symbol|idr|eur|btc_|eth_|quote|convert)/i;

export type VerifyInput = {
  columns: string[];
  snapshotDays: number;
  snapshotRows: number;
  newestDate: string | null;
  runs: { environment: string; started_at: string; status: string; credit_count: number; assets_stored: number }[];
  monthCredits: number;
};

const DAY = 86_400_000;

/** The checks as printable lines, and whether every one passed */
export function verifyChecks(input: VerifyInput, { today, maxAgeDays, cap }: { today: string; maxAgeDays: number; cap: number }): { lines: string[]; ok: boolean } {
  const lines: string[] = [];
  let ok = true;
  const check = (pass: boolean, text: string) => {
    ok &&= pass;
    lines.push(`${pass ? 'PASS' : 'FAIL'}  ${text}`);
  };
  const forbidden = input.columns.filter((column) => FORBIDDEN_COLUMN.test(column.split('.').pop() ?? ''));
  check(forbidden.length === 0, `forbidden columns absent (${input.columns.length} columns checked, ${forbidden.length} forbidden${forbidden.length ? `: ${forbidden.join(', ')}` : ''})`);
  check(input.snapshotDays > 0, `at least one snapshot (${input.snapshotDays} days, ${input.snapshotRows} rows)`);
  const age = input.newestDate ? Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${input.newestDate}T00:00:00Z`)) / DAY) : null;
  check(age !== null && age <= maxAgeDays, `newest snapshot ${age === null ? 'missing' : `${age} days old`} (limit ${maxAgeDays})`);
  lines.push(`INFO  last ${input.runs.length} runs: ${input.runs.map((run) => `${run.started_at.slice(0, 10)} ${run.environment} ${run.status} credits=${run.credit_count} assets=${run.assets_stored}`).join(' | ') || 'none'}`);
  check(input.monthCredits < cap, `credits this month ${input.monthCredits} of ${cap} (${Math.round((input.monthCredits / cap) * 100)}%)`);
  return { lines, ok };
}

async function main() {
  const at = process.argv.indexOf('--environment');
  const environment = (at > 0 ? process.argv[at + 1] : 'actions') as CmcEnvironment;
  const config = readCmcConfig(process.env);
  const { supabaseStore } = await import('./cmc-job.mjs');
  const store = await supabaseStore(process.env);
  const now = new Date();
  const input = (await store.verify(environment, monthStart(now))) as VerifyInput;
  const { lines, ok } = verifyChecks(input, { today: wibDate(now), maxAgeDays: config.snapshotMaxAgeDays, cap: config.monthlyCreditCap });
  console.log(lines.join('\n'));
  process.exit(ok ? 0 : 1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`CoinMarketCap verify failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exit(1);
  });
}
