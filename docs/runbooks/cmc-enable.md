# Enabling CoinMarketCap

For the product owner. CoinMarketCap (CMC) adds one line to some Finance cards: a crypto asset's USD price change over 24 hours and 7 days, against the median of the top 100. The code is built and **off** everywhere. Turning it on is done by you, in the GitHub and Vercel dashboards, in the order below. Claude Code never calls CMC and never sees the key.

## Before you start

- `docs/legal/cmc-terms-applied.md` shows no blocking item. In particular, CMC confirmed in writing commercial use under Basic (Q1) and that the "personal, non-business use" clause fits Elias (Q2).
- The product owner has decided the Finance brand-safety rule.
- The migration `supabase/migrations/20261209090000_coinmarketcap.sql` is applied in Supabase. It creates `cmc_derived`, the daily purge and the 04:30 WIB trigger.

## 1. One key, one quota, a cap per environment

The Basic plan has **one** API key. Every environment that ever calls CMC shares it, along with the 15,000 credits a month: the GitHub job, and your machine when you run the smoke test or the one-off ingest.

Each environment counts its own credits in `cmc_derived.fetch_run` against its own `CMC_MONTHLY_CREDIT_CAP`. Keep the caps well under 15,000 combined:

| Environment | Where to set it | Suggested start |
|---|---|---|
| GitHub job (`actions`, the daily ingest) | repository variable `CMC_MONTHLY_CREDIT_CAP` | 500 |
| Your machine (`local`, smoke and one-off runs) | `.env.local` | 100 |

The Vercel app never calls CMC: it only reads what the job stored, so it needs no key and no cap.

## 2. Where the key lives

- **GitHub:** repository secret `CMC_API_KEY`.
- **Your machine:** `.env.local`, only while you run `npm run cmc:smoke` or `npm run cmc:ingest-once`. Remove it afterwards.
- **Never** on Vercel, in chat, tickets, screenshots or logs.

If the key leaks, regenerate it in the CMC developer portal and replace it everywhere it is stored. With one key, a leak affects every environment.

## 3. Smoke test (once, on your machine)

1. Put `CMC_API_KEY=...` in `.env.local`.
2. Run `npm run cmc:smoke`. It makes three calls and prints only statuses, error codes and their types, credit counts and field names: no values, no key.
3. Paste the whole output into INPUT A of the CoinMarketCap prompt and run the prompt again. That settles the `TODO(verify)` items.

## 4. Collect before showing (Elias's "staging")

Elias has no separate staging deployment, and every environment shares one database. Staging is therefore a period when the job collects snapshots while the cards still show nothing.

1. In GitHub repository variables, set `CMC_LICENSE_REF` (for example `docs/legal/<reply file>.md`) and `SOURCE_CMC_ENABLED=true`. Leave Vercel's `SOURCE_CMC_ENABLED` unset or `false`.
2. Optionally run one ingest now: `npm run cmc:ingest-once` (needs `SOURCE_CMC_ENABLED=true`, `CMC_LICENSE_REF` and the key in `.env.local`). Or wait for the 04:30 WIB run.
3. Run `npm run cmc:verify` (add `-- --environment local` for your own runs). It prints PASS or FAIL for: forbidden columns, at least one snapshot, snapshot age, the last seven runs, and this month's credits.
4. Review the copy with `npm run cmc:preview -- "Bitcoin"` and a few more assets. This reads stored data only.
5. Let the job run for **at least eight days**, so the seven-day rank change can appear.

## 5. Production

Do this only when the final report shows no BLOCKED item and the Finance brand-safety rule is decided.

In Vercel Production, set:
- `SOURCE_CMC_ENABLED=true`
- `CMC_LICENSE_REF`: the same reference as on GitHub. Without it the build fails on purpose, and the deployment already running stays as it was.
- `CMC_LLM_PROCESSING_ALLOWED=true`: only if CMC answered Q5 "permitted" in writing.

Then redeploy. The next day's Finance cards that name an asset carry the line.

## 6. Rollback

Set `SOURCE_CMC_ENABLED=false` in Vercel (and on GitHub to stop the requests), then redeploy. Cards ship without the CMC line. Stored snapshots stay until the daily purge removes them after 30 days.

To delete them at once, run `select public.cmc_purge_all();` in Supabase. Lines already saved on past cards stay in the archive, as other sources' lines do.

## 7. Reading the alerts

Every alert is an annotation `CoinMarketCap <kind>` on a **failed** GitHub run, which GitHub emails to you. Alerts carry only the kind and counts, never the key, headers or response bodies.

| Kind | Meaning | What to do |
|---|---|---|
| `licence_gate` | The flag is on, but `CMC_LICENSE_REF` or the key is empty | Set the missing value, or turn the flag off |
| `auth_error` | CMC refused the key (401) | Check or regenerate the key; Elias never tries another key |
| `plan_error` | The plan doesn't cover the call (402/403) | Check the plan in the CMC portal |
| `quota_exhausted` | A CMC credit limit was reached (429 with 1009–1011) | Wait for the reset or lower the caps |
| `consecutive_failures` | Two runs in a row failed (5xx, timeouts, malformed answers, rate limit) | Check CMC's status; one failed run alone doesn't alert |
| `credits_80` | 80% of this environment's monthly cap is used | Plan ahead; the job still runs |
| `credit_cap_reached` | 100% is used | The job stops until next month or a higher cap |
| `stale_snapshot` | No successful snapshot within `CMC_SNAPSHOT_MAX_AGE_DAYS` (2) | Cards show no CMC line until a run succeeds |
