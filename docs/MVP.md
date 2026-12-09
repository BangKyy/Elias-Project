# Elias v1 — MVP breakdown

Working checklist derived from the PRD (CLAUDE.md). Each MVP is built and
reviewed on its own before the next one starts. Signup, login and onboarding
already exist and are out of scope here.

Sequencing follows PRD Ch. 6 / Ch. 12: Phase 0 builds every page as a
click-through prototype against mock data; live data and the pipeline come
only after design-lead and supervisor sign-off.

## MVP 0 — Design system and app shell

- [x] Tokens for verdicts and Arsip statuses (icon + colour, never colour alone — AR-2)
- [x] Type scale additions for the app pages (`text-2xl`, `text-display-sm`)
- [x] App header with the real navigation: Beranda, Arsip, Chat, Profil (V1: wordmark only, no avatar)
- [x] App shell with entrance animation and the shared footer

## MVP 1 — Beranda (Home) · Phase 0 · BR-1 to BR-5

- [x] Route `/` open to guests and signed-in users; `/dashboard` placeholder removed
- [x] Bounded feed per generation cycle, no live stream (BR-1)
- [x] Beranda shows the last 5 days of stored cycles, newest day first with day headings, 10 cards per numbered page (`/?halaman=N`, same Pagination as Arsip) — paging never refetches
- [x] Insight card, minimum anatomy: signal, source, role-flavoured recommendation (BR-2)
- [x] Verdict on every card, including "Lewati" — recommending against action (Ch. 1, Ch. 4)
- [x] Archetype line changes only the recommended action, never Elias's register (V4)
- [x] Save to Arsip with source, tags, date pre-filled; no reload needed (BR-3)
- [x] Guest render: Tier-1 sources only, generic, no role/archetype, visible profile prompt (BR-4)
- [x] Quiet-day state — no significant signal, nothing sent (V6); prototype switch `/?siklus=sepi`
- [x] No TikTok/Instagram coverage implied anywhere (BR-5)
- [ ] Full card field list — blocked on Open Question 2.7

## MVP 2 — Arsip (Archive) · Phase 0 · AR-1 to AR-8

- [x] Route `/arsip`, open to guests; reads the same store Beranda writes to
- [x] Archive scoped per owner (guest / each account) on the device; no guest→account migration (2.6 open)
- [x] Only queryable sources; TikTok/Instagram shown disabled as "belum tersedia" (AR-1)
- [x] Three statuses, inline editing, shape/icon + colour badges (AR-2)
- [x] Priority as a separate control, account-gated; guests get a signup prompt (AR-3, AR-4)
- [x] Filters (status, category, source, saved-date range, priority) with AND logic; four sort orders (AR-5)
- [x] Search over title, tags, notes; inline notes; remove with confirm
- [x] Numbered pagination with "Menampilkan X–Y dari Z tren" (AR-6) — 6 per page until 2.14 is answered
- [x] Empty / no-results states in the Ch. 4 tone (AR-7)
- [x] Guest state persists per device (AR-8); prototype sample data via `/arsip?contoh=1`
- [ ] Move account holders' archive to the database (with MVP 4)

## MVP 3 — Profile · Phase 0 · PR-1 to PR-6

Route `/profil` (signed-in only), one page of blocks that each save on their own.
Onboarding and `/profil` share the option lists (`src/lib/profileOptions.ts`),
the goal / Always On pickers and the location field, so the answers stay interchangeable.

- [x] One flow over two objects: "Data Diri" (personal layer) and "Brand" (brand layer) blocks (PR-1)
- [x] Goals multi-select with exactly one primary (PR-2)
- [ ] Location required only once "Local" is checked, validated live (PR-3) — today a location is always required (onboarding made the same call); confirm against the PRD
- [x] 12 archetypes with inline descriptions (PR-4) — final copy blocked on 2.12
- [x] Always On defaults to "hanya saat ada hal signifikan" (PR-5)
- [x] No competitor field, no tone/language selector (PR-6)
- [x] Read + update: name, role, account type, category, target market, archetype, location / local focus, goals, morning email time, Always On
- [x] Email change through Supabase's confirmation link; pending address shown until confirmed
- [x] Password change, checked against the current password first; social-only accounts can set one
- [x] Log out through the header's "Keluar" (desktop and mobile menu)
- [x] Delete account (`DELETE /api/account`, type "HAPUS" to confirm): auth user → profile and `elias_usage` cascade, cached Elias answers and this device's archive cleared
- [x] Elias analyses re-run after a brand edit: the cache key now includes the brand's answers (`v3_` keys)

### Profile backlog

High priority
- [ ] Test the email change end to end: `/auth/callback` must be in Supabase Auth → Redirect URLs, and with "Secure email change" on, both addresses must confirm
- [ ] Production needs `SUPABASE_SECRET_KEY` for account deletion; without it the route answers 503
- [ ] With "Secure password change" on, Supabase asks for a reauthentication code: add the OTP step instead of only showing the error
- [ ] Archive copies on other devices survive account deletion until the archive moves to the database (MVP 4)
- [x] Re-point the brand block at `brand_profile` once MVP 4 splits `profiles`: Brand and Tujuan save to `brand_profiles`, Data Diri and Email Pagi to `profiles`

Later
- [ ] Download my data (profile + archive as JSON)
- [ ] Pause the morning email without losing the chosen time (ED-2)
- [ ] Connected accounts (link or unlink Google etc.) once social sign-in is switched on
- [ ] Warn before leaving `/profil` with unsaved edits
- [ ] Avatar upload (Supabase Storage); V1 header stays wordmark-only

## MVP 4 — Data model · Phase 1 · DM-1 to DM-8

- [x] `user → workspace → brand_profile` in schema; workspace created silently at signup (`handle_new_user` creates profile, workspace and brand profile)
- [x] One brand profile per workspace, capped in app logic only (DM-2): no unique constraint, the app reads the oldest (`fetchBrandProfile`, `src/lib/brandProfiles.ts`)
- [x] Split today's `profiles` table into personal layer + brand layer
  - Personal (`profiles`): account type, name, role, referral answers, onboarding progress, morning email time and Always On (settings of the person receiving the email, ED-5)
  - Brand (`brand_profiles`): category, target market, archetype, location / local focus, goals
  - The finished-onboarding check is split too: personal fields stay a check on `profiles`, the brand half is the `profiles_check_onboarding_brand` trigger
- [x] Applied in this order on 23 Nov 2026: `20261123090000_split_profiles.sql` (new tables, backfill, old columns kept) → deploy of `d97701a` → `20261123100000_drop_profile_brand_columns.sql`. Checked after: the six brand columns are gone from `profiles`, every profile has a brand profile, no finished user has an incomplete brand. Both were run outside the Supabase MCP, so they may be missing from Supabase's migration history; check before any `supabase db push`
- [ ] All memory keyed to `brand_profile_id` (DM-4); `workspace_invite` reserved (DM-7)
  - [x] Elias cache keys carry the brand profile id (was the user id); `/api/elias/insight` checks the brand is the caller's with `ownsBrand`, and account deletion clears keys of both ids
  - [ ] Archive (with the move below) and chat history (MVP 7) keyed to it as they are built
- [ ] Saved trends move from device storage to the database for account holders
- [ ] Structural test: two brands, zero cross-brand hits at the query layer (DM-6)
  - DM-6 at the database: RLS on `workspaces` and `brand_profiles` checks ownership through the workspace, and `public.can_access_brand(brand_profile_id)` is the one check every brand-keyed table uses in its policies (chat tables included). Clients can't insert brands or move one to another workspace (only the answer columns are updatable). App reads also filter on the workspace owner, so they hold even through the admin client
  - Checked on 23 Nov 2026 by running every migration on an in-memory Postgres (PGlite) with two users: each reads and updates only their own brand, `can_access_brand` is false for the other's. Not yet a committed test the repo runs

## MVP 5 — Ingestion and synthesis · Phase 1

- [ ] Source adapters: YouTube Data API, GDELT, Google Trends behind a swappable adapter (DS-1)
  - [x] YouTube: all 12 charts Indonesia serves (general + 11 categories), 50 places each, with likes, comments, duration, upload date and tags (12 units/cycle, cached)
  - [x] YouTube searches per brand category (`src/lib/insights/youtubeSearch.ts`): 11 curated Indonesian queries, last 48h by views, non-Indonesian results dropped; 1,111 units/day, once per WIB day (reused from the snapshot on retries). Sports, Arts, Parenting off until better queries are found
  - [x] Topic groups counted in code (`src/lib/insights/topics.ts`) across every collected video: terms and title phrases shared by 3+ videos from 2+ channels, sent as a `<topics>` block citing member videos
  - The prompt gets the top 8 of each chart, top 4 of each search, each topic's members, then movers: max 150 videos
  - [x] GDELT: one `sourcecountry:indonesia` headline batch per cycle, through the same spacing/backoff (not yet seen returning articles: rate-limited or unreachable from the dev IP)
  - [x] newsdata.io (`src/lib/newsdata.ts`, 24 Nov 2026): GDELT's backup for the cycle's `<news>` headlines. Free plan: 200 credits/day, 1 credit per request of up to 10 articles, 60 requests per 15 minutes, and every article arrives 12 hours after publication (nothing older than 48h), so it backs up and never leads
    - Indonesian outlets in Indonesian (`country=id&language=id`), duplicates removed. Headlines: 2 requests per cycle run (`prioritydomain=top`, two sets of 5 brand-relevant categories; newest-first alone covered only 3 minutes), max 15, max 3 per outlet, cached 1h. Their `<news>` block says "published 12 to 48 hours ago" and each line carries its time; cards resting on them have source `news` ("Media Indonesia")
    - Credits: read from each answer's `X-API-Limit-Remaining` (the account's own count, the same for every instance, so no ledger). Elias stops once `NEWS_DAILY_CREDIT_CAP` (default 150) are spent; keyword lookups stop 20 earlier so the cycle keeps a reserve. The renewal time isn't documented, so a stop is rechecked every 3 hours. Rate limit → wait for `X-RateLimit-Reset`; a refused key or parameter → 1h pause
    - Env: `NEWSDATA_API_KEY` (optional; without it newsdata.io is skipped), `NEWS_DAILY_CREDIT_CAP`. Both set in Vercel Production on 24 Nov 2026 (the key as Sensitive); until then production ran without newsdata.io
  - [x] Google Trends (`src/lib/googleTrends.ts`): the public "Trending now" RSS for Indonesia (10 newest searches, ~2 hours, traffic level + 3 news links each); `google-trends-api` is unusable (its daily endpoint answers 404)
    - Captured at most once an hour on any Beranda visit and by the cycle, merged into `google_trends_snapshots` per term per WIB day (`src/lib/insights/searchTrends.ts`); kept 30 days by pg_cron `purge-old-google-trends`
    - The prompt gets up to 20 searches seen in the last 24h as `<search_trends>` (`G1`…), with traffic level, start time, "N hari berturut-turut" streak and news titles; evidence links to the term's Trends explore page
    - [ ] Capture hourly from a cron instead of visits (with the warm-up cron), so quiet hours aren't missed — on hold, see Hosting
  - Reddit removed as a source (23 Nov 2026): `src/lib/reddit.ts` deleted, no `<reddit>` block in the prompt. Reddit answered unauthenticated requests with 403/404 by 19 Nov, and its Data API terms for this use were never confirmed. `reddit` stays a `SourceId` (and allowed in `insights.source`) so cards and Arsip entries saved earlier still render; nothing new is tagged with it. Bringing it back means a registered OAuth app (`REDDIT_CLIENT_ID`, `REDDIT_CLIENT_SECRET`) and a terms check first
  - [x] Wikipedia (`src/lib/wikimedia.ts`): Wikimedia Pageviews "top" API for id.wikipedia, no key. Yesterday's UTC day (the day before while yesterday isn't published), human views only; main page, search, special and other non-article pages dropped, and so are bot-looking titles (domain endings like `.at`, single characters, bare numbers or symbols); top 20 kept, cached until the next UTC day
    - The prompt gets them as `<wikipedia>` (`W1`…) with Wikimedia's rank and views; a Wikipedia-only trend is "watch" at most and no reason is given from a title alone. Cards resting mainly on it are Wikipedia cards (Tier 1)
    - [x] `20261119090000_insight_wikipedia_source.sql` applied 19 Nov 2026 (`wikipedia` allowed in `insights.source`); the store's Google Trends fallback stays for databases without it
  - [x] Local news and industry media (`src/lib/newsFeeds.ts`): 10 RSS feeds aggregated in code, each fetched in parallel (8 s timeout), cached 1h, skipped on failure
    - Local (last 24h, max 15, one outlet at a time): Antara, CNN Indonesia, detikNews, CNBC Indonesia, Republika, Tempo. Industry (last 48h, max 12): Marketeers, MIX Marcomm and SWA through a Google News `site:` feed (no direct feed for non-browsers), CNBC Indonesia Tech and Lifestyle, DailySocial
    - No usable feed on 6 Nov 2026: Kompas, Liputan6, Kumparan, Suara, IDN Times, Kontan, Bisnis
    - The prompt gets `<local_news>` (`L1`…) and `<industry_news>` (`M1`…); news alone is context, and one company's announcement is never a card. Cards resting mainly on them have source `news` ("Media Indonesia", Tier 1)
    - [x] `news` allowed in `insights.source`: `20261106090000_insight_news_source.sql` is superseded by the Wikipedia and GitHub migrations, whose lists include it; `news` and `github` cards seen stored on 23 Nov 2026, so `20261119120000_insight_github_source.sql` is applied too
