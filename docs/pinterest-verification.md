# Pinterest Trial access verification

**Recommendation: ID is not supported, do not integrate Pinterest for Indonesia; Elias must not claim Pinterest coverage for Indonesia (BR-5, AR-1).**

- **App:** elias-app
- **Run:** 30 November 2026, 15:17 WIB (08:17 UTC)
- **Requests sent:** 3 Trends requests and 1 token request, against the 1,000-a-day Trial limit
- **Scope granted:** `user_accounts:read` only
- **Tokens:** an access token valid until 30 Dec 2026 and a continuous refresh token until 29 Jan 2027. Both are kept only in a gitignored local file.
- **Scripts:** `scripts/pinterest-verify/` (`npm run pinterest-verify:oauth`, `npm run pinterest-verify:run`, `npm run test:pinterest-verify`). Nothing in the app imports them.

## Results

| Call | Request | HTTP | Outcome |
|---|---|---|---|
| a | `/v5/trends/keywords/ID/top/growing?limit=5` | 400 | Rejected. Code 1: `'region' ('ID') must be one of: …` (list below) |
| b | `/v5/trends/keywords/US/top/growing?limit=5` | 200 | 5 keywords, e.g. "dioda", "katie the body", "since thanksgiving is almost here". The token and the endpoint work |
| c | ID with `monthly`, `yearly`, `seasonal` | — | Skipped: ID was rejected in (a) |
| d | ID `growing` with `interests` = `beauty`, `food_and_drinks`, `womens_fashion` | — | Skipped: ID was rejected in (a) |
| e | `/v5/trends/keywords/XX/top/growing?limit=5` | 400 | Rejected, with the same error shape as (a) |

The regions the live API accepts, as its error message lists them:

> `AE+KW+QA+OM+BH+EG+IQ+DZ, AR, AU+NZ, BR, CA, CO, CR+DO+EC+GT+PE, CY+CZ+GR+HU+MT+PL+RO+SK, DE, DE+AT+CH, EG, ES, FR, GB+IE, IL+NG+PK+ZA+TR+MA, IT, IT+ES+PT+GR+MT, KR, MX, MX+AR+CO+CL, MY, NL+BE+LU, PH, PL+RO+HU+SK+CZ, SE+DK+FI+NO, TH, TR, US`

## Answers

**Is region ID accepted by the live API? — CONFIRMED: no.**
- `ID` returns HTTP 400 with code 1.
- The 28 regions the API accepts are exactly the 28 in the official spec.
- In Southeast Asia, only `MY`, `PH` and `TH` are accepted.
- Indonesia may still show on the trends.pinterest.com website, but the API doesn't offer it.

**Valid trend_type values:**
- `growing` — CONFIRMED (200 for US).
- `monthly`, `yearly`, `seasonal` — DOCUMENTED-ONLY. They weren't live-tested, because (c) applied to ID only.

**Valid interests — DOCUMENTED-ONLY.** None were live-tested, because (d) applied to ID only.
- The spec's `TrendsL1Interest` enum has 24 values, all lowercase: `animals`, `architecture`, `art`, `beauty`, `childrens_fashion`, `design`, `diy_and_crafts`, `education`, `electronics`, `entertainment`, `event_planning`, `finance`, `food_and_drinks`, `gardening`, `health`, `home_decor`, `mens_fashion`, `parenting`, `quotes`, `sport`, `travel`, `vehicles`, `wedding`, `womens_fashion`.
- Format: a query array (`interests=`).
- Mapping to Elias categories:

| Elias category | Pinterest interests |
|---|---|
| Beauty | `beauty` |
| Fashion | `womens_fashion`, `mens_fashion` (there is no single `fashion` value) |
| Food & Beverage | `food_and_drinks` |
| Health & Wellness | `health` |
| Sports | `sport` |
| Arts | `art`, `design`, `diy_and_crafts` |
| Entertainment | `entertainment`, `event_planning` |
| Technology | `electronics` |
| Education | `education` |
| Travel | `travel` |
| Home & Living | `home_decor`, `architecture` |
| Automotive | `vehicles` |
| Finance | `finance` |
| Parenting & Kids | `parenting`, `childrens_fashion` |
| Politics | none |

**Exact response fields — CONFIRMED (call b).**
- The top level has only `trends`.
- Each item has `demographics`, `has_prediction`, `keyword`, `pct_growth_mom`, `pct_growth_wow`, `pct_growth_yoy`, `predicted_time_series` and `time_series`.
- `time_series` is an object of 52 weekly date keys, not an array.

**Rate-limit headers — CONFIRMED.** Each response carried three headers:
- `x-ratelimit-limit`: `60, 100;w=1;name="safety_net_app_id_user_id", 60;w=60;name="trends_read_app_id_user_id"`. This reads as 60 Trends requests per 60 s per app and user, under a safety net of 100 a second.
- `x-ratelimit-remaining`: 59, then 58, then 57.
- `x-ratelimit-reset`: in seconds (30, then 28, then 26).

No `retry-after` header appeared, since no call was rate-limited. The 1,000-a-day Trial limit doesn't appear in any header.

**Error shape for an invalid region — CONFIRMED.**
- HTTP 400, with a JSON body of `{ code, message, details }`.
- `code` is `1`.
- `message` reads `'region' ('<value>') must be one of: <comma-separated list>`.
- The value of `details` was not recorded.

**Required scope — CONFIRMED.** The spec lists `user_accounts:read`, and a token with only that scope answered 200.

## Spec compared with the live API

The official source is Pinterest's OpenAPI description, v5.32.0 (github.com/pinterest/api-description, last changed 19 Nov 2026). The developers.pinterest.com reference page renders only with JavaScript, so it could not be read.

- **Regions:** no discrepancy. The live and documented lists are the same 28 values, and neither includes `ID`.
- **`time_series`:** the item list (in the fields above) matches the spec's `TrendingKeyword`. The brief described `time_series` as an array, but both the spec and the live answer have an object keyed by date.
- **Demographics and predictions:** the spec says demographics come only with `include_demographics=true`, and predictions only with `include_prediction=true`. Yet the field names `demographics`, `has_prediction` and `predicted_time_series` were present without those parameters. Their values were not inspected, so they may be empty.
- **Interests:** the brief wrote them in capitals (BEAUTY, FASHION, …). The spec has lowercase values and no `fashion`. They were not live-tested.
- **Redirect URI:** Pinterest matches it character for character. `http://localhost:8085/` (with the slash) failed; the registered `http://localhost:8085` worked.

## Not verified

- `monthly`, `yearly` and `seasonal`, for any region.
- The `interests` filter, for any region.
- The `genders`, `ages`, `normalize_against_group`, `include_keywords` and `include_demographics` parameters.
- The values of `demographics`, `has_prediction`, `predicted_time_series` and the error's `details`.
- Behaviour after a 429, and the Retry-After format.
- Whether `limit` above 5 behaves as documented (maximum 50).
- The developers.pinterest.com reference, which wouldn't render.
