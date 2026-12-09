# CoinMarketCap: terms as applied

**Status: CoinMarketCap cannot be enabled.** The product owner says CMC replied in writing. As of 9 Dec 2026, however, the reply is not saved under `docs/legal/` and the Q1–Q6 answers have not been recorded. Under the prompt's rules this counts as NO REPLY, and every item is treated as not permitted.

Reply file: *(not yet saved; it goes in `docs/legal/` and stays unedited)*

| Question | Answer as recorded | What Elias does | Enforced by |
|---|---|---|---|
| Q1 Commercial use under Basic | NO REPLY (not permitted) | Source stays off; no legal-page change | `SOURCE_CMC_ENABLED=false` in `.env.example`; test 22 in `scripts/cmc.test.mjs` |
| Q2 "Personal, non-business use" clause vs Elias's professional audience | NO REPLY (not permitted) | Source stays off; no legal-page change | As Q1 |
| Q3 Attribution | NO REPLY | Plain-text attribution only: "Perubahan harga dari CoinMarketCap (coinmarketcap.com)." No logo or artwork | `CMC_ATTRIBUTION` in `src/lib/sources/cmc/config.ts`; test 17 |
| Q4a Storing % change and rank for 30 days | NO REPLY (a decision for the product owner) | Default `CMC_SNAPSHOT_RETENTION_DAYS=30`, unchanged until CMC answers | `cmc_cleanup` in the migration; test 7 |
| Q4b Keeping the sentence permanently in the archive (AR-9) | NO REPLY (a decision for the product owner) | Lines are stored with cards like other sources'; nothing is stripped | `src/lib/insights/store.ts` |
| Q5 Sending asset names and figures to a third-party LLM | NO REPLY (not permitted) | `CMC_LLM_PROCESSING_ALLOWED=false`: no CMC field enters any prompt | `cmcPromptPart` in `src/lib/sources/cmc/compose.ts`; test 9 |
| Q6 Whether derived sentences count as redistribution | NO REPLY (not permitted) | Source stays off | As Q1 |

API terms link from CMC: *(not recorded)*

Update this file from the saved reply only, quoting nothing beyond what the reply file says.
