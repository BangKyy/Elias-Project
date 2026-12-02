// Hacker News check (docs/MVP.md, Hacker News): live calls run by hand on a
// local machine, never in CI. Prints what the parser relies on, never a story
// title or any text: the HTTP status, how many ids /topstories.json returns,
// the field names and types of its first items, whether a numericFilters
// list behaves as AND, how exhaustiveNbHits behaves, and how many front-page
// titles each watchlist topic matches. Writes nothing.
// `npm run hn:check`

import { pathToFileURL } from 'node:url';
import { fetchTopicCount } from '../src/lib/sources/hn/adapter.ts';
import { matchingStories } from '../src/lib/sources/hn/compose.ts';
import { readHnConfig } from '../src/lib/sources/hn/config.ts';
import { HN_TOPICS } from '../src/lib/sources/hn/watchlist.ts';

/** Why this run must not happen here, or null. */
export function refusal(env) {
  if (env.NODE_ENV === 'production') return 'NODE_ENV is production';
  if (env.CI || env.GITHUB_ACTIONS) return 'this looks like CI';
  return null;
}

async function main() {
  const refused = refusal(process.env);
  if (refused) throw new Error(`Not running: ${refused}.`);
  const config = readHnConfig(process.env);
  const get = async (url) => {
    const response = await fetch(url, { headers: { 'User-Agent': config.userAgent, accept: 'application/json' } });
    return { status: response.status, body: await response.json().catch(() => undefined) };
  };

  const top = await get(`${config.firebaseBase}/topstories.json`);
  console.log(`/topstories.json: HTTP ${top.status}, ${Array.isArray(top.body) ? top.body.length : 'not a list of'} ids`);
  const ids = (top.body ?? []).slice(0, config.topLimit);
  const types = {};
  const fields = new Set();
  let nulls = 0;
  for (const [i, id] of ids.entries()) {
    const item = (await get(`${config.firebaseBase}/item/${id}.json`)).body;
    if (item === null) nulls++;
    else {
      types[item.type] = (types[item.type] ?? 0) + 1;
      if (i < 3) for (const [key, value] of Object.entries(item)) fields.add(`${key}:${Array.isArray(value) ? 'array' : typeof value}`);
    }
  }
  console.log(`First ${ids.length} items by type: ${JSON.stringify(types)}; null items: ${nulls}`);
  console.log(`Fields on the first 3 items: ${[...fields].join(', ')}`);

  // numericFilters: does adding a points floor shrink the count (AND), and is the count exhaustive?
  const now = Math.floor(Date.now() / 1000);
  const week = `created_at_i>${now - 7 * 86_400},created_at_i<=${now}`;
  const search = (filters) => get(`${config.algoliaBase}/search_by_date?${new URLSearchParams({ query: 'OpenAI', tags: 'story', numericFilters: filters, hitsPerPage: '1' })}`);
  const all = await search(week);
  const floored = await search(`${week},points>=${config.minPoints}`);
  console.log(`\nAlgolia: HTTP ${all.status}, top-level keys: ${Object.keys(all.body ?? {}).join(', ')}`);
  console.log(`"OpenAI", last 7 days: ${all.body?.nbHits} stories (exhaustiveNbHits ${JSON.stringify(all.body?.exhaustiveNbHits)}); with points>=${config.minPoints}: ${floored.body?.nbHits} (exhaustiveNbHits ${JSON.stringify(floored.body?.exhaustiveNbHits)})`);
  console.log(`A comma list behaves as AND: ${floored.body?.nbHits <= all.body?.nbHits ? 'yes (the floor can only shrink it)' : 'NO'}`);

  // The watchlist against the live front page and counts: numbers only
  const stories = [];
  for (const [i, id] of ids.entries()) {
    const item = (await get(`${config.firebaseBase}/item/${id}.json`)).body;
    if (item?.type === 'story' && typeof item.title === 'string') stories.push({ rank: i + 1, story_id: item.id, title: item.title, score: item.score ?? 0, comments: item.descendants ?? 0 });
  }
  console.log('\nWatchlist:');
  for (const topic of HN_TOPICS) {
    const count = await fetchTopicCount(topic, { config, fetch, now: Date.now() });
    const front = matchingStories(topic, stories);
    console.log(`  ${topic.id}: ${front.length} front-page match(es)${front[0] ? ` (best rank ${front[0].rank})` : ''}; last 7 days ${count.recent}, the 7 before ${count.previous}${count.exhaustive ? '' : ' (not exhaustive)'}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`Hacker News check failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    process.exit(1);
  });
}