- [x] Generation cycle (`src/lib/insights/live.ts`): first request of the WIB day builds it, fixed until the next day; Beranda no longer reads `mock.ts`
  - Two stages on OpenRouter: one call picks up to 12 trends citing input ids (10 kept per day), then 7 parallel per-role calls write recommendations (8 requests/day)
  - Cards carry only measured movement (views gained, rank change, new on chart vs. the previous stored day), never percentages or life-cycle claims. Each card links its evidence (videos/articles)
  - Failure shows "Feed hari ini belum tersedia" (never sample cards) and retries after 10 minutes
  - [x] Store each cycle in `insight_cycles` / `insights` (written with `SUPABASE_SECRET_KEY`; without it today's cycle stays in memory only)
  - [x] Keep 5 days: read policy hides older cycles, pg_cron job `purge-old-insights` deletes them at 00:05 WIB
  - [x] Warm the cycle from the cron instead of the first visit (~2.5 min wait): pg_cron at 05:00 and 06:00 WIB since 10 Dec 2026, see Scheduled daily cycle
  - [x] Daily snapshots (`youtube_chart_snapshots`, `src/lib/insights/snapshots.ts`): every chart place saved once per WIB day, compared with the newest earlier day (up to 7 days back); kept 30 days by pg_cron `purge-old-youtube-snapshots`
  - [ ] Not yet seen live: a cycle comparing against a stored day (migration applied 2026-11-04; needs two days of cycles)
- [x] Explicit no-signal branch feeding the quiet-day state (V6): an empty trend list from the model is a quiet day

### Open Food Facts (built and switched on 24 Nov 2026)

Switched on 24 Nov 2026 (`SOURCE_OFF_ENABLED=true` in Vercel Production and on the fork's Actions) by the product owner's decision, with the two legal items below not carried out. The risk accepted: if `off_derived.tag_stats` counts as an adapted database, the ODbL may require offering it under the same licence on request (13 rows of public product counts, nothing about users or brands), and Open Food Facts' own terms of use are unread. The flag can be set back to `false` at any time.

A context source for Food & Beverage cards, per the OFF setup guide (24 Nov 2026). Never a card trigger, never a Layer A backup, never a claimed source (BR-5): it adds one line to a Food & Beverage card the trends call already picked, and a card without one is still valid.

- Data from the dump, never the API (production API calls are allowed only one per real user scan). `scripts/off-refresh.mjs` streams the CSV (1.5 GB compressed; the JSONL is 13.8 GB, both 23 Nov 2026) and keeps counts for watchlist tags only. Runs in GitHub Actions (`.github/workflows/off-refresh.yml`, 1st of each month 03:00 WIB, plus manual runs that default to `--dry-run`); Vercel Hobby's 300 s limit can't hold it
- Storage (`20261124090000_open_food_facts.sql`): schema `off_derived` (`tag_stats`, `pair_stats`), server only, read and written by `off_replace_snapshot` / `off_tag_stats` / `off_pair_stats`, which touch `off_derived` alone: it is never joined with another schema (ODbL share-alike). What leaves it is one composed sentence per card in `public.insight_off_context`, readable by signed-in users only (BR-4; `insights` itself is readable by guests)
- The cycle (`src/lib/sources/off/context.ts`) matches each Food & Beverage trend to the curated watchlist (`src/lib/sources/off/watchlist.json`) on its tags only, each tag on its own, never its claim (since 3 Dec 2026: on 25 Nov a dairy line went on a creative-cooking trend whose claim named "yoghurt Cimory" in passing), composes the line in code (`compose.ts`: the model never writes the number), passes it to the per-role calls (BR-6) and stores it with the card (AR-9). Opening a card never calls OFF or a model. Below `OFF_MIN_SAMPLE` (30) products, or with fewer than 5 labelled products, there is no line
- Card: the line under "Mengapa penting" and the ODbL attribution under the sources, signed-in only. Guests' cards drop it even from memory. Syarat shows the attribution only while enabled
- First scan (24 Nov 2026, dump of 23 Nov): 9,388 Indonesian products of 4.9 million; 87.5% have no category, 94% no Nutri-Score grade. Largest usable categories: plant-based foods and beverages 319, snacks 237, beverages 217, dairies 151. Labels: halal 2,495, no preservatives 72, vegan 51, no added sugar 27; 6,634 products have none. `en:halal` is left out of the watchlist: a share would measure what contributors recorded and read as a claim about which products are not halal
- Dry run of `off-refresh.mjs` on the same dump (24 Nov 2026, 654 s, nothing stored): 5 of 12 watchlist entries yield a line, all Nutri-Score ones: susu (47 graded products), olahan susu (113), biskuit dan kue (56), camilan (116), minuman (124). Kopi, teh, mi and bumbu have under 30 graded products. The three label entries (no added sugar, vegan, no preservatives) have only 2–3 labelled products in their category, so they yield nothing yet; a trend naming them falls back to its broader entry (a "gula" trend gets the minuman line)
- Env: `SOURCE_OFF_ENABLED` (off), `OFF_MIN_SAMPLE`; the workflow reads repository secret `SUPABASE_SECRET_KEY` and variables `NEXT_PUBLIC_SUPABASE_URL`, `OFF_USER_AGENT`, `SOURCE_OFF_ENABLED`
- Not built: the guide's DS-1 adapter interface (none exists yet: the Google Trends source has no adapter either), and the `CLAUDE.md` and `claude/data-sources-per-category.md` it refers to, which are not in this repository

Checklist before `SOURCE_OFF_ENABLED=true`:
- [ ] Legal: is `off_derived.tag_stats` an adapted database that triggers share-alike; does one OFF number in an insight count as combining databases; does a separate schema in the same Postgres count as combining; do the attribution text and placement satisfy the ODbL
- [ ] The full terms of use read, including commercial use (https://world.openfoodfacts.org/terms-of-use)
  - Both legal items not carried out (noted 24 Nov 2026): no legal review is planned for now; the feature was switched on without it, see above
- [x] Parser checked against the current dump's columns (`countries_tags`, `categories_tags`, `labels_tags`, `nutriscore_grade`; the script stops if one goes missing)
- [x] Watchlist built from tags Indonesian products actually carry (first scan above); [ ] retune `OFF_MIN_SAMPLE` after seeing the first stored snapshot
- [x] Test: no product rows and no tags outside the watchlist are stored (`npm run test:off`)
- [x] Separation: the three functions read or write `off_derived` only; nothing else references it
- [x] Test: under the threshold there is no line, and the card ships without it (`npm run test:off`; `offContextFor` returns nothing for that card)
- [x] Opening a card calls neither OFF nor a model: the line is read from `insight_off_context` with the card
- [x] Attribution in the card's sources and on Syarat; OFF is in no source picker or coverage claim
- [x] A failed refresh never stops the cycle: the cycle only reads the stored snapshot, and a failed read means no line
- [x] `20261124090000_open_food_facts.sql` applied 24 Nov 2026 (in the migration history as `open_food_facts`); checked: anon and authenticated have no access to `off_derived` or the three functions, the service role has; `insight_off_context` has one select policy, for authenticated. The advisor's only new notes are the intended "RLS enabled, no policy" on the two `off_derived` tables
- [x] Secret and variables set on the fork `BangKyy/Elias-Project`, which runs the refresh (24 Nov 2026): the org repo `sumurcreative-intern/Elias-Project` needs an admin to set them, and has no `SOURCE_OFF_ENABLED`, so its copy of the workflow never runs on schedule. First run with `dry_run` off on 24 Nov 2026 (run 45341405799, 1 min 22 s; the dump streamed in 63 s): tests passed, 9,388 Indonesian products, 13 tag rows and 3 pairs stored, the same as the local dry run
- [x] `SOURCE_OFF_ENABLED=true` in Vercel Production (the cycle and Syarat read it) and as the fork's Actions variable (the monthly schedule), 24 Nov 2026

### PubMed (built and switched on 24 Nov 2026)

Switched on in Vercel Production on 24 Nov 2026 (`SOURCE_PUBMED_ENABLED=true`) by the product owner's decision, with three checklist items still open: the legal questions and the content team review (both noted below as not carried out), and registering `tool` and `email` with NCBI. Every request carries the API key, the volume is a few requests a day behind a 14-day cache, and the flag can be set back to `false` at any time.

An evidence context source for Health & Wellness cards, per the PubMed and openFDA setup guide (24 Nov 2026). Never a card trigger, never a claim that anything works, is safe or cures. openFDA from the same guide is not built yet (decided 24 Nov 2026): it holds US data only and would stay off anyway.

- `src/lib/sources/pubmed/counts.ts`: ESearch with `retmax=0`, counts only, never records or abstracts. Four queries per term: all results, randomized controlled trials, systematic reviews and meta-analyses, over the last `PUBMED_WINDOW_YEARS` (5) with `("last 5 years"[dp])`. Checked live on 24 Nov 2026: that filter matches `datetype=pdat&reldate` (59,390 vs 59,359), the three `[pt]` tags work, and an unknown word comes back in `errorlist.phrasesnotfound`, which counts as a broken query, never a zero. Spaced to `PUBMED_RPS` per instance (10 with the key, which NCBI accepted on 24 Nov 2026; capped at 3 without one); a failure means no line
- Term map (`src/lib/sources/evidence/termMap.ts`): 14 curated topics (kolagen, magnesium, probiotik, vitamin D and C, omega-3, kunyit/kurkumin, jahe, puasa intermiten, kreatin, melatonin, ashwagandha, whey, teh hijau/matcha), each run once live with its counts recorded. A plain word is too broad ("collagen" alone: 59,390 papers, mostly lab research), so supplement topics are narrowed to supplement studies. Only these queries leave for NCBI, never anything about a brand (DM-5). A starting list for the content team to confirm
- Storage (`20261124100000_pubmed_evidence.sql`): schema `evidence_cache.pubmed_counts` (term, the exact query sent, counts by type), server only, reused for `PUBMED_CACHE_TTL_DAYS` (14) and refetched when the query changes. The composed sentence goes to `public.insight_evidence_context` (source `pubmed`, ready for openFDA), readable by signed-in users only (BR-4)
- The cycle (`src/lib/sources/evidence/context.ts`) matches each Health & Wellness trend to the term map, composes the line in code ("PubMed mencatat 132 uji terkontrol acak dan 43 tinjauan sistematis tentang suplemen kolagen dalam 5 tahun terakhir."; "belum mencatat" when a curated term has results but no trials or reviews; nothing when it has no results at all), passes it to the per-role calls with a rule that a study count is never proof (BR-6) and stores it with the card (AR-9). Opening a card never calls PubMed or a model
- Card: the line under "Mengapa penting" and "Dari MEDLINE®/PubMed®, basis data National Library of Medicine AS." under the sources, signed-in only; guests' cards drop it even from memory. Syarat (with NLM's English wording and no-endorsement note) and Privasi name PubMed only while enabled
- Env: `SOURCE_PUBMED_ENABLED` (off), `NCBI_TOOL` (elias), `NCBI_EMAIL`, `NCBI_API_KEY` (secret), `PUBMED_RPS`, `PUBMED_WINDOW_YEARS`, `PUBMED_CACHE_TTL_DAYS`, `PUBMED_MIN_TOTAL`

Checklist before `SOURCE_PUBMED_ENABLED=true`:
- [ ] Legal: does storing counts without abstracts and publishing a derived line with attribution meet NLM's conditions for commercial use; could a study count beside a health trend read as support for a product claim under BPOM's health-claim and advertising rules; do the attributions meet NLM's requirements
  - Not carried out (noted 24 Nov 2026): no legal review is planned for now. Brief ready for whoever decides: [pubmed-legal-brief.md](pubmed-legal-brief.md). The open risk is BPOM's: a brand quoting the count in an ad as proof. Elias never writes such a claim but can't control what a brand publishes. Ways to lower it are in the brief (lines on "watch"/"skip" trends only, a short note on the card)
- [ ] `tool` (elias) and `email` registered with NCBI; [x] API key stored as a secret (in `.env.local`; Vercel when enabling)
- [x] Query syntax tested against live PubMed (date window, publication types, unknown-term behaviour)
- [x] Every term map query run once live; [ ] content team confirms the topics and labels
  - Not carried out (noted 24 Nov 2026): no content team review is planned for now; the technical check (every query valid, counts recorded) is done. Review list with a decision column: [pubmed-term-review.md](pubmed-term-review.md)
- [x] Test: only counts come back, never a record (`npm run test:evidence`)
- [x] Test: queries carry only the curated term, the window and publication types
- [x] Test: no mapping, no results, or a failure means no line, and the card ships without it
- [x] Opening a card calls neither PubMed nor a model: the line is read from `insight_evidence_context`
- [x] Test: a burst stays within `PUBMED_RPS`
- [x] Attribution in the card's sources, on Syarat and Privasi; PubMed is in no source picker, guest feed or coverage claim
- [x] Migration present in the database (checked 24 Nov 2026): `evidence_cache.pubmed_counts`, `insight_evidence_context` (select for authenticated only), both functions (service role only), all matching `20261124100000_pubmed_evidence.sql`. Applied outside the migration history (not listed there), like the 23 Nov migrations
- [x] Vercel Production env set 24 Nov 2026: `SOURCE_PUBMED_ENABLED=false`, `NCBI_TOOL`, `NCBI_EMAIL`, `PUBMED_RPS`, `PUBMED_WINDOW_YEARS`, `PUBMED_CACHE_TTL_DAYS`, `PUBMED_MIN_TOTAL`, and `NCBI_API_KEY` (Sensitive, piped from `.env.local` with the Vercel CLI). Switching on is now `SOURCE_PUBMED_ENABLED=true` and a redeploy

### football-data.org (built and switched on 24 Nov 2026)

Switched on 24 Nov 2026 (`SOURCE_FOOTBALLDATA_ENABLED=true` in Vercel Production and on the fork's Actions) by the product owner's decision, with the provider's written answer and the legal items below not carried out. The flag can be set back to `false` at any time; the next daily run then purges the snapshot.

Schedule and standings context for Sports cards, per the football-data.org setup guide (24 Nov 2026). Never a card trigger, never a live score, never odds, betting or predictions. Covers the 12 free-plan competitions only (none Indonesian), so a trend about Liga 1 or the national team gets no line.

- Competitions confirmed with `GET /v4/competitions` (no token) on 24 Nov 2026, all `TIER_ONE`: PL 2021, ELC 2016, CL 2001, BL1 2002, SA 2019, PD 2014, FL1 2015, DED 2003, PPL 2017, BSA 2013, WC 2000, EC 2018. CL, WC and EC are `CUP` (standings answer 404, so fixture lines only); the World Cup ended July 2026 and the Euros' current season is 2024, so those two have no line until their next tournament
- Response fields from docs.football-data.org (v4): matches `utcDate`, `status` (11 values incl. EXTRA_TIME and PENALTY_SHOOTOUT), `matchday`, `homeTeam.name`, `awayTeam.name`, `score.fullTime`; standings `standings[]` (`type` TOTAL/HOME/AWAY) with `table[]` `position`, `team.name`, `playedGames`, `points`; errors `{ "error": … }`. With the token (24 Nov 2026) PL standings answered 200 in that shape; the live rate headers are `x-requests-available-minute` and `X-RequestCounter-Reset`, not the `X-RequestsAvailable` the v4 docs list (the code reads neither)
- Refresh (`scripts/football-refresh.mjs`, `.github/workflows/football-refresh.yml` on the fork, 04:30 WIB daily since 3 Dec 2026, started by Supabase pg_cron (see Job triggers); until then 03:00 WIB on GitHub's own schedule, which started runs 5 to 20 hours late, often after the cycle): per competition, standings and the matches of the last 3 and next 7 days, at 6 requests a minute (about 4 minutes); one competition failing never stops the rest. Keeps team names, dates and numbers only: no crests, players, goals or odds. While the flag isn't `true` a run empties the snapshot instead (`football_purge_all`, terms §4.6, §9.1); `npm run football:refresh -- --purge` does it by hand. Only the job holds the token: the app never calls the provider
- Storage (`20261124110000_football_data.sql`): schema `sports_cache` (`competitions`, `fixtures`, `standings`), server only, replaced per competition with no history. The line goes to `insight_evidence_context` (source `footballdata`, the source check widened)
- The cycle (`src/lib/sources/footballdata/context.ts`) matches each Sports trend to a competition (`topicMap.ts`, whole words; no bare "euro" or "championship"), composes the line in code from the snapshot, times in WIB ("Liga Inggris memasuki pekan 13. Pertandingan berikutnya Minggu, 29 Nov, 22.00 WIB, dengan 2 laga dalam 7 hari ke depan. Klasemen Liga Inggris per 24 Nov: Arsenal FC memimpin dengan 28 poin dari 12 laga."), leaves out postponed or cancelled matches, and gives none when the snapshot is older than `FOOTBALLDATA_MAX_AGE_HOURS` (36). Passed to the role calls with a no-odds, no-prediction rule (BR-6), stored with the card (AR-9)
- Card: the line under "Mengapa penting" and "Football data provided by the Football-Data.org API" (linked, terms §7.1) under the sources, signed-in only; guests' cards drop it. Syarat and Privasi name it only while enabled
- Env: app `SOURCE_FOOTBALLDATA_ENABLED`, `FOOTBALLDATA_MAX_AGE_HOURS`, `FOOTBALLDATA_FIXTURE_WINDOW_DAYS`; job `FOOTBALLDATA_API_TOKEN` (secret), `FOOTBALLDATA_COMPETITIONS`, `FOOTBALLDATA_RPM_CAP`, `FOOTBALLDATA_RESULT_WINDOW_DAYS`, `FOOTBALLDATA_BASE_URL`

Checklist before `SOURCE_FOOTBALLDATA_ENABLED=true`:
- [ ] The provider answers in writing: may the free plan be used in a commercial product; may daily snapshots and derived insights be stored and for how long; does the attribution meet §7.1 (contacts: daniel@football-data.org, info@football-data.org). Also asked by the guide: third-party rights in league fixture lists (English, Scottish), and limits on particular competitions
  - Not carried out (noted 24 Nov 2026): the product owner judged the provider's written answer unnecessary. The risk accepted: the terms don't say whether the free plan may serve a commercial product, so the provider could later ask for a paid plan or end access (§3.3); §9.1 then requires dropping the data, which `football_purge_all()` does
- [ ] Legal: is a provider's informal "go ahead" enough without a contract; do derived insights carry obligations beyond §7.1 and §9.1
- [x] Token registered (free plan) and stored as a secret: `.env.local` and the fork's `FOOTBALLDATA_API_TOKEN` (piped, 24 Nov 2026), never in Vercel
- [x] The 12 codes and IDs confirmed with `GET /v4/competitions`
- [x] Parser checked against live v4 answers with the token (workflow dry run 45371879871, 24 Nov 2026: 12/12 competitions in 230 s; WC and EC have no fixtures or table between tournaments) and against the documented shapes, incl. standings 404 for cups (`npm run test:football`). The live run found what the docs don't say: most leagues label their one TOTAL table `group: "Matchday"`, not null, so only the Championship's table was read until the parser took the single TOTAL table whatever its label. A second dry run (45373418618) read every league's table; the Champions League, though a `CUP`, answered with its 36-team league-phase table rather than 404
- [x] Topic map to competitions, whole words, checked against false matches (currency, Liga 1)
- [x] Test: no crests, photos or player data kept
- [x] Test: requests carry only competition codes, dates and the token (in a header, never the URL)
- [x] Test: a snapshot older than 36 hours gives no line
- [x] Opening a card calls neither the provider nor a model: the line is read from `insight_evidence_context`
- [x] Test: 429, 5xx or a timeout fails one competition, never the refresh or the cycle
- [x] Test: a full refresh keeps to the request rate
- [x] Purge: `football_purge_all()` empties all three tables (cascade); runs whenever the job finds the flag off
- [x] Attribution in the card's sources and on Syarat; not in any source picker or the guest feed
- [x] Test: no line mentions odds, betting or predictions
- [x] `20261124110000_football_data.sql` applied 24 Nov 2026 (in the migration history as `football_data`); checked: anon and authenticated have no access to `sports_cache` or the three functions, the service role has; the source check allows `footballdata`; a test competition stored, read back and purged (all three tables empty after)
- [x] Fork secret `FOOTBALLDATA_API_TOKEN` and variable `SOURCE_FOOTBALLDATA_ENABLED=true` set; `SOURCE_FOOTBALLDATA_ENABLED=true` in Vercel Production (24 Nov 2026)

### Pinterest Trends (built 30 Nov 2026; switched on 3 Dec 2026 as a weighting score only; region United States since 2 Dec 2026)

Pinterest Trends API as a weighting signal for cards the cycle already picked from Tier 1 sources, per the Pinterest integration brief. Read-only, Elias's own app credentials, scope `user_accounts:read` only. It never makes a card, never reaches the guest feed (BR-4) and isn't a `SourceId`, so no picker or filter can list it (BR-5, AR-1). All flags are off: `SOURCE_PINTEREST_ENABLED` and `PINTEREST_KEYWORDS_IN_CARDS` default to false, and `PINTEREST_INTEGRATION_LIVE` (`src/lib/legal.ts`) stays false. Manual steps: `docs/pinterest-runbook.md`.

- **API facts.** Checked against Pinterest's OpenAPI description v5.32.0 (github.com/pinterest/api-description, updated 19 Nov 2026):
  - Trend types: `growing`, `monthly`, `yearly`, `seasonal`.
  - 24 lowercase interests. There is no single `fashion` interest: Pinterest has `womens_fashion`, `mens_fashion` and `childrens_fashion`.
  - Fields: `trends[]` with `keyword`, `pct_growth_wow`, `pct_growth_mom` and `pct_growth_yoy` (integers, capped at 10001), and `time_series`, an object of week-end date to 0–100, not an array.
  - Auth: the Trends endpoint lists `user_accounts:read`. Token answers carry `refresh_token_expires_in` or `refresh_token_expires_at`.
  - Regions: 28 are listed, and **Indonesia (`ID`) is not one of them**. The live API rejected `ID` on 30 Nov 2026 with HTTP 400, and the 28 regions it accepts match the spec exactly (`docs/pinterest-verification.md`).
  - Decided 30 Nov 2026: Elias reads **Malaysia (`MY`)**, the nearest market. The API has no global region. Every card text names the region ("…di Pinterest Malaysia…", "…data Pinterest Trends Malaysia…") and never implies Indonesia (BR-5, AR-1).
  - Changed 2 Dec 2026 by the product owner: **the United States (`US`)**, "Amerika Serikat" in card text (`DEFAULT_REGION` and `.env.local`). Its keywords are English, so they meet Indonesian trend tags mostly on names and shared words.
- **Adapter (DS-1).** `src/lib/sources/pinterest/` is the only code that reads a Pinterest answer.
  - `adapter.ts`: client, normaliser and weighing.
  - `auth.ts`: OAuth, AES-256-GCM token encryption, and the locked refresh.
  - `config.ts`: flags, settings and the verified enums.
  - `interestMap.ts`: brand categories to interests, curated in code. The content team owns the final list. `politics` maps to nothing and nothing maps to `animals`.
  - `display.ts`: what a card shows.
  - `context.ts`: the cycle glue.
- **Requests.** Only region, trend type `growing`, `interests` and `limit` 50: never a brand (DM-5).
  - The cycle makes one call per interest that today's cards need: at most 20, because 20 interests are mapped.
  - Calls are spaced to `PINTEREST_RPS` (2) and counted against `PINTEREST_DAILY_REQUEST_CAP` (800, under the Trial limit of 1,000) per WIB day and server instance. The source stays off if a cycle could exceed the cap.
  - 5xx, timeouts and 429 are retried with backoff, and 429 waits its Retry-After, up to 30 s.
  - 401 and 403 are never retried: they mark the source unavailable and raise the operator alert.
  - The whole step has 45 s. Any failure leaves the cycle running without Pinterest.
- **Where it runs.** Only inside the cycle's generation step (`src/lib/insights/live.ts`), after the trends model has picked the cards. That is once per WIB day, plus a failed cycle's retry. Never on a later visit, a card open, a detail view or Arsip (BR-6). Decided 30 Nov 2026: this counts as "the scheduled job", since Elias has no scheduler.
  - On a deployment (`VERCEL_ENV` set) nothing is read while `PINTEREST_INTEGRATION_LIVE` is false, because the privacy policy says Elias reads no Pinterest data.
- **Weighing.** A card matches a keyword when one of its tags and the keyword contain each other as whole words. It uses tags only, never the claim's text, and generic tags never match: trend words (tren, viral, indonesia…) and broad category and format words in both languages (fashion, pakaian, resep, teknologi, wallpaper…).
  - The minimum signal is month-over-month growth of at least 25% and a latest weekly volume of at least 20 out of 100.
  - Score = MoM ÷ 200, clamped to 0.01–1.
  - Signed-in feeds put weighted cards first within each day and verdict (`rankWithPinterest`), before the target-market ordering. The stored order, which guests see, never changes.
- **`PINTEREST_KEYWORDS_IN_CARDS=false` (default).** The keyword, its growth figures and the answer exist only in memory during the cycle and are dropped when it ends. The model never sees them.
  - Each weighted card stores one row in `insight_pinterest`: `insight_id`, Elias's score, and a null `line`. Nothing else.
  - The card, its detail and Arsip carry no Pinterest text.
  - With the integration live, the card's sources say "Urutan tren ini juga mempertimbangkan data Pinterest Trends. Elias tidak berafiliasi dengan Pinterest."
- **`PINTEREST_KEYWORDS_IN_CARDS=true`.** The row also gets one sentence composed in code, number first: "Pencarian kebaya modern di Pinterest Malaysia naik 120% dibanding bulan sebelumnya." The keyword is plain text, never quoted, with symbols dropped.
  - The sentence is passed to the role calls with a rule: name Pinterest and the region, never Indonesia unless the line says so.
  - It shows under "Mengapa penting" only while the integration is live.
  - Turning the flag off hides sentences already stored when they are read.
- **Tokens** (`20261130090000_pinterest.sql`, not applied yet).
  - Storage: one encrypted row in `pinterest_auth.oauth_token`, server only through `pinterest_token_*` functions. No user or brand id.
  - Refresh:
    - The cycle refreshes the token when it has under 5 days left.
    - `.github/workflows/pinterest-token-refresh.yml` runs weekly (Mondays 08:00 WIB, on the fork, while the flag is on) and refreshes under 10 days left.
    - A refresh takes the row lock, then writes both new tokens in one update that releases it.
    - A failed or partial refresh keeps the old pair, marks the source unavailable and fails the run, which emails the owner. That is the operator alert; Elias had no alert mechanism.
  - First pair: `npm run pinterest:oauth`, a local script, not a route (NV-1). It prints only expiry times.
- **Tests.** `npm run test:pinterest` covers the brief's 14 acceptance criteria, including a client-bundle grep after `next build`.
  - `npm run test:legal` now lets `src/lib/sources/pinterest/` and its wiring name Pinterest. The card may show it only through `display.ts` behind `PINTEREST_INTEGRATION_LIVE`.
- **Not verified.** `claude/data-sources-per-category.md`, named in the brief, isn't in the repository or Downloads, so the interest list came from the brief itself.
- **Dry run, 30 Nov 2026** (`npm run pinterest:dry-run`, writes nothing): 16 calls for the day's 10 stored cards, and **0 cards matched** a growing Malaysian keyword. Two were politics (no interest); the rest were Indonesia-specific (tax office, police hearing, 2027 holidays, dangdut) or not growing in Malaysia (iPhone 17, club football). Run it on a few more days before switching on: if matches stay near zero, Pinterest adds nothing to Elias.

- **Incident, 2 Dec 2026.** The day's cycle was generated by a local server with `SOURCE_PINTEREST_ENABLED=true` and `PINTEREST_KEYWORDS_IN_CARDS=true`. A local run writes to the production database and the deployment gate only covered `VERCEL_ENV`, so two cards (MotoGP, baju Lebaran) stored Pinterest Malaysia sentences, and all 14 of their role recommendations quoted them ("… di Pinterest Malaysia naik 700%") in production, against the privacy policy. Fixed the same day:
  - Data: the 14 recommendations rewritten without the Pinterest clauses (nothing else changed), the two `insight_pinterest` rows deleted. No chat thread, message or analysis cache held Pinterest text.
  - Code: the cycle (`context.ts`) reads Pinterest nowhere, local runs included, while `PINTEREST_INTEGRATION_LIVE` is false; `rankWithPinterest` moves nothing while it is false (stored scores had also reordered signed-in feeds). The dry run, which stores nothing, still runs. Tests cover both.
  - `.env.local`: both flags back to `false`.

Checklist before any Pinterest flag or `PINTEREST_INTEGRATION_LIVE` is turned on:
- [x] Trial access approved for elias-app; app id and secret in `.env.local` (30 Nov 2026). Still needed on the fork's secrets
- [x] `20261130090000_pinterest.sql` applied by the product owner (30 Nov 2026). Checked: anon and authenticated have no use of `pinterest_auth`, can't execute the six `pinterest_token_*` functions and can't write `insight_pinterest`; the service role can; RLS on both tables; the one policy lets signed-in users read
- [x] OAuth bootstrap completed (30 Nov 2026): token stored encrypted, scope `user_accounts:read`, access until 30 Dec 2026, refresh until 29 Jan 2027. The registered redirect is `http://localhost:8085` without a trailing slash (with one, Pinterest refused it). A Malaysia call with the stored token answered 200
- [x] Region settled: `ID` rejected live; Malaysia (`MY`) chosen (30 Nov 2026), then the United States (`US`) (2 Dec 2026)
- [ ] Dry runs on several days show cards actually matching keywords that fit them: Malaysia 0 of 10 (30 Nov 2026); United States 2 of 10 (2 Dec 2026), both weak. The iPhone 17 Pro Max trend matched "iphone christmas wallpaper" through `iphone`, and the baju lebaran trend matched "mens winter fashion" through the generic tag `fashion`, a false match. Fixed the same day: about 80 category and format words of both languages (`fashion`, `pakaian`, `resep`, `kuliner`, `teknologi`, `wallpaper`…) joined the generic-tag stoplist in `adapter.ts`; seasons and occasions (christmas, lebaran) still match. The rerun: 1 of 10, the iPhone one. Replayed on the stored days 30 Nov to 4 Dec 2026 (4 Dec, United States, read-only): 2 of 50 trends weighted, both on 2 Dec: "marc marquez" +100% on the MotoGP trend (fits) and "iphone christmas wallpaper" on the iPhone 17 Pro Max trend (misleading). With no Indonesia region, US searches rarely meet Indonesian trends
- [ ] Pinterest support has answered the open point on short-lived caching and on a trending topic appearing inside Elias's stored recommendations. Without a yes, `PINTEREST_KEYWORDS_IN_CARDS` stays false, and privacy section 6 is reworded to "used only transiently, never in stored cards"
- [ ] Interest map reviewed by the content team
- [ ] One local cycle with `SOURCE_PINTEREST_ENABLED=true` (runbook step 6): calls logged, `insight_pinterest` holding scores only
- [x] Legal pages in sync (3 Dec 2026: `PINTEREST_INTEGRATION_LIVE = true`, privacy section 6 says keywords are used only transiently and never stored or shown, effective date 3 December 2026): `PINTEREST_INTEGRATION_LIVE = true` in the same deploy that sets `SOURCE_PINTEREST_ENABLED=true`, with `/privasi`, `/syarat` and `/en/privacy` section 6 matching what the code does, and the effective date moved
- [x] Fork and Vercel (3 Dec 2026, by the product owner: all three on Vercel production, `PINTEREST_APP_ID` as a plain variable and the other two as secrets on both): secrets `PINTEREST_APP_SECRET`, `PINTEREST_TOKEN_ENCRYPTION_KEY`; vars `PINTEREST_APP_ID`, `SOURCE_PINTEREST_ENABLED`
- **Switched on, 3 Dec 2026, by the product owner** with the dry-run, Pinterest-support, interest-map and local-cycle items above still open (dry runs matched 2 of 10 trends, both weakly). The same day the product owner set `PINTEREST_KEYWORDS_IN_CARDS=true` on Vercel production, before Pinterest support answered: a weighted trend stores and shows one Pinterest sentence, and the role recommendations may quote it. Privacy section 6 (`/privasi`, `/en/privacy`) follows the flag, so switching it off restores the "score only" wording and hides stored sentences, though recommendations already written keep their quotes. Vercel production: `SOURCE_PINTEREST_ENABLED=true`, `PINTEREST_REGION=US`, `PINTEREST_KEYWORDS_IN_CARDS=true`. `PINTEREST_APP_ID`, `PINTEREST_APP_SECRET` and `PINTEREST_TOKEN_ENCRYPTION_KEY` are on Vercel production since 3 Dec 2026; without them the config reports them missing and the cycle reads nothing.

### TMDB (built and switched on 2 Dec 2026)

Switched on 2 Dec 2026 (`SOURCE_TMDB_ENABLED=true`, `TMDB_USE_BASIS=non-commercial: product owner, 2 Dec 2026` in Vercel Production) on the product owner's statement that Elias earns no revenue for Sumur Creative and is an internal tool, so the free Developer licence applies (TMDB API terms §2.A; FAQ: commercial is when "the primary purpose is to create revenue for the benefit of the owner"). TMDB decides whether use is commercial and may revise that (§2.A): once Elias charges, shows ads or is sold, it needs TMDB's written agreement (sales@themoviedb.org, subject "Commercial API Use"), and `TMDB_USE_BASIS` becomes `agreement: <reference>`. The flag can be set back to `false` at any time; `tmdb_purge_all()` empties the snapshot, which the terms require if the licence ends (§1.D).

TMDB's weekly trending lists of films and series, as one line on Entertainment cards the cycle already picked. Never a card trigger, never a Layer A backup, not a `SourceId`, so no picker, filter or coverage claim can list it (BR-5), and never in the guest feed (BR-4). A card with no exact title match ships without the line.

- **Licence.** A TMDB Developer key is for non-commercial use (terms §2.A). On a deployment (`VERCEL_ENV` set) the source stays off, whatever `SOURCE_TMDB_ENABLED` says, until `TMDB_USE_BASIS` records why it may run: `non-commercial: <who, date>` or `agreement: <TMDB reference>`. Local runs don't need it.
- **No model sees TMDB data.** The terms (§1.C) bar TMDB content "in connection with … a machine learning (ML) or artificial intelligence (AI) based Application". So the line is composed in code, stored and shown, and never sent to the per-role calls, Chat or the Elias analysis (tested). TMDB could still regard Elias as an AI application as a whole; that is the open risk.
- **Client** (`src/lib/sources/tmdb/adapter.ts`, the only code that knows TMDB's answer): `GET /3/trending/{movie|tv}/week`, first page, `language=id-ID` and `en-US`, so four requests per day. The API Read Access Token goes in the `Authorization: Bearer` header, never an `api_key` in the URL; the v3 API Key is unused. Spaced to `TMDB_MAX_RPS`. 5xx, timeouts and malformed answers are retried twice; 401 is never retried and raises the operator alert; 429 stops the run with no retry. Titles flagged `adult` or `softcore` are dropped.
- **Field names** checked live on 2 Dec 2026 (`npm run tmdb:check`): the answer has `page`, `results`, `total_pages`, `total_results`; films `id`, `title`, `original_title`, `release_date`; series `name`, `original_name`, `first_air_date`; both also `adult` and `softcore`, a flag the documentation doesn't list. Both lists had 20 places.
- **Check, 2 Dec 2026**: the trends stored on 28 Nov to 2 Dec (15 Entertainment) against that day's lists: 1 match, on 29 Nov, whose claim named "The Remarried Empress" (series, rank 13). The rest were sinetron, dangdut, comedy, holidays, phones and football, none of them a title on TMDB's lists. Lines will be rare while Elias's trends are mostly local.
- **Storage** (`20261202090000_tmdb.sql`): schema `tmdb_derived.trending_snapshot`, server only, never joined with another schema. Per WIB day: rank, TMDB id, Indonesian and English title, original title, release date. No synopsis, image path, rating, vote count, popularity or crew. Each day's write drops days older than `TMDB_SNAPSHOT_RETENTION_DAYS` (30, never under 8); `tmdb_purge_all()` empties it. The line goes to `insight_evidence_context` (source `tmdb`).
- **Where it runs.** Only in the cycle's generation step (`src/lib/sources/tmdb/context.ts`, called from `live.ts`), within 20 s. It takes the day's snapshot once (a retried cycle reuses it) and stores it even when no card matches, so there is history to compare. Never on a visit, a card open or Arsip (BR-6).
- **Matching** (`compose.ts`): exact only, after lowercasing and dropping punctuation, against the Indonesian, English and original title. A title of two or more words matches a tag equal to it or the claim containing it as whole words. A one-word or short title matches only a tag equal to it, and only if released in the last 18 months. Generic words (film, drama, viral…) never match. No fuzzy or model matching.
- **Line**, composed in code: "Wicked: For Good di peringkat 3 tren film mingguan TMDB (global), naik dari peringkat 9 sepekan sebelumnya." The change comes only from Elias's own snapshot exactly seven days earlier; without one, or when the title wasn't on it, the line gives the rank alone and never says "baru masuk". It names TMDB and that the list is global, never what Indonesians watch, box office, ratings or audience size, or why a title trends. First snapshot stored by hand on 2 Dec 2026 (20 films, 20 series), so a change can show from 9 Dec.
- **Card.** The line sits under "Mengapa penting", and under the sources TMDB's notice "This product uses the TMDB API but is not endorsed or certified by TMDB." (English, legal text, an exception to LN-1). Signed-in users only. Syarat, Privasi and `/en/privacy` name TMDB only while it is usable.
- **Env:** `SOURCE_TMDB_ENABLED`, `TMDB_ACCESS_TOKEN` (secret), `TMDB_API_KEY` (secret, unused), `TMDB_USE_BASIS`, `TMDB_TOP_N` (20), `TMDB_SNAPSHOT_RETENTION_DAYS` (30; the terms allow at most 6 months, §1.C), `TMDB_MAX_RPS` (4). Template in `.env.local`.
- **Tests:** `npm run test:tmdb` (21, on fixtures; no request reaches TMDB).

Checklist before `SOURCE_TMDB_ENABLED=true` on a deployment:
- [x] A basis in `TMDB_USE_BASIS`: non-commercial, the product owner's statement (2 Dec 2026). [ ] A written agreement with TMDB once Elias earns revenue
- [x] Token in `.env.local` (2 Dec 2026); `npm run tmdb:check`: live field names match the parser
- [ ] Some Entertainment cards actually match a title over a few more days (1 in 15 so far)
- [x] `20261202090000_tmdb.sql` applied by the product owner (2 Dec 2026). Checked: anon and authenticated have no use of `tmdb_derived` and can't execute the three functions, the service role can; RLS on; the source check allows `tmdb`
- [x] TMDB's logo beside the notice on Syarat (2 Dec 2026): the approved "blue short" wordmark from TMDB's logo archive, copied unmodified to `public/images/tmdb-logo.svg` (checked: plain paths and a gradient, no script or link), 92×12 px against Elias's 69×60 logo, linked to themoviedb.org
- [x] Vercel Production (2 Dec 2026): `TMDB_ACCESS_TOKEN` (Sensitive, piped from `.env.local`), `TMDB_USE_BASIS`, `SOURCE_TMDB_ENABLED=true`; `LEGAL_EFFECTIVE_DATE` moved to 2 December 2026 since Syarat and Privasi now name TMDB

### Steam (built and switched on 2 Dec 2026)

Switched on 2 Dec 2026 (`SOURCE_STEAM_ENABLED=true` and `STEAM_TERMS_ACK_REF=risk accepted: product owner, 2 Dec 2026`, in Vercel Production and as the fork's Actions variables) by the product owner's decision, with the Steam Web API terms not read. The risk accepted: the terms (2010, per the build prompt) don't say whether a commercial product may use the data, and Valve can end access at any time; Elias keeps app ids, dates and counts only. The flag can be set back to `false` at any time, and `steam_purge_all()` empties the snapshot.

Concurrent players of curated PC games on Steam, as one line on game trends the cycle already picked. Never a card trigger, never a Layer A backup or discovery source (Steam has no documented top-games endpoint), not a `SourceId`, so no picker, filter or coverage claim lists it (BR-5), never in the guest feed (BR-4). A trend naming no curated game ships without the line. Built from the Steam Claude Code prompt; `claude/steam-setup.md` and `claude/steam-integration-guide.md`, which it refers to, are not in the repository or Downloads.

- **Licence.** The Steam Web API terms (2010) say nothing about commercial use, and Valve can end access at any time. On a deployment (`VERCEL_ENV`) and in the Actions job (`GITHUB_ACTIONS`) the source stays off, whatever `SOURCE_STEAM_ENABLED` says, until `STEAM_TERMS_ACK_REF` records the written risk decision. Local runs don't need it.
- **Games** (`src/lib/sources/steam/seed.ts`): 44 PC games with a following in Indonesia, curated in code, with the names a trend may use (23 on 2 Dec 2026; 21 added on 3 Dec 2026, among them Euro Truck Simulator 2, Tekken 8, Street Fighter 6, Cyberpunk 2077, Red Dead Redemption 2, Battlefield 6, Hollow Knight: Silksong and the Indonesian-made Coral Island, each confirmed to answer with a plausible count; left out for name clashes or too few players: Rust, Peak, R.E.P.O., Delta Force, Spider-Man 2, Ready or Not, DreadOut, A Space for the Unbound; chosen over the full app catalogue, which stays unbuilt, by the product owner). `STEAM_WATCHLIST_MAX` (50) leaves room for 6 more. Mobile-only games (Mobile Legends, Free Fire, PUBG Mobile, Roblox, Genshin) aren't on Steam; a bare "pubg" means PUBG Mobile in Indonesia, so it never matches. App ids from the Steam store, confirmed live on 2 Dec 2026: every one answered with a count (15:00 WIB: Counter-Strike 2 587,499, Dota 2 475,508, PUBG 261,521, Team Fortress 2 104,511, Apex Legends 86,445, down to Lethal Company 1,369).
- **Not built: the app catalog** (the prompt's item 3, `IStoreService/GetAppList` with a key, and the `app_catalog` table). The prompt marked it as needing the owner's approval first. Without it, only curated games can match, the watchlist is the curated list, and no Steam key is needed. Adding it means a Steam Web API key and a weekly loader.
- **Snapshot** (`scripts/steam-snapshot.mjs`, `.github/workflows/steam-snapshot.yml` on the fork, 20:00 WIB daily): `GET /ISteamUserStats/GetNumberOfCurrentPlayers/v1/?appid=…` per curated game, no key, spaced to `STEAM_MAX_RPS` (1), at most `STEAM_WATCHLIST_MAX` (50). The date and hour are taken in Asia/Jakarta. An app with no count (`result` 42) is skipped; 5xx, timeouts (20 s) and malformed answers get 3 attempts with backoff, then that game is left out; a 429 stops the run; a 403 stops it and fails the job, which emails the owner. What was counted is kept. While the source isn't usable the job sends no request. GitHub may start a schedule hours late (football's ran 7 to 13 hours late), and a count taken at another hour has no week-on-week change.
- **Answer fields** confirmed live on 2 Dec 2026 (`npm run steam:check`, HTTP 200): `{ response: { player_count, result } }`, as the parser reads them.
- **Storage** (`20261203090000_steam.sql`): `steam_derived.player_snapshot` (date, hour in WIB, app id, count), server only, never joined with another schema; no names, users, prices, reviews, tags, images or raw answers. Each write drops days older than `STEAM_SNAPSHOT_RETENTION_DAYS` (30, never under 9); `steam_purge_all()` empties it. The line goes to `insight_evidence_context` (source `steam`).
- **The cycle** (`src/lib/sources/steam/context.ts`) only reads the stored counts, never Steam. A trend tagged Entertainment or Technology (game trends were tagged either) matches a game exactly, after normalising: a name of two or more words as a tag or whole words in the claim, a single word only as a tag; never under `STEAM_MIN_NAME_LEN` (5); a trend naming two games gets neither. No count from the last two days, no line.
- **Line**, composed in code: "Pemain serempak Dota 2 di Steam naik 2,4x dibanding tujuh hari lalu pada jam yang sama, ke 85.000." (a ratio from 1.5x up, a percentage below, "hampir sama" within 5%). Without a count from exactly seven days earlier at the same hour: "Pemain serempak Dota 2 di Steam tercatat 85.000 pada Rabu, 2 Des, pukul 20.00 WIB." It goes to the role calls with a rule: concurrent players on Steam only, never total players, sales, what Indonesians play or another platform, never why it moved. Steam's terms don't bar AI use, unlike TMDB's.
- **Card.** The line under "Mengapa penting" and "Data pemain dari Steam (steampowered.com)" under the sources, text only, no Valve or Steam logo; signed-in users only. Syarat, Privasi and `/en/privacy` name Steam only while it is usable. Switching the flag off leaves stored lines on published cards.
- **Env:** `SOURCE_STEAM_ENABLED` (false), `STEAM_TERMS_ACK_REF`, `STEAM_API_BASE`, `STEAM_MAX_RPS` (1), `STEAM_WATCHLIST_MAX` (50), `STEAM_SNAPSHOT_RETENTION_DAYS` (30), `STEAM_MIN_NAME_LEN` (5). Template in `.env.local`. The job reads repository secret `SUPABASE_SECRET_KEY` and variables `NEXT_PUBLIC_SUPABASE_URL`, `SOURCE_STEAM_ENABLED`, `STEAM_TERMS_ACK_REF`.
- **Tests:** `npm run test:steam` (18, on fixtures; no request reaches Steam).
- **Fit, 2 Dec 2026**: of the trends stored on 28 Nov to 2 Dec, two were about a game, both GTA 6, which isn't on Steam. Indonesian game trends lean mobile, so lines will be rare.
- **Live calls:** `npm run steam:check` is run from the build session with the owner's leave (2 Dec 2026): 45 keyless player-count requests a run (24 before 3 Dec 2026), nothing stored. On 2 Dec 2026 0 of the day's 5 Entertainment or Technology cards named a curated game.

Checklist before `SOURCE_STEAM_ENABLED=true` on a deployment:
- [x] Risk decision recorded in `STEAM_TERMS_ACK_REF`, in Vercel Production and as the fork's Actions variable (2 Dec 2026). [ ] The Steam Web API terms read
- [x] `npm run steam:check` (2 Dec 2026): field names match, all 23 curated games answered with a count
- [ ] Indonesian fit: of ten games busy in Indonesia lately, how many are on Steam with real player numbers
  - Not carried out (noted 2 Dec 2026): switched on anyway; the only game trends seen (GTA 6, twice) aren't on Steam, so lines will be rare
- [x] `20261203090000_steam.sql` applied by the product owner (2 Dec 2026). Checked: anon and authenticated have no use of `steam_derived` and can't execute the three functions, the service role can; RLS on; the source check allows `steam`
- [x] Fork `BangKyy/Elias-Project`: variables `SOURCE_STEAM_ENABLED=true`, `STEAM_TERMS_ACK_REF` (2 Dec 2026); the secret and URL were already there for football. The org repo has neither, so its copy of the workflow never runs on schedule
- [x] Vercel Production: `SOURCE_STEAM_ENABLED=true`, `STEAM_TERMS_ACK_REF` (2 Dec 2026); `LEGAL_EFFECTIVE_DATE` is already 2 December 2026 (moved for TMDB the same day)

### Hacker News (built 2 Dec 2026; switched on 3 Dec 2026)

A signal line on Technology cards the cycle already picked: front-page rank, score and comments of stories on a curated topic, and how many stories it had in the last 7 days against the 7 before. Not a Layer A backup, not a `SourceId`, so no picker, filter or coverage claim lists it (BR-5), never in the guest feed (BR-4). HN is English-speaking developers and founders: no line says anything about Indonesian interest, a brand's audience or the market. Built from the Hacker News Claude Code prompt; `claude/hacker-news-setup.md`, with the reference code it points to, is not in the repository or Downloads, so the adapter and context were written from the prompt alone.

- **Client** (`src/lib/sources/hn/adapter.ts`, the only code that knows HN's answers): Firebase `/topstories.json` (first `HN_TOP_LIMIT`, 30) and `/item/{id}.json` (`HN_CONCURRENCY`, 5, at a time), keeping stories that aren't deleted, dead, null or title-less, ranked by their place in the list; Algolia `search_by_date` with `tags=story`, `hitsPerPage=1` and `numericFilters=created_at_i>FROM,created_at_i<=TO,points>=HN_MIN_POINTS` for each topic, twice (last 7 days, the 7 before). No other endpoint. Sends `HN_USER_AGENT`, waits `HN_TIMEOUT_MS`, never retries: a 429 stops the run and keeps nothing; a 5xx, timeout or malformed answer drops that item or topic.
- **Checked live, 2 Dec 2026** (`npm run hn:check`, run from the build session as the prompt allowed): `/topstories.json` HTTP 200 with 500 ids; the first 30 items were all stories, no jobs and no `null` (both still filtered); item fields `by, descendants, id, kids, score, text, time, title, type, url`. Algolia HTTP 200, top-level keys `exhaustive, exhaustiveNbHits, exhaustiveTypo, hits, hitsPerPage, nbHits, nbPages, page, params, processingTimeMS, processingTimingsMS, query, serverTimeMS`. A comma list in `numericFilters` behaves as AND ("OpenAI", 7 days: 99 stories, 9 with 20+ points). `exhaustiveNbHits` is often `false` even for small counts and changes between identical calls, so a count that isn't exhaustive is written "sekitar".
- **Watchlist** (`src/lib/sources/hn/watchlist.ts`): 7 topics, curated in code: OpenAI/ChatGPT, Anthropic/Claude, Google Gemini, DeepSeek, AI agents, Nvidia, iPhone. Each has the Algolia query, the names Elias's trends use and the terms HN titles use; ambiguous words stay out (a bare "ai", "rust", "gemini" the zodiac sign). The prompt asked for one example entry; these 7 replace it and want a content review. On 2 Dec 2026, last 7 days with 20+ points: OpenAI 9, Anthropic about 20 (1 on the front page), Gemini about 6, DeepSeek 1, AI agents about 9, Nvidia 11, iPhone about 7.
- **Snapshot** (`scripts/hn-snapshot.mjs`, `.github/workflows/hn-snapshot.yml` on the fork, 04:30 WIB daily since 3 Dec 2026, every 6 hours before): front page plus 2 counts per topic, about 45 requests. While `SOURCE_HN_ENABLED` isn't `true` it sends none. `npm run hn:snapshot -- --purge` empties both tables (purgeHn).
- **Storage** (`20261204090000_hacker_news.sql`): schema `source_hn` (`story_snapshot`: rank, story id, title, score, comments; `topic_count`: topic, window, points floor, both counts, exhaustive), server only, never joined with another schema. Never the author, about, text, kids, comments or external URL; a story's link is built from its id. Each write drops snapshots older than `HN_RETENTION_DAYS` (14); `hn_purge_all()` empties both. Lines go to `insight_evidence_context` (source `hn`) with a new `link` column for the cited item page; the store reads without it until the migration is applied.
- **The cycle** (`src/lib/sources/hn/context.ts`) only reads the latest snapshot, never HN, and ignores one older than a day. A Technology trend matches the topic its earliest tag names (as whole words), else the one its claim names; a claim naming two topics gets neither. The line needs a front-page match or `HN_MIN_TOPIC_HITS` (5) recent stories.
- **Line**, composed in code, every number with its window: "2 dari 30 cerita teratas Hacker News pada Rabu, 2 Des, 14.00 WIB membahas OpenAI dan ChatGPT, tertinggi di peringkat 1 dengan 512 poin dan 230 komentar. Dalam 7 hari terakhir ada 48 cerita tentang OpenAI dan ChatGPT dengan minimal 20 poin, naik dari 31 pada 7 hari sebelumnya." Either sentence alone when only it passes. The model gets this line only (no titles, no links), with a rule: name Hacker News, keep the windows, never Indonesian interest, a brand's audience or the market.
- **Card.** The line under "Mengapa penting" and "Sinyal dari Hacker News" under the sources, plain text linking to the cited item (the HN front page when only counts were used), no logo or "Y" mark; signed-in users only. Syarat, Privasi and `/en/privacy` name HN only while enabled.
- **Candidates** (`getHnCandidates` in `compose.ts`, behind `HN_TRIGGER_ENABLED`, false): topics with a front-page match or enough recent stories, Technology only. Built and tested, **not wired**: the trends call has no extension point for extra candidate sources, and adding an input block would restructure the pipeline.
- **Env:** `SOURCE_HN_ENABLED` (false), `HN_TRIGGER_ENABLED` (false), `HN_FIREBASE_BASE`, `HN_ALGOLIA_BASE`, `HN_USER_AGENT`, `HN_TOP_LIMIT` (30), `HN_CONCURRENCY` (5), `HN_MIN_POINTS` (20), `HN_MIN_TOPIC_HITS` (5), `HN_TIMEOUT_MS` (10000), `HN_RETENTION_DAYS` (14). Template in `.env.local`. The snapshot interval is the pg_cron schedule (daily, 04:30 WIB), not a variable. The job reads repository secret `SUPABASE_SECRET_KEY` and variables `NEXT_PUBLIC_SUPABASE_URL`, `SOURCE_HN_ENABLED`.
- **Tests:** `npm run test:hn` (17, on fixtures; no request reaches HN).

Checklist before `SOURCE_HN_ENABLED=true`:
- [x] Response shapes and query syntax checked live (2 Dec 2026, above)
- [ ] Watchlist reviewed by the content team, each term checked against real titles; tune `HN_MIN_POINTS` and `HN_MIN_TOPIC_HITS` after a few days of snapshots
- [x] `20261204090000_hacker_news.sql` applied (found applied 2 Dec 2026: both `source_hn` tables, the `link` column, the source check allows `hn`)
- [x] Fork: variable `SOURCE_HN_ENABLED=true` (the secret and URL are already there) — set 3 Dec 2026
- [x] Vercel Production: `SOURCE_HN_ENABLED=true`, and `LEGAL_EFFECTIVE_DATE` moved since Syarat and Privasi change — both 3 Dec 2026

### OpenAlex (built and switched on 2 Dec 2026)

Switched on 2 Dec 2026 (`SOURCE_OPENALEX_ENABLED=true` in Vercel Production and as the fork's Actions variable, key as the fork's secret `OPENALEX_API_KEY`) by the product owner, who judged OpenAlex's terms safe for commercial use. The queries were narrowed to quoted phrases the same day (see the phrase test below).

A context line on Education and Technology cards the cycle already picked: how many scholarly works match a curated topic in the last 12 months, against the 12 before, and how many of those have an author at an Indonesian institution. Not a card trigger, not a Layer A backup, not a `SourceId`, so no picker, filter or coverage claim lists it (BR-5), never in the guest feed (BR-4). Publication volume lags attention and says nothing about quality or whether something works; the Indonesia figure is affiliation only, never Indonesian audience interest. Built from the OpenAlex Claude Code prompt; `claude/openalex-setup.md` and the benchmark it points to are not in the repository or Downloads, so the response shapes come from the prompt and are unverified until `npm run openalex:check`. No Crossref or arXiv fallback.

- **Client** (`src/lib/sources/openalex/adapter.ts`, the only code that knows OpenAlex's answers): `GET /works` with `search`, `filter`, `per_page=1`, `select=id`, reading `meta.count` only; `GET /rate-limit` for `rate_limit.daily_remaining_usd` and `resets_at`. The key goes in `Authorization: Bearer`, never in a URL; no URL, header or body is logged or put in an error (tested with a sentinel key). 20 s timeout, spaced to `OPENALEX_MAX_RPS` (10). A 401 or 403 (`key_not_activated`) fails at once; a 429 for pacing (`requests_per_second`, `broad_boolean_query`, `wide_or_filter`, `semantic_search`) waits for Retry-After (capped at 5.5 minutes) and retries; a 429 `daily_budget` stops the run; 5xx, timeouts and malformed answers get 4 attempts with backoff.
- **Counts per topic:** `n_w0` (search, last 12 months to today, UTC), `n_w1` (the 12 months before, ending the day before), and both again with `authorships.countries:ID`. Dates are computed at run time and stored.
- **Topics** (`src/lib/sources/openalex/topics.ts`): 5, curated in code, with these queries: AI generatif `"generative artificial intelligence"`, AI agent `"AI agent" OR "AI agents"`, keamanan siber `cybersecurity` (Technology); AI dalam pendidikan `"artificial intelligence in education"`, pembelajaran daring `"online learning"` (Education). The prompt asked for one example entry; these 5 replace it and want a content review, with each query tried by hand, since `search` matches loosely and a broad query overcounts. Only `query` leaves for OpenAlex, never a brand or user input (DM-5, BR-7).
- **Refresh** (`scripts/openalex-refresh.mjs`, `.github/workflows/openalex-refresh.yml` on the fork, daily 04:30 WIB): only topics older than `OPENALEX_REFRESH_INTERVAL_DAYS` (7) are counted, so a run cut short resumes the next day. `/rate-limit` before the run and every 20 counts; under `OPENALEX_BUDGET_FLOOR_USD` ($0.20) the run stops. A topic is written only when all four counts succeeded. While `SOURCE_OPENALEX_ENABLED` isn't `true` nothing is sent, not even `/rate-limit`. A refused key fails the job, which emails the owner. The job allows 45 minutes for a new account's pacing. About 20 count requests a week for 5 topics.
- **Storage** (`20261205090000_openalex.sql`): `openalex_derived.topic_stats` (topic, query, window, the four counts, refreshed at), one row per topic, server only, never joined with another schema; no title, abstract, author, DOI or work id. `openalex_purge_all()` (`npm run openalex:refresh -- --purge`) empties it. The line goes to `insight_evidence_context` (source `openalex`).
- **The cycle** (`src/lib/sources/openalex/context.ts`) only reads the stored counts, never OpenAlex, so the app needs no key. A trend matches the topic its earliest tag names, among topics of the trend's own categories, else the one its claim names; rows older than 30 days are ignored. No line when `n_w0` or `n_w1` is under `OPENALEX_MIN_BASE` (30); the Indonesia sentence only when both Indonesia counts reach it too.
- **Line**, composed in code, rounded and said with "sekitar", every number with its window: "Sekitar 12.000 karya ilmiah di OpenAlex menyebut AI generatif dalam 12 bulan terakhir (3 Des 2025–2 Des 2026), naik 38% dari sekitar 9.000 pada 12 bulan sebelumnya. Sekitar 640 di antaranya punya penulis dari institusi di Indonesia, naik 56% dari sekitar 410 pada 12 bulan sebelumnya." The model gets this line only, with a rule: name OpenAlex, keep the windows, never "terbukti", "efektif" or "bukti", never quality or Indonesian audience interest.
- **Card.** The line under "Mengapa penting" and "Data hitungan dari OpenAlex" under the sources, plain text, no logo; signed-in users only. Syarat, Privasi and `/en/privacy` name OpenAlex only while enabled.
- **Env:** `SOURCE_OPENALEX_ENABLED` (false), `OPENALEX_API_BASE`, `OPENALEX_API_KEY` (secret; already in `.env.local`), `OPENALEX_MAX_RPS` (10), `OPENALEX_BUDGET_FLOOR_USD` (0.20), `OPENALEX_MIN_BASE` (30), `OPENALEX_REFRESH_INTERVAL_DAYS` (7). The job reads repository secrets `OPENALEX_API_KEY`, `SUPABASE_SECRET_KEY` and variables `NEXT_PUBLIC_SUPABASE_URL`, `SOURCE_OPENALEX_ENABLED`.
- **Tests:** `npm run test:openalex` (20, on fixtures; no request reaches OpenAlex).
- **Check, 2 Dec 2026** (`npm run openalex:check`, run by the product owner): all three calls HTTP 200, so the Bearer header works.
  - `/rate-limit`: top-level `api_key, is_grandfathered, rate_limit`; `rate_limit` holds `daily_budget_usd` (1), `daily_remaining_usd` (1), `resets_at`, `resets_in_seconds`, `per_second_limits`, `endpoint_costs_usd`, prepaid and credit fields. No `X-RateLimit-*` headers on it.
  - Costs (`endpoint_costs_usd`): `search` $0.001 a call, `list` $0.0001, `singleton` free. A refresh of 5 topics is 20 search calls, $0.02 a week against a $1 daily budget.
  - `/works`: top-level `meta, results, group_by`; `meta.count` read as planned; headers `x-ratelimit-cost-usd, x-ratelimit-credits-used, x-ratelimit-limit, x-ratelimit-limit-usd, x-ratelimit-onetime-remaining, x-ratelimit-prepaid-remaining-usd, x-ratelimit-remaining, x-ratelimit-remaining-usd, x-ratelimit-reset` (the code reads none). No Retry-After on a normal answer.
  - `authorships.countries:ID` filters: "generative artificial intelligence", 3 Dec 2025 to 2 Dec 2026, 429,957 works worldwide and 17,830 with an Indonesia-affiliated author.
  - **The query overcounted.** 429,957 works on generative AI in one year is far above any plausible figure: `search` matches the words loosely, so it mostly counted "artificial intelligence" papers.
  - Still unverified: the 403 and 429 body shapes (the parser looks for the reason anywhere in the body).
- **Phrase test, 2 Dec 2026** (13 calls, $0.011; last 12 months): quotes make `search` a phrase. Loose against quoted: generative artificial intelligence 429,957 / 136,921; artificial intelligence in education 429,003 / 70,040; online learning 893,266 / 93,593. Also `"generative AI"` 414,197 (the short word "AI" barely narrows it), `"generative AI" OR "large language model"` 682,621, `autonomous AI agents` 108,976, `"AI agent" OR "AI agents"` 52,700, `cybersecurity` 132,590. So the queries became the quoted forms above. OpenAlex also searches full text, so even a quoted count is works that mention the topic, not works about it: the line says "menyebut", not "cocok dengan topik".

Checklist before `SOURCE_OPENALEX_ENABLED=true`:
- [x] Account and key created by a person (already in `.env.local`, 2 Dec 2026)
- [x] `npm run openalex:check` run by the product owner (2 Dec 2026), output above
- [x] OpenAlex's API terms judged safe for commercial use by the product owner (2 Dec 2026)
- [ ] Topics reviewed, each query tried by hand; tune `OPENALEX_MIN_BASE` after the first refresh (Indonesia counts will be much smaller)
- [x] `20261205090000_openalex.sql` applied by the product owner (2 Dec 2026). Checked: anon and authenticated have no use of `openalex_derived` and can't execute the three functions, the service role can; RLS on; the source check allows `openalex`
- [x] Fork: secret `OPENALEX_API_KEY` (piped from `.env.local`), variable `SOURCE_OPENALEX_ENABLED=true` (2 Dec 2026)
- [x] Vercel Production: `SOURCE_OPENALEX_ENABLED=true` (no key needed there) (2 Dec 2026); `LEGAL_EFFECTIVE_DATE` is already 2 December 2026
- [x] Topic queries narrowed to quoted phrases (2 Dec 2026); the line says the works mention the topic. [ ] Content review of each query

### Cycle generation gate (3 Dec 2026)

The first visit of the WIB day generates that day's cycle and saves it to the one shared database, with the settings of whatever served the visit. Three times that was the wrong place: an old production deployment without `SOURCE_FOOTBALLDATA_ENABLED` (26 Nov 2026, a sports trend lost its football line), and the local dev server with `.env.local` test flags (2 Dec 2026, Pinterest Malaysia sentences in 14 production recommendations; 3 Dec 2026, the day generated locally).
- **Rule** (`src/lib/insights/generationGate.ts`, called from `getRecentFeed` in `live.ts` before generating): only `VERCEL_ENV=production` reached on the production domain (the host of `APP_BASE_URL` or `VERCEL_PROJECT_PRODUCTION_URL`) generates. Old deployments on their own URLs, previews and local servers read the stored days and show "Tren hari ini hanya dibuat di situs utama Elias" until production's cycle is saved, then show it. With neither production host known, nothing generates (fails closed).
- **Local testing:** `CYCLE_GENERATE_LOCAL=true` in `.env.local` lets a local server generate, which writes to the shared database with local flags; use it only on purpose, and set it back.
- **Limit:** deployments built before this change don't have the gate. Their unique URLs are behind Vercel's login, so the risk is someone signed in opening one; deleting old deployments in Vercel removes it.
- **Tests:** `npm run test:cycle-gate` (5).

### Scheduled daily cycle (10 Dec 2026)

Before this, the first visit of the WIB day built that day's trends. A day nobody visited had none: 5 and 8 Dec 2026 are missing from the feed. A missed day can't be built later, because the charts, searches and news it reads are live.
- **Schedule** (`20261210090000_warm_cycle.sql`, applied 10 Dec 2026): pg_cron `warm-cycle` at 05:00 WIB, after the 04:30 source jobs, and `warm-cycle-retry` at 06:00 WIB. Both run `job_trigger.warm_cycle()`, which POSTs to `https://elias-demo.vercel.app/api/cron/warm-cycle` with `Authorization: Bearer <secret>`. Each call is logged in `job_trigger.dispatch_log` as `warm-cycle`; Elias's answer (202 = started) appears in `job_trigger.dispatch_status`.
- **Secret:** generated inside the database into Vault as `elias_cron_secret`, never in the repository, a log or chat. The product owner copies it into Vercel Production as `CRON_SECRET` (Sensitive). Until then the route answers 503 and the visit path keeps building the day.
- **Route** (`src/app/api/cron/warm-cycle/route.ts`, `maxDuration` 300):
  - Checks the bearer in constant time (`src/lib/cronAuth.ts`), then the cycle generation gate (production domain only).
  - Answers 202 at once and builds after the response with `warmTodaysCycle()` in `live.ts`.
  - That function does nothing when the day is stored; otherwise it builds through the same deduped `todaysCards` path a visit uses and saves the day. POST only.
- **Fallback:** if both calls fail, the first visit still builds the day as before. A failed build is retried by a visit after 10 minutes.
- **Time budget:** `CYCLE_DEADLINE_MS` 285 s, the trends call 170 s and the role calls 90 s, so the build finishes or fails cleanly before Vercel's 300-second limit (it was 6 min, 210 s and 120 s, which Hobby would have cut off).
- **Tests:** `npm run test:warm-cycle` (4).

### Job triggers (3 Dec 2026)

GitHub's scheduler started the source jobs on the fork 5 to 20 hours late and, from 2 Dec 2026 15:59 UTC, skipped every slot for most of a day (football, Steam, Hacker News, OpenAlex), while runs started by hand always went through. GitHub documents scheduled runs as best-effort, so the workflows no longer have a `schedule:`.
- **Trigger** (`20261207090000_job_triggers.sql`): Supabase `pg_cron` calls `job_trigger.dispatch('<workflow>.yml')` at each job's old time (UTC clock), which asks GitHub's `workflow_dispatch` API, through `pg_net`, to run the workflow on `main` with the input `scheduled=true`. A run started that way behaves as the schedule did: it meets the workflow's flag gate (`SOURCE_OFF_ENABLED`, `SOURCE_PINTEREST_ENABLED`, `SOURCE_OPENLIBRARY_ENABLED`), never dry-runs and never passes `--manual`. "Run workflow" by hand works as before.
- **Times (WIB):** one morning slot at **04:30** for football, Hacker News, OpenAlex and both Open Library jobs, before the first visit generates the cycle (since 3 Dec 2026, `20261208090000_job_trigger_times.sql`; football's snapshot then holds the overnight European results, and Hacker News runs once a day instead of every 6 hours, which is all the cycle reads). Steam stays at **20:00**, the evening peak, since counts at 04:30 would be the night-time low. Open Food Facts 03:00 on the 2nd of each month, Pinterest token Mondays 08:00.
- **Token:** Supabase Vault secret `github_actions_dispatch_token`, a fine-grained GitHub token for `BangKyy/Elias-Project` with Actions read and write only, created and stored by the product owner (3 Dec 2026). **Expires 2 Dec 2027 17:00 UTC (3 Dec 2027 00:00 WIB)**, as GitHub reports in its `github-authentication-token-expiration` header: renew it before then, or every trigger fails with 401. Never in the repository, a log or a chat.
- **Checking:** `select * from job_trigger.dispatch_status order by id desc limit 20;` in the SQL editor. Status 204 means GitHub started the run; 401/403 the token is missing, expired or too narrow; 404 a wrong workflow name or no access to the repository; 422 an unknown input; `no token in vault` in `error` means the secret isn't there. GitHub's answers stay about 6 hours (pg_net); log rows 30 days.
- **Server only:** schema `job_trigger` isn't exposed to the API; anon and authenticated can't use it or execute `dispatch`.

### Open Library (built and switched on 3 Dec 2026)

A context line on Arts cards the cycle already picked: how many works on a curated topic Open Library's catalogue holds and how many have an Indonesian edition, and, with trending on, how many of those works show rising activity among Open Library users against their own previous week and how many are active today. Not a card trigger, not a candidate source, not a Layer A backup, not a `SourceId`, so no picker, filter or coverage claim lists it (BR-5), never in the guest feed (BR-4). Activity comes from Open Library users worldwide: the "ind" scope narrows the works (those with an Indonesian edition), never the readers, so no line says anything about Indonesian readers or interest, the book market, sales, popularity or quality. Built from the Open Library Claude Code prompt; `claude/open-library-setup.md` (schema, reference adapter, thresholds, copy rules, calibration checklist) and the Europeana topic map it shares are not in the repository or Downloads, so all of it was written from the prompt alone.
- **Lead scope and the Local checkbox.** The prompt wants the brand's Local checkbox (`profiles.local_focus`) to pick the lead, but one shared cycle serves every brand, so the checkbox isn't known when a card is generated. Decided by the product owner (3 Dec 2026): the cycle stores both leads, `openlibrary` (global) and `openlibrary_ind` (works with an Indonesian edition) in `insight_evidence_context`, and the card shows the ind one to a signed-in reader whose brand has Local checked (`openLibraryLineFor`, which takes only the boolean, DM-5). The role calls get the global lead only. `getOpenLibraryContext(topicId, brandIsLocal)` exists for a per-brand caller and never calls Open Library.
- **Client** (`src/lib/sources/openlibrary/adapter.ts`, the only code that knows Open Library's answers): `GET /search.json` with `q`, `limit=1`, `fields=key` and the `OPENLIBRARY_USER_AGENT` header, one queue per process at `OPENLIBRARY_MAX_RPS` (1). 429 throws `OlRateLimited` and 403 `OlBlocked`, both stopping the run; other 4xx `OlQueryError`, no retry; 5xx, timeouts and malformed answers at most two retries with backoff, then `OlUnavailable`. `onResponse(status)` sees every response, retries included, for `run_log`. No other endpoint, no `sort=trending`, no dumps, no writes, never from another IP or worker.
- **Queries** (`buildQ`): the curated query, plus `AND language:ind` for the ind scope, `AND trending_z_score:{Z TO *]` for rising (Z = `OPENLIBRARY_TREND_MIN_Z`) or `AND trending_score_hourly_sum:[1 TO *]` for active.
- **Smoke test, 3 Dec 2026** (`npm run openlibrary:smoke`, run once by the build session as the prompt allowed, 8 requests a second apart, default User-Agent):
  - a. `q=batik` with `limit=1&fields=key`: HTTP 200, 990 works. Top-level keys `numFound, start, numFoundExact, num_found, documentation_url, q, offset, docs`; `numFound` and `num_found` both present, `numFoundExact` true on every query.
  - b. `(batik) AND language:ind`: 278, not more than (a).
  - c. `(harry potter) AND trending_z_score:{1 TO *]`: 6. d. `(harry potter) AND trending_score_hourly_sum:[1 TO *]`: 71. Both trending fields work.
  - e. Rising AND NOT active: 0, so for that topic rising works were a subset of active ones. One topic doesn't show it always holds, so `OL_RISING_SUBSET_VERIFIED` stays `false` and the line keeps two separate numbers.
  - f. A malformed query (unbalanced parenthesis): **HTTP 200, JSON, total 0**, not a 4xx. A broken query looks like a topic with no works; only the curated map keeps queries well formed.
  - g. `language:may` 10 against `language:ind` 278: Indonesian editions are mostly catalogued as `ind`.
  - h. An unknown field: **HTTP 500**, not JSON. A field Open Library drops would look like an outage (retried, then the run ends "failed" and alerts).
  - Still unverified: what 429 and 403 look like, whether `numFoundExact` is ever false, and the exact windows behind "previous week" and "today".
- **Storage** (`20261206090000_open_library.sql`): schema `openlibrary_derived`, server only, never joined with another schema: `topic_availability` (topic, scope, query, `n_all`, exactness, refreshed at), `topic_trend_snapshot` (captured at, topic, scope, rising and active counts with exactness, `z_min`), `run_log` (job, start, end, requests, status counts, outcome). No title, author, ISBN, OLID, cover URL or description, nothing about a brand or user. Every trend run deletes snapshots older than `OPENLIBRARY_TREND_RETENTION_DAYS` (30) and `run_log` rows older than 90 days; `openlibrary_purge_all()` (`npm run openlibrary:trend -- --purge`) empties both count tables.
- **Jobs** (`scripts/openlibrary-job.mjs`; `.github/workflows/openlibrary-availability.yml` daily 04:30 WIB, counting only topics older than `OPENLIBRARY_REFRESH_INTERVAL_DAYS` (30); `.github/workflows/openlibrary-trend.yml` daily 04:30 WIB, queued after availability; one at a time across both): one `run_log` row per run. An outcome other than "ok", or more than `OPENLIBRARY_RUN_ALERT_MONTHLY_REQUESTS` (6000) requests in 30 days, alerts: an `::error` annotation and a failed run, which GitHub emails to the owner (Elias has no other alert channel). A trend run stores nothing unless every count succeeded. Scheduled runs do nothing while `SOURCE_OPENLIBRARY_ENABLED` isn't `true`; a manual run (Run workflow, or `--manual`) always runs, for calibration.
- **The cycle** (`src/lib/sources/openlibrary/context.ts`) only reads the stored counts. An Arts trend (brand category `arts`) matches the topic its earliest tag names, else the one its claim names. `buildOlContext`: availability needs `OPENLIBRARY_MIN_TOTAL` (30), the ind count on its own threshold and never above the global one, and is ignored after twice the refresh interval; activity (only with `SOURCE_OPENLIBRARY_TRENDING_ENABLED=true`) needs a snapshot no older than `OPENLIBRARY_TREND_MAX_AGE_HOURS` (36), not in the future, with at least `OPENLIBRARY_TREND_MIN_ACTIVE` (10) active works, and keeps the rising count only from `OPENLIBRARY_TREND_MIN_RISING` (3). The ind lead holds only when the ind scope has usable activity (or, with trending off, a usable count). These thresholds are Elias's own; the setup document's weren't available.
- **Line**, composed in code, number first, "sekitar" when Open Library said a total is an estimate: "7 karya tentang batik naik aktivitasnya di antara pengguna Open Library dibanding pekan sebelumnya; 42 karya tentang batik aktif di antara pengguna Open Library hari ini. 990 karya tentang batik tercatat di katalog Open Library, 278 di antaranya punya edisi berbahasa Indonesia." The ind lead says "pengguna Open Library (pengguna global)". "naik" only for the rising count; availability never says naik, tren, populer or banyak dibaca. The role calls get the global line with a rule: never Indonesian readers or interest, the market, sales, popularity or quality.
- **Card.** The line under "Mengapa penting" and, under the sources, "Hitungan dari Open Library (openlibrary.org), proyek Internet Archive. Sinyal aktivitas berasal dari pengguna Open Library di seluruh dunia." Plain text, no logo; signed-in users only. Syarat, Privasi and `/en/privacy` name Open Library only while enabled.
- **Topics** (`src/lib/sources/openlibrary/topics.ts`, 9 since 9 Dec 2026; batik alone before): batik, wayang, gamelan dan karawitan, tenun dan songket, seni tari, seni lukis, puisi, kaligrafi, manga. Each query was tried on openlibrary.org with samples of the works it matches and kept only when they were about the topic; plain words where Indonesian titles carry the topic, `title:` where the word is also a name (Mel Tari). Counts that day (works, with an Indonesian edition): batik 991/278, wayang 877/546, gamelan 291/164, tenun 158/120, tari 1,116/467, seni lukis 423/219, puisi 1,910/1,182, kaligrafi 681/14, manga 15,641/14 (the last two will rarely have an ind lead). Left out: keris (also "Keri's War" and the author Keris Mas), anime and krises (Open Library stems `subject:anime` to "animal" and `subject:krises` to "crisis"), k-pop (22 works by subject, notebooks by keyword), dangdut, keroncong and angklung (under `OPENLIBRARY_MIN_TOTAL`). A test keeps the map well formed: unique ids, no name in two topics, balanced quotes and parentheses (a malformed query answers 0 works, smoke test f), only `title:` and `subject:` fields (an unknown field answers 500, smoke test h). The trend job sends 36 requests a day for 9 topics. Reuse the ids if Europeana is added.
- **Calibration** (`npm run openlibrary:calibrate`, read-only): for the last 7 days of snapshots, per scope, the share of topic-days passing both activity thresholds, the median rising/active ratio and the `z_min` values, then the rules. The setup document's rules (section 7 item 7) weren't available, so these are Elias's: keep Z where scope global passes on at least half of its topic-days with a median ratio under 0.5 (fewer passing days: lower Z; a ratio of 0.5 or more: raise it); turn `OPENLIBRARY_TREND_IND_ENABLED` off when under 20% of ind topic-days pass.
- **Env:** `SOURCE_OPENLIBRARY_ENABLED` (false), `SOURCE_OPENLIBRARY_TRENDING_ENABLED` (false), `OPENLIBRARY_TREND_IND_ENABLED` (true), `OPENLIBRARY_BASE`, `OPENLIBRARY_USER_AGENT` (`Elias/1.0 (+https://elias-demo.vercel.app)`), `OPENLIBRARY_MAX_RPS` (1), `OPENLIBRARY_TIMEOUT_MS` (15000), `OPENLIBRARY_MIN_TOTAL` (30), `OPENLIBRARY_REFRESH_INTERVAL_DAYS` (30), `OPENLIBRARY_TREND_MIN_Z` (1), `OPENLIBRARY_TREND_MIN_ACTIVE` (10), `OPENLIBRARY_TREND_MIN_RISING` (3), `OPENLIBRARY_TREND_MAX_AGE_HOURS` (36), `OPENLIBRARY_TREND_SNAPSHOT_INTERVAL_HOURS` (24; the workflow's schedule), `OPENLIBRARY_TREND_RETENTION_DAYS` (30), `OPENLIBRARY_RUN_ALERT_MONTHLY_REQUESTS` (6000). All in `.env.example`; no secret. The jobs read repository secret `SUPABASE_SECRET_KEY` and variables `NEXT_PUBLIC_SUPABASE_URL`, `SOURCE_OPENLIBRARY_ENABLED` and the optional `OPENLIBRARY_*`.
- **Tests:** `npm run test:openlibrary` (23: the prompt's 20 acceptance criteria plus topic matching, the topic map's shape and the alert line; fixtures and a fake fetch only, no request reaches Open Library).
- **Fit, 3 Dec 2026**: of the 50 trends stored then, none had the Arts category and one carried the `arts` brand tag. Lines will be rare until Elias picks up more arts trends.

Checklist before `SOURCE_OPENLIBRARY_ENABLED=true`:
- [x] `npm run openlibrary:smoke` run (3 Dec 2026), findings above
- [x] `20261206090000_open_library.sql` applied (3 Dec 2026; the jobs have written to it daily since)
- [x] Real Arts topics in `topics.ts`, each query tried by hand on openlibrary.org (9 Dec 2026, see Topics); the content team may still add or change some
- [x] Optional: `OPENLIBRARY_USER_AGENT` with a contact address, set by the product owner (fork variable, 3 Dec 2026)
- [ ] Trend job run daily for 7 days, then `npm run openlibrary:calibrate` and its rules applied (Z, and `OPENLIBRARY_TREND_IND_ENABLED`). Scheduled runs since 4 Dec 2026, so batik has 7 days on 10 Dec; the 8 topics added 9 Dec reach 7 days on 16 Dec, so a second calibration then covers them
- [ ] Indonesian-edition check: a few topics' `language:ind` counts compared by hand with what openlibrary.org shows
- [x] Flags per environment: Vercel Production `SOURCE_OPENLIBRARY_ENABLED` and fork variable `SOURCE_OPENLIBRARY_ENABLED`, both 3 Dec 2026. `SOURCE_OPENLIBRARY_TRENDING_ENABLED` was set the same day on both, before calibration, so activity numbers can already show under the uncalibrated Z of 1
- Deferred by the product owner, not part of this checklist: any permission request to Internet Archive or Open Library

### CoinMarketCap (built 9 Dec 2026; off)

A context line on Finance cards the cycle already picked: a crypto asset's price change in USD over 24 hours and 7 days according to CoinMarketCap, against the median of the top 100 assets, and its rank change over seven days from Elias's own snapshots. It is not a card trigger, a Layer A backup or a `SourceId`, so no picker, filter or coverage claim lists it (BR-5), and it never appears in the guest feed (BR-4). A card with no exact asset match ships without it.

Built from `coinmarketcap-full-claude-code-prompt.en.md` (product owner, 9 Dec 2026). `claude/coinmarketcap-setup.md` and the licence email were not available, so the schema, copy rules and response field names come from the prompt alone. The 18-item checklist in that document's section 7 could not be checked.

- **Client** (`src/lib/sources/cmc/adapter.ts`, the only code that knows CMC's answer):
  - One `GET /v3/cryptocurrency/listings/latest` per run: `start=1`, `limit=CMC_TOP_N` (200), one convert (USD), sorted by market cap.
  - The key goes only in the `X-CMC_PRO_API_KEY` header, spaced to `CMC_MAX_RPM`.
  - Errors:
    - 401: `SourceAuthError`.
    - 402 or 403: `SourcePlanError`.
    - 429 with error_code 1008: waits 60 s and retries once.
    - 429 with 1009, 1010 or 1011: `SourceQuotaExhausted`, no retry.
    - 5xx, timeouts and malformed answers: three attempts with backoff.
  - Parsing:
    - An answer whose `data` isn't an array is rejected.
    - `quote` is read as an array (first entry); an asset with an object-shaped quote is skipped.
    - Percent changes may be null.
  - Never reads price, market cap, volume, supply, platform, tags or the symbol.
  - Every field name and the type of error_code stay `TODO(verify)` until INPUT A (the human's `npm run cmc:smoke` output) proves them.
- **Storage** (`20261209090000_coinmarketcap.sql`, **not yet applied**): schema `cmc_derived`, server only, never joined with another schema.
  - `snapshot`: date, cmc_id, name, slug, rank and the two USD percent changes.
  - `market_aggregate`: Elias's median 24h/7d and advancers/decliners over the top 100, ignoring nulls.
  - `fetch_run`: environment, status, credit_count.
  - `asset_alias`: empty, TODO(review) for the content team.
  - Retention: each run deletes days older than `CMC_SNAPSHOT_RETENTION_DAYS` (30), and pg_cron `purge-old-cmc` does the same at 00:15 WIB while the source is off. `cmc_purge_all()` empties the data.
  - The line is stored in `insight_evidence_context` with source `cmc` (AR-9).
- **Job** (`scripts/cmc-job.mjs`, `.github/workflows/cmc-ingest.yml`, started by pg_cron `trigger-cmc-ingest` at 04:30 WIB with the other morning jobs):
  - No request while the fork's `SOURCE_CMC_ENABLED` isn't `true`.
  - With the flag on and `CMC_LICENSE_REF` or the key empty, the run fails (the licence gate).
  - Stops before the request once this environment's month-to-date credits reach `CMC_MONTHLY_CREDIT_CAP` (500).
  - Alerts are `::error` annotations plus a failed run, which GitHub emails to the owner. Alerts fire:
    - at once on an auth, plan or quota error;
    - after two failed runs in a row;
    - at 80% and 100% of the cap;
    - when no snapshot succeeded within `CMC_SNAPSHOT_MAX_AGE_DAYS` (2).
  - A failed run never touches the cards (V6).
- **The cycle** (`src/lib/sources/cmc/context.ts`) only reads `cmc_read_context()`.
  - **Matching:** a Finance trend (category `Finance` or brand category `finance`) matches by EXACT normalised name, slug or alias.
    - The earliest tag naming one asset wins, else the claim naming one; a longer name such as "Bitcoin Cash" is masked before "Bitcoin" is checked.
    - Never the symbol, never fuzzy, never a model.
    - Names of four characters or fewer, and names on `COMMON_WORD_NAMES` (TODO(review)), need a word from `CRYPTO_CONTEXT_WORDS` beside them (TODO(review); kept in `compose.ts` rather than `src/lib/glossary.ts`, which holds the do-not-translate terms).
  - **When there is no line:** the snapshot is older than `CMC_SNAPSHOT_MAX_AGE_DAYS`, or both changes are null.
  - **Rank change:** only with `CMC_MIN_HISTORY_DAYS` (7) of history and the asset present exactly seven days earlier; never "baru masuk".
- **Line** (`composeCmcLine`), deterministic:
  - Example: "−3,2% dalam 24 jam dan +5,1% dalam 7 hari: perubahan harga Bitcoin dalam USD menurut CoinMarketCap. Median 100 aset kripto teratas di CoinMarketCap pada periode yang sama: +1,0% dan +4,0%. 2 peringkat lebih tinggi di CoinMarketCap dibanding tujuh hari lalu."
  - Figures first; no emoji or exclamation mark; never rupiah, an Indonesian exchange, a prediction, a cause, a buy/sell/hold call, a target, a return, promotion or Indonesian popularity (`FORBIDDEN_COPY`). A name that could break these rules is never printed.
- **LLM switch:**
  - `CMC_LLM_PROCESSING_ALLOWED` (new, default false): no CMC field enters any prompt. Like TMDB's, the line is only stored and shown.
  - With true, the role calls get ` <cmc>line</cmc>` and `CMC_PROMPT_RULE` (`cmcPromptPart`).
- **Licence gate:** `cmcBootProblem` in `next.config.ts` fails the Vercel build when the flag is on and `CMC_LICENSE_REF` is empty on a deployment (`VERCEL_ENV`, `GITHUB_ACTIONS`). A local machine may test without it.
- **Card:** the line under "Mengapa penting" and, under the sources, "Perubahan harga dari CoinMarketCap (coinmarketcap.com)." Plain text, no logo; signed-in users only.
  - No Profile "Sumber data" block exists in Elias (source attribution lives on cards and in Syarat), so none was created.
  - Syarat and Privasi are **not** changed until CMC's written reply confirms Q1 and Q2 (`docs/legal/cmc-terms-applied.md`).
- **Scripts:**
  - `npm run cmc:smoke`: the human only; prints field names, types, statuses and credit counts, never values or the key.
  - `cmc:ingest-once`: local only.
  - `cmc:verify`: read-only.
  - `cmc:preview -- "<asset>"`: stored data only.
  - Each refuses in production and CI where the prompt says so.
- **Runbook:** `docs/runbooks/cmc-enable.md`. The Basic plan has one key and one 15,000-credit quota for every environment, so each environment has its own cap. "Staging" in Elias means the job collects for eight days with Vercel's flag still off.
- **Env** (all in `.env.example`, server only): `SOURCE_CMC_ENABLED` (false), `CMC_API_BASE`, `CMC_API_KEY` (secret), `CMC_LICENSE_REF`, `CMC_MAX_RPM` (10), `CMC_TOP_N` (200), `CMC_SNAPSHOT_RETENTION_DAYS` (30), `CMC_MIN_HISTORY_DAYS` (7), `CMC_SNAPSHOT_MAX_AGE_DAYS` (2), `CMC_MONTHLY_CREDIT_CAP` (500), `CMC_LLM_PROCESSING_ALLOWED` (false).
- **Tests:** `npm run test:cmc` (the prompt's 22; fixtures with synthetic values and a fake fetch, no request reaches CMC).

Checklist before `SOURCE_CMC_ENABLED=true`:
- [ ] CMC's written reply saved under `docs/legal/` and Q1–Q6 recorded in `docs/legal/cmc-terms-applied.md`; Q1 a clear yes and Q2 "fits", or the source stays off
- [ ] `npm run cmc:smoke` run by the product owner; its output given to the prompt as INPUT A; `TODO(verify)` items settled (trending must answer 403 on Basic)
- [ ] `20261209090000_coinmarketcap.sql` applied
- [ ] Syarat and Privasi list CoinMarketCap (after Q1 and Q2), reviewed legally
- [ ] Finance brand-safety rule decided by the product owner
- [ ] `asset_alias`, `COMMON_WORD_NAMES` and `CRYPTO_CONTEXT_WORDS` reviewed by the content team
- [ ] Eight days of snapshots with Vercel's flag off, `npm run cmc:verify` passing, lines reviewed with `npm run cmc:preview`

## MVP 5a — Live role-tailored analysis (OpenRouter free tier)

- [x] `POST /api/elias/insight` with `{ brandContext, trendTopic, userRole }`; signed-in only, brand id must be the caller's
- [x] Persona prompt (Ch. 4 voice, LN-1 glossary, restraint, no TikTok/Instagram claims); V3 enforced on the output
- [x] One request per call; model fallback via OpenRouter `models` routing, overridable with `OPENROUTER_MODELS`
- [x] Structured 429s: free daily cap vs. per-minute burst vs. per-user cap (`ELIAS_USER_DAILY_LIMIT`, default 10)
- [x] Server cache until midnight WIB + in-flight dedupe; client cache per tab session
- [x] Analysis panel on Beranda cards: Simpan ke Arsip (brief goes into the note), Salin Execution Brief
- [x] GDELT news context (`src/lib/gdelt.ts`): 3 headlines from the last 24h, fed into the prompt as data
- [x] GDELT safeguards: own 5.5s spacing, 5-minute backoff after a 429, 1h cache, never fails the insight
- [x] Keyword news falls back GDELT → Google News RSS → newsdata.io (`qInMeta`, by relevance, last 48h; `q` also matches article bodies and found the keyword in no title). A newsdata.io answer is labelled "12–48 jam lalu" on the brief and email, and the prompt never calls it today's news
- [x] Card shows `// CONTEXT: GDELT VERIFIED` with the headlines as links, or a plain note when news is unavailable
- [ ] Not yet seen live: a GDELT answer with articles (the dev IP was rate-limited throughout testing)
- [x] YouTube trending chart (`src/lib/youtube.ts`, Indonesia top 3, 1 unit/call, 1h shared cache), fetched in parallel with GDELT
- [x] Card: `ARCHETYPE // ROLE` and `// SOURCE` badges, So what, Make It Today brief, context accordion with thumbnails
- [x] Response also carries `result`, `recommendation_status` (EXECUTE_TODAY / WATCH / SKIP), `action_format`, `youtubeData`
- [x] Full chain verified live once (YouTube + OpenRouter; GDELT degraded to its note)
- [x] Server cache and per-user cap shared in the database (`elias_insight_cache`, `elias_usage` with the atomic `take_elias_budget`, `20261104130000_elias_insight_cache.sql`), so every server instance sees the same answers and limit. Process memory is only the fallback when `SUPABASE_SECRET_KEY` is missing (local dev), and then each instance counts on its own

Env: `OPENROUTER_API_KEY` (required), `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SITE_NAME`, optional `OPENROUTER_MODELS`, `OPENROUTER_CYCLE_MODELS` (daily cycle), `ELIAS_USER_DAILY_LIMIT`.

## MVP 6 — Email digest · Phase 1 · ED-1 to ED-5

Env: `QSTASH_TOKEN`, `QSTASH_CURRENT_SIGNING_KEY`, `QSTASH_NEXT_SIGNING_KEY`, `APP_BASE_URL`, `RESEND_API_KEY`, `EMAIL_FROM`, optional `EMAIL_TEST_RECIPIENT`, `ELIAS_DEV_TOOLS`.

- [x] Web push groundwork: `web-push` + types installed; VAPID pair (`NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`) checked as matching
- [ ] Web push is a second channel next to email: confirm against ED-1 ("single email channel adapter") before building it out
- [ ] Verify a sending domain in Resend: the sender is on `resend.dev`, which only delivers to the Resend account owner's own address

- [x] QStash receiver `POST /api/cron/daily-briefing`: signature verified on the raw body and `APP_BASE_URL` (current + next key), acknowledges with "nothing sent" until the pipeline exists
- [x] On-demand test: `POST /api/test/trigger-briefing` + `/dev/briefing` page runs GDELT + YouTube → OpenRouter → Resend now; dev only (or `ELIAS_DEV_TOOLS=1`), signed-in, own address or `EMAIL_TEST_RECIPIENT` only, counts against the per-user cap
- [x] Briefing email template (`src/lib/elias/briefingEmail.ts`): dark memo, claim first, one action, sources last; all model/source text escaped
- [ ] On-demand test run end to end with a real session (needs a signed-in click on `/dev/briefing`)
- [ ] QStash schedule created (needs a public `APP_BASE_URL`; QStash cannot reach localhost)
- [ ] Single email channel adapter (ED-1)
- [ ] Cadence follows Always On; zero-send path tested (ED-2, ED-4)
- [ ] Briefing-memo template that opens with a claim (ED-3, V2)
- [ ] Every send resolves one `brand_profile_id` + one recipient (ED-5)

## MVP 7 — Chat with Elias · V1 (moved from Phase 2)

- [ ] Surface exists, follow-up on a card; full spec still open

Scope (decided 23 Nov 2026): for now Chat is only a follow-up on a card, not free-form questions.

- [x] Opened from a card only: an "Tanya Elias" action on the card (Beranda, and Arsip for saved trends); no empty chat box, and no entry from the header's Chat link without a card (it lists the user's earlier card threads instead)
- [ ] Every thread belongs to exactly one card: `card_snapshot` is required
- [ ] Questions off the card's topic get a short refusal in Elias's voice that points back to the card (system prompt plus an output check), so the chat doesn't turn into a general assistant on the free quota
- Free-form questions may come later; they would need their own grounding (no card to anchor the answer) and their own limits

Moved into V1 (decided 23 Nov 2026, reversing the earlier "Phase 2, not V1" call the same day): with few users, 50 OpenRouter requests a day is enough for a guarded first version. Built before the morning email (MVP 6) and the scheduled cycle build, which can still be added after it without rework, because:

- Every model request (cycle, analysis, chat, email) is counted in one shared ledger with a reserve chat can never touch (see Shared request ledger below), so chat can't starve the 05:00 cycle or the morning email. OpenRouter's quota resets at 07:00 WIB, so an evening of chat would otherwise leave nothing for a 05:00 cycle
- They don't share code or tables with Chat; the email and scheduled cycle keep their own blockers (a public URL for QStash, a verified Resend domain)
- Order of work: shared request ledger → chat tables, RLS and 30-day purge → chat API route (sign-in, caps, card loaded on the server) → "Tanya Elias" on cards and the chat screen → Privacy and Terms updated, header link switched on

Also to handle while building it:

- [x] Model list: chat asks for the same strict JSON as an analysis (`{ reply, onTopic }`), so it runs on the same free models; `OPENROUTER_CHAT_MODELS` overrides them. The `onTopic` flag lets the code, not only the prompt, swap an off-topic answer for a fixed short refusal
- [x] Slow free models: a clear "Elias sedang menulis… model gratis kadang butuh sampai satu menit" state; the route allows 120 s (Vercel Hobby stops a function at 300 s). No streaming yet: the strict-JSON reply arrives whole
- [x] A card sent from the browser (Arsip entries older than 5 days) passes known fields only, each clipped, and is treated as data; Beranda cards are loaded on the server by `insight_id`

### Chat API route (built 23 Nov 2026)

`POST /api/chat` (`src/app/api/chat/route.ts`, logic in `src/lib/elias/chat.ts`) with `{ threadId }` for a follow-up, or `{ insightId, card? }` for the first message on a card, plus `message`:

- [x] Signed-in users who finished onboarding only: guests get 401 (checked locally), an unfinished profile 403
- [x] Message 1 to 1,000 characters; per conversation `ELIAS_CHAT_THREAD_LIMIT` (default 5) of the user's messages, then 429 `thread_limit`
- [x] The card: from the thread (RLS shows only the user's own), else the stored Beranda card, else the Arsip entry the browser sent; 404 when none
- [x] A `chat` request from the shared ledger (5 per user, 15 in total, never the reserve); 429 `user_limit` or `daily_limit`, and given back when no model answered
- [x] The last 8 messages and the card go to the model, the brand from the database (never the request); the reply gets the V3 / LN-1 clean-up with line breaks kept
- [x] Thread and both messages saved only once Elias answered, with the secret key, so a failed call leaves no empty thread
- [x] End-to-end test while signed in, on the local dev server (23 Nov 2026): an on-topic question got an answer in voice with the restraint a sensitive topic needs, an off-topic one got the fixed refusal, both counted as `chat` in the ledger and saved in one thread. "Hapus percakapan" not yet tried in the browser (its RLS rule is tested)

### Chat screen (built 23 Nov 2026)

- [x] `/chat`: the user's conversations, newest first (RLS), each with its card's verdict and title; an empty state that points to Beranda and Arsip
- [x] `/chat/baru?kartu=<id>`: a new conversation from "Tanya Elias". A Beranda card is read on the server; an older card comes from this device's Arsip and is sent with the first message; neither gives "Kartu ini tidak ditemukan" with links back. Nothing is saved until Elias's first reply, then the page moves to `/chat/<id>`
- [x] `/chat/<id>`: the conversation (`src/components/chat/ChatView.tsx`): the card on top, a note that messages are kept 30 days and processed through OpenRouter (so no confidential information), three starter questions on an empty conversation, "Sisa N pesan di percakapan ini", Ctrl+Enter to send, a failed send puts the message back in the box, and "Hapus percakapan" with a confirm step. Another user's id is a 404
- [x] "Tanya Elias" (`src/components/chat/AskEliasLink.tsx`) on Beranda cards for signed-in users, and on Arsip entries for account holders
- [x] Reply hierarchy (`src/components/chat/ReplyText.tsx`): the model still writes plain text, and the bubble reads its shape. The answer (first sentence) is larger and semibold, numbered and bullet lists get red mono markers, and a short "Label:" opening a line or list item is bold. The prompt asks for that shape: the answer alone on the first line, then paragraphs or a numbered list of "Label: ..." items (`chatPromptVersion` 2026-11-23.2). Older replies still render, at worst as plain paragraphs
- [x] Behind a switch until step 5 (`src/lib/chatFeature.ts`): open in development, and in production only with `NEXT_PUBLIC_CHAT_ENABLED=1`. Until then production shows the header item as "Segera", hides "Tanya Elias", and `/chat` pages are 404. `/api/chat` itself is live (guests get 401) but nothing calls it
- [x] Step 5a, Privacy and Terms (23 Nov 2026). The Chat passages follow `chatEnabled`, so the pages never describe Chat before it opens:
  - Privacy: chat messages and the card copy (with its Arsip note) are collected, why, that OpenRouter receives the card, recent messages and the new one, that some free model providers may log or train on prompts (so no confidential, customer or other people's data), 30-day retention and Hapus percakapan, removed with the account, readable only by their owner
  - Terms: a "Chat dengan Elias" section (one card only, signed-in and onboarded users, off-topic questions turned back, per-day, per-conversation and shared limits, AI replies can be wrong, no confidential information), Chat added to the not-allowed uses, and dropped from the "Segera" list
  - Already live, whatever the switch: the ledger is described (each model request's kind, account and time, no content, kept 30 days, unlinked from a deleted account), replacing "only today's analysis count"
  - `LEGAL_EFFECTIVE_DATE` is 23 November 2026; set it to the day Chat is switched on
- [x] Step 5b: `NEXT_PUBLIC_CHAT_ENABLED=1` set in Vercel (Production) on 23 Nov 2026 and deployed; Chat is open in production. `LEGAL_EFFECTIVE_DATE` stays 23 November 2026
- [ ] Chat errors kept somewhere that outlives Vercel Hobby's 1-hour logs
- [ ] Preview deployments have no env vars, so chat is tested locally or on production against the one database

### Chat feedback (built 23 Nov 2026)

A thumbs up or down on each Elias reply. It trains nothing: the free models belong to their providers and never see it. It shows which replies miss, so the prompt (`systemPrompt` in `src/lib/elias/chat.ts`) and the model list (`OPENROUTER_CHAT_MODELS`) can be tuned, and bad replies become test cases.

- [x] Migration `20261123130000_chat_feedback.sql`, columns on `chat_messages`:
  - `model`: the OpenRouter model that wrote the reply
  - `prompt_version`: `chatPromptVersion` in `chat.ts`; bump it whenever the prompt, the schema or `cleanReply` changes
  - `rating`: 1 or -1
  - `reason`, only on a thumbs down: `generic`, `off_brand`, `wrong_facts` or `unanswered`
  - `rated_at`, set by a trigger
- [x] RLS: the thread's owner may update only `rating` and `reason`, only on Elias replies in their own thread (DM-6); user messages can never carry a rating. Tested in PGlite (18 checks), with the chat-table checks still passing
- [x] The chat route saves the model and prompt version with each reply and returns the reply's id
- [x] Screen (`src/components/chat/ReplyActions.tsx`): a copy button under every reply ("Tersalin" for 2 seconds, "Gagal menyalin" without clipboard access), then thumbs under each saved reply; tapping the chosen one again clears it; a thumbs down offers "Terlalu umum", "Tidak sesuai brand", "Salah fakta", "Tidak menjawab" (optional). Saved straight away, put back if the save fails
- [x] Privacy: replies are stored with their model, ratings with their message, used to improve Chat, never sent to OpenRouter; the browser may change only ratings
- [ ] Ratings go with their thread after 30 days. Keeping them longer needs a copy without the user or the card's Arsip note, and a Privacy update; decide once there are enough ratings to read
- [ ] A way to read them: for now a SQL query in the Supabase editor (`select model, prompt_version, rating, reason, content from chat_messages where rating is not null`)
- [ ] Highly rated replies as examples in the prompt only within the same brand, or rewritten without brand details (DM-6)

### Chat history (decided 23 Nov 2026)

Saved for signed-in users, scoped to the brand, time-limited and deletable. Guests can't use Chat at all (see below).

- Prerequisite: the minimal MVP 4 split (`brand_profile`) first, so history is keyed to `brand_profile_id` from day one (DM-4) instead of `profiles` — built 23 Nov 2026, see MVP 4
- Chat tables use `public.can_access_brand(brand_profile_id)` in their RLS policies, so no thread or message of one brand is ever served for another (DM-6)
Built and applied 23 Nov 2026 (`20261123120000_chat_tables.sql`); checked on the full migration chain in an in-memory Postgres (23 checks), then on the live database: guests get 401, and a thread on another user's brand is refused by the trigger:

- [x] `chat_threads`: `id`, `brand_profile_id`, `user_id`, `insight_id` (text, nullable and without a foreign key: the card may already be purged, or live only in Arsip on the device), `card_snapshot` jsonb not null (a JSON object of at most 20,000 bytes), `created_at`, `last_message_at` (moved by every new message)
- [x] `chat_messages`: `thread_id`, `role` (`user` | `elias`), `content` (1 to 4,000 characters), `created_at`
- [x] RLS through `can_access_brand`, and only the thread's own user: zero cross-brand hits (DM-6). A trigger also refuses a thread whose user doesn't own its brand, even when the server writes with the secret key
- [x] Clients only read their threads and delete them; every write comes from the chat API route with the secret key, so no one can plant "Elias" replies in their own history. Guests (`anon`) get no access at all
- [x] Account deletion cascades to threads and messages (through `auth.users` and the brand profile)
- [x] Retention 30 days of inactivity, purged at 00:20 WIB by pg_cron `purge-old-chat-threads`; "Hapus percakapan" deletes a thread at once, its messages with it
- [x] Applied `20261123120000_chat_tables.sql`
- Guests can't use Chat (decided 23 Nov 2026): it is only for signed-in users who finished onboarding, since every chat needs a brand profile and guests would spend the shared free quota. Enforced at every layer:
  - [ ] Page: `/chat` stays out of `publicPaths` in `src/proxy.ts`, so guests are sent to `/login` and signed-in users must finish onboarding first (already true; a comment there guards it)
  - [ ] API: `/api/` routes skip the proxy's sign-in check, so the chat route answers 401 without a session, like `/api/elias/insight`
  - [ ] Database: chat tables grant nothing to `anon`, and their policies are `to authenticated` with `can_access_brand`
  - [x] Header: for guests the Chat link leads to sign-in (through the proxy) instead of a chat screen; `/chat`, `/chat/baru` and `/chat/<id>` all redirect guests to `/login` (checked locally)
- [ ] Only the last 6–10 messages plus `card_snapshot` go to the model, not the whole thread (free-model context and latency)
- [ ] Own daily limit per user: see Chat message limits below
- [ ] Stored user text is resent as data, never instructions; V3 output rules enforced in code as for insights
- [ ] Privacy and Terms updated before launch: messages are stored for 30 days and sent to OpenRouter (today's Privacy page says only brand information is); a one-line note in the chat UI not to type confidential information
- [ ] Check each model in `OPENROUTER_MODELS` for prompt logging or training by its provider (free-tier providers may do either); UU PDP (No. 27/2022) needs purpose, retention period and deletion, covered above

### Chat message limits (decided 23 Nov 2026)

Every chat message is one OpenRouter request from the same account-wide daily pool as the cycle (8 a day, more on retries),
card analyses (`ELIAS_USER_DAILY_LIMIT`, default 10 per user) and the morning email. A per-user cap alone can't protect
that pool, so chat also gets a global cap and the cycle keeps a reserved share.

| | Free tier today (50 requests/day) | After a one-time $10 OpenRouter credit (1,000/day) |
|---|---|---|
| Per user per day | 5 | 20 |
| Per conversation | 5 | 10 |
| All chat, all users | 15/day | ~600/day |
| Reserved for cycle, retries, email | 25 | ~100 |

- At 50/day Chat is a demo only. The $10 credit is a one-time top-up that lifts the free-model daily cap to 1,000 (OpenRouter policy as understood on 23 Nov 2026; check their limits page before relying on it)
- [ ] Chat has its own per-user budget, separate from card analyses, so chatting never blocks analysing a new card (`ELIAS_CHAT_DAILY_LIMIT`, counted in the shared ledger)
- [ ] Global chat cap per day (`ELIAS_CHAT_TOTAL_LIMIT`), checked in the shared ledger with the reserve, so the share kept for the cycle and email is never spent on chat
- [ ] A failed answer (the model never replied) gives the unit back through the ledger, as analyses do

### Shared request ledger (decided 23 Nov 2026)

One table, `model_requests`, records every OpenRouter request by kind (`cycle`, `analysis`, `chat`, `email`), so one place knows the day's total. `take_model_request` checks and records a request in one locked step, so two server instances can't both take the last unit; `refund_model_request` gives it back when no model answered (429 or 503).

- The account-wide total (`OPENROUTER_DAILY_LIMIT`, default 50) counts OpenRouter's own day, from 00:00 UTC (07:00 WIB). Per-user limits count the WIB day, like the Elias cache
- `cycle` and `email` may use the whole total; `analysis` and `chat` stop `ELIAS_RESERVED_REQUESTS` (default 25) short of it, so the cycle and the morning email always have their share
- Per kind: `analysis` per user `ELIAS_USER_DAILY_LIMIT` (10); `chat` per user `ELIAS_CHAT_DAILY_LIMIT` (5) and in total `ELIAS_CHAT_TOTAL_LIMIT` (15)
- Rows carry only the kind, the user and the time, never content; a deleted account's rows keep counting for the day (`on delete set null`). Purged after 30 days by pg_cron `purge-old-model-requests`
- Without `SUPABASE_SECRET_KEY` (local dev) or when the database can't be reached, each server instance counts in memory, as before
- [x] Ledger, cycle and analyses on it (`20261123110000_model_request_ledger.sql`, `src/lib/modelLedger.ts`)
- [ ] Apply the migration, then deploy. Deploying first is safe too: until it exists every take falls back to memory
- [ ] `elias_usage`, `take_elias_budget` and `refund_elias_budget` are no longer used once deployed; drop them in a later migration
- [ ] Chat and the morning email take `chat` and `email` requests when they are built
- [ ] Resets at midnight WIB, like the analysis limit and the Elias cache. OpenRouter's own quota resets at 07:00 WIB (00:00 UTC), which is why the reserve matters
- [ ] Per-minute bursts (free models allow ~20 requests/minute) get their own "coba lagi sebentar" message, apart from "limit reached"
- [ ] The UI shows what is left ("Sisa 12 pesan hari ini") and, at the limit, says so plainly in Elias's voice with the reset time
- Limits are per user for now; whether an agency workspace shares one budget is decided with `workspace_invite` (DM-7)
- If chat moves to paid models, the limit becomes a cost question and the number of history messages sent per request is the main lever

## Hosting — known gaps (no own domain or VPS yet)

Production runs on Vercel Hobby at `https://elias-demo.vercel.app` (project `elias`). Until there is a domain
or a server, these stay open and are accepted for now:

- [x] Daily cycle built on a schedule (10 Dec 2026, see Scheduled daily cycle), not only by the first visitor of the WIB day
  - `CYCLE_DEADLINE_MS` is 285 s (sources ~20 s, trends call 170 s, role calls 90 s), under Hobby's 300-second function limit
- [ ] Google Trends is captured only on visits, so quiet hours (mostly night) are missed
- Plan once unblocked: QStash schedules `POST /api/cron/warm-cycle` daily ~05:00 WIB (`0 22 * * *` UTC) and `POST /api/cron/capture-trends` hourly, both signature-checked like `/api/cron/daily-briefing`, awaiting their work and answering 500 on failure so QStash retries. Vercel Cron on Hobby runs once a day only, so it can't do the hourly capture
  - QStash only needs a public URL, so `elias-demo.vercel.app` would already do; `APP_BASE_URL` must then be that URL, not localhost
- [ ] Email only reaches the Resend account owner: a sending domain can't be verified without an own domain (see MVP 6)
- [ ] Supabase Auth Site URL and Redirect URLs must include `https://elias-demo.vercel.app/auth/callback`, or confirmation and email-change links point at localhost
- Runtime logs are kept 1 hour on Hobby, so a failed overnight cycle leaves no trace by morning
- [x] Production secrets in Vercel marked Sensitive (23 Nov 2026): `SUPABASE_SECRET_KEY`, `OPENROUTER_API_KEY`, `YOUTUBE_API_KEY`, `QSTASH_TOKEN`, both QStash signing keys, `RESEND_API_KEY`, `VAPID_PRIVATE_KEY`

## Cross-cutting

- [x] Do-not-translate glossary lookup (LN-1), built 23 Nov 2026 with the seed list in `src/lib/glossary.ts` standing in for 2.13
  - `cleanCopy` (every text field of cycle cards and Elias analyses) maps clear Indonesian translations back to the English term: "ajakan bertindak" → "CTA", "kesadaran merek" → "brand awareness", "takarir" → "caption", "korsel" → "carousel", and so on
  - Only phrases that mean the marketing term and nothing else. "kampanye", "wawasan", "sudut pandang", "cerita", "umpan", "video pendek" and "tren" stay, and "keterlibatan" / "jangkauan" are only replaced next to an audience or a post, so "keterlibatan pejabat" and "di luar jangkauan" are untouched. Card tags are skipped: they are news search keywords
- [ ] Open Question 2.13 still needs its answer: the final term list and who maintains it. Edit `doNotTranslate` and `translations` in `src/lib/glossary.ts` when it lands
- [ ] Copy lint: no emoji, no exclamation marks, claim-first openings (V2, V3). The legal pages are checked for the first two (`npm run test:legal-pages`)
- [x] Legal pages for the Pinterest API application (26 Nov 2026): one config, `src/lib/legal.ts`, holds the operator (Sumur Creative, agensi kreatif di Yogyakarta), the Instagram URL, the contact email, the one effective date (26 November 2026) and `PINTEREST_INTEGRATION_LIVE = false`
  - `/en/privacy`: the English policy (sections 1–13 of the draft) for the Pinterest Developer form, public, `lang="en"`, indexable, linked from nowhere; its English copy lives only in `src/components/legal/privacyEnContent.tsx` (LN-1). The proxy lets guests through
  - `/privasi` and `/syarat` name Sumur Creative as developer and operator with its contacts and list Pinterest Trends API as "sedang diintegrasikan" (no Pinterest data read); `/privasi` has a Pinterest Trends API section matching the English section 6, and now lists Open Food Facts too while it is on. The footer reads "© 2026 Sumur Creative. Elias dikembangkan oleh Sumur Creative, agensi kreatif di Yogyakarta, Indonesia."; the sign-up and login consent sentence links Ketentuan Layanan and Kebijakan Privasi
  - Tests: `npm run test:legal` (sources: one definition, no link to /en/privacy, English copy in its module, Pinterest only on legal pages) and `npm run test:legal-pages` (rendered, against `BASE_URL`)
  - Claim-check against code and the live database: 30-day AI request logs and Chat purges, the analysis cache expiring at midnight WIB (purged 00:10), no stored coordinates (only BigDataCloud sees them, from the browser), hashed passwords in Supabase Auth, no analytics or ad trackers: all hold
  - [ ] Open: Pinterest's storage rules vs. cards that would carry a Pinterest keyword (the draft's "Open point"); switch `PINTEREST_INTEGRATION_LIVE` on only with the adapter live and API access approved. The English section 5 names PubMed, football-data.org and Open Food Facts as in the draft, not by their flags, so it needs an edit if one is switched off
