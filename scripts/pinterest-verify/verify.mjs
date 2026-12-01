// Pinterest Trial access spike, step 2: the verification calls. Reads the
// token from ./.token.local.json itself, makes at most 40 Trends requests at
// least 1.1 s apart, stops at the first 401 or 429, and prints a summary per
// call: path and query (no headers), status, error code and message, field
// names, item count, up to 3 keywords and rate-limit headers. No raw body or
// time series is written anywhere; the summary goes to ./last-run.local.json
// (gitignored) for the report. `npm run pinterest-verify:run`

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ensureGitIgnored, runVerification, TOKEN_FILE } from './lib.mjs';

// From the official OpenAPI description v5.32.0 (TrendsL1Interest): beauty,
// food and drinks, and women's fashion (there is no single "fashion" value)
export const INTERESTS = ['beauty', 'food_and_drinks', 'womens_fashion'];
export const RESULTS_FILE = join(import.meta.dirname, 'last-run.local.json');

export async function verify({ tokenFile = TOKEN_FILE, resultsFile = RESULTS_FILE, fetch: fetchImpl = fetch, sleep, log = console.log, ensureIgnored = () => ensureGitIgnored(resultsFile) } = {}) {
  if (!existsSync(tokenFile)) throw new Error('no token file: run npm run pinterest-verify:oauth first');
  let accessToken;
  try {
    accessToken = JSON.parse(readFileSync(tokenFile, 'utf8')).access_token;
  } catch {
    throw new Error('the token file could not be read as JSON');
  }
  if (typeof accessToken !== 'string' || !accessToken) throw new Error('the token file has no access_token');

  const run = await runVerification({ accessToken, fetch: fetchImpl, sleep, interests: INTERESTS });
  const summary = { ranAt: new Date().toISOString(), requests: run.requests, stopped: run.stopped, results: run.results };
  ensureIgnored();
  writeFileSync(resultsFile, `${JSON.stringify(summary, null, 2)}\n`);
  log(JSON.stringify(summary, null, 2));
  return summary;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  verify().catch((error) => {
    console.error(`Failure: ${error.message}`);
    process.exit(1);
  });
}
