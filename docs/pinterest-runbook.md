# Pinterest Trends — smoke test runbook

For the person who sets Pinterest up by hand, once Trial access is approved. Nothing here turns a flag on in production: that waits for the checklist in `docs/MVP.md` (Pinterest Trends).

**Read first:** the Trends API does **not** serve Indonesia. The live API rejected `ID` on 30 Nov 2026 (`docs/pinterest-verification.md`), so Elias read Malaysia (`MY`) until 2 Dec 2026 and now reads the United States (`US`), the default. While `PINTEREST_REGION` holds an unlisted region, the daily cycle doesn't call Pinterest at all.

## 1. Register the redirect URI

In the Pinterest app's **Configure** tab, the redirect URI must match `PINTEREST_REDIRECT_URI` character for character. Elias's is registered without a trailing slash:

```
http://localhost:8085
```

With a trailing slash, Pinterest refuses the redirect.

## 2. Apply the migration

Apply `supabase/migrations/20261130090000_pinterest.sql`. It creates:

- `pinterest_auth.oauth_token`: one encrypted token row, server only.
- `public.insight_pinterest`: one score per card, readable by signed-in users.

## 3. Set the env vars locally

In `.env.local` (never committed; see `.env.example`):

| Variable | Value |
|---|---|
| `PINTEREST_APP_ID` | App id from the Pinterest app page |
| `PINTEREST_APP_SECRET` | App secret. Secret: never paste it anywhere else |
| `PINTEREST_REDIRECT_URI` | `http://localhost:8085` |
| `PINTEREST_TOKEN_ENCRYPTION_KEY` | Generate it with `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Secret. If it is lost, rerun step 4 |
| `PINTEREST_REGION` | `US` |

`NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SECRET_KEY` are already there.

## 4. Run the OAuth bootstrap

```
npm run pinterest:oauth
```

1. Open the URL it prints.
2. Sign in to the Pinterest account that owns the app, and approve.
3. The browser lands on `http://localhost:8085` and says to close the tab.

The terminal prints the expiry times of the access token (30 days) and the refresh token (60 days), never the tokens. It asks only for `user_accounts:read`. If Pinterest grants anything broader, nothing is stored.

## 5. One manual Trends call for Indonesia and one for the US

```
npm run pinterest:check -- ID US
```

For each region it prints whether Pinterest answered and how many keywords came back. It prints no keyword, and stores nothing.

| Date | `ID` answer | `US` answer | Run by |
|---|---|---|---|
| | | | |

- If `ID` answers with keywords: Indonesia is supported despite the spec. Add it to `SUPPORTED_REGIONS` (see the top of this page).
- If `ID` answers 400 or 404: Indonesia is unsupported. Choose `MY`, `PH`, `TH` or `US` before any flag goes on, or drop the integration (see `docs/MVP.md`).

## 6. Dry run against today's cards

```
npm run pinterest:dry-run
```

It weighs the day's stored cards against live data exactly as the cycle would, in memory, and prints which cards a keyword would weigh. It writes nothing. Run it on several days before switching on.

## 7. One local cycle with the source on

Local only, never on Vercel:

1. Set `SOURCE_PINTEREST_ENABLED=true` and a supported `PINTEREST_REGION` in `.env.local`. Leave `PINTEREST_KEYWORDS_IN_CARDS=false`.
2. Delete today's cycle so a visit generates it again. Do this only on a database you may change.
3. Run `npm run dev` and open Beranda.
4. In the server log, look for:
   - `Pinterest: N calls, M of K cards weighted`
   - `pinterest weights: M` on the `Daily cycle generated` line
5. The card shows no Pinterest text, because `PINTEREST_INTEGRATION_LIVE` is still false.
6. `select * from insight_pinterest` holds only `insight_id`, `score` and a null `line`.

Afterwards, set `SOURCE_PINTEREST_ENABLED=false` again.

## Keeping the token alive

`.github/workflows/pinterest-token-refresh.yml` runs every Monday once `vars.SOURCE_PINTEREST_ENABLED` is `"true"` on the fork. It refreshes the token when it has under 10 days left. Every refresh saves the new access token and the new refresh token together.

A failure fails the run and GitHub emails the repository owner. Rerun step 4 when either is true:

- the refresh token has expired (60 days without a refresh);
- the source is marked unavailable after a 401 or 403.

Repository settings the job needs:

- secrets: `PINTEREST_APP_SECRET`, `PINTEREST_TOKEN_ENCRYPTION_KEY`, `SUPABASE_SECRET_KEY`
- vars: `PINTEREST_APP_ID`, `NEXT_PUBLIC_SUPABASE_URL`, `SOURCE_PINTEREST_ENABLED`
