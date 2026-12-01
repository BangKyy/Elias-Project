// Pinterest dry run (docs/pinterest-runbook.md): today's stored cards weighed
// against live Trends data exactly as the cycle would, in memory only. Reads
// the cards and the token; writes nothing, and prints which cards a keyword
// would weigh, with the sentence a card would get. One call per interest the
// cards need, under the same cap and spacing as the cycle.
// `npm run pinterest:dry-run [-- 2026-11-30]`

import { pathToFileURL } from 'node:url';
import { collectPinterestSignals, composePinterestLine, createRequestCounter } from '../src/lib/sources/pinterest/adapter.ts';
import { ensureValidAccessToken, refreshTokens, safeReason, supabaseTokenStore } from '../src/lib/sources/pinterest/auth.ts';
import { CYCLE_REFRESH_DAYS_LEFT, readPinterestConfig } from '../src/lib/sources/pinterest/config.ts';
import { PINTEREST_INTERESTS } from '../src/lib/sources/pinterest/interestMap.ts';

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());

async function main() {
  const date = process.argv[2] ?? today();
  // The dry run is asked for by hand, so it runs with the source on whatever the flag says
  const config = readPinterestConfig({ ...process.env, SOURCE_PINTEREST_ENABLED: 'true' });
  const { createClient } = await import('@supabase/supabase-js');
  const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: cards, error } = await admin.from('insights').select('id, signal, tags, brand_categories, verdict').eq('cycle_date', date).order('position');
  if (error) throw new Error(`reading the cards failed (${error.code})`);
  if (!cards.length) return console.log(`No cards stored for ${date}.`);

  const store = supabaseTokenStore(admin.rpc.bind(admin));
  const signals = await collectPinterestSignals(
    cards.map((card) => ({ tags: card.tags, brandCategories: card.brand_categories ?? [] })),
    {
      config,
      interestMap: PINTEREST_INTERESTS,
      fetch,
      counter: createRequestCounter(config.dailyRequestCap),
      deployed: false,
      live: false,
      log: console,
      onAuthFailure: async (reason) => console.error(`Auth failure: ${reason}`),
      getAccessToken: () =>
        ensureValidAccessToken({
          store,
          key: config.encryptionKey ?? '',
          minDaysLeft: CYCLE_REFRESH_DAYS_LEFT,
          alert: (reason) => console.error(reason),
          refresh: (refreshToken) => refreshTokens({ fetch, appId: config.appId ?? '', appSecret: config.appSecret ?? '', refreshToken }),
        }),
    },
  );

  console.log(`\n${date}: ${signals.size} of ${cards.length} cards would get a Pinterest ${config.regionName} weight`);
  cards.forEach((card, i) => {
    const signal = signals.get(i);
    const mapped = (card.brand_categories ?? []).some((category) => PINTEREST_INTERESTS[category]);
    console.log(`\n${i + 1}. [${card.verdict}] ${card.signal.slice(0, 90)}`);
    console.log(`   tags: ${card.tags.join(', ')} | categories: ${(card.brand_categories ?? []).join(', ') || 'none'}${mapped ? '' : ' (no Pinterest interest)'}`);
    if (signal) console.log(`   weight ${signal.score} → ${composePinterestLine(signal, config.regionName)}`);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`Dry run failed: ${safeReason(error)}`);
    process.exit(1);
  });
}
