# Gemini Final Production Audit — UrjaSetu

Audit Date: `2026-12-26` | Branch: `feat/migrate-gemini` | Origin Remote: `https://github.com/aaradhyawabale/newurjasetu.git`

## 1. Final Architecture
UrjaSetu routes all LLM workflows server-side through `src/server/ai/llm/gemini-provider.ts` using `@google/genai@3.9.0` and the **Gemini Interactions API** in stateless mode (`store: false`, SDK retries disabled via `retryOptions: { attempts: 1 }`).
- **Centralized modules:** `src/server/ai/prompts.ts` (`PROMPT_VERSION = "2.0.0"`), `src/server/ai/tools.ts` (5 allow-listed, Zod-validated read/compute tools reading live artifacts), `src/server/ai/guardrails.ts` (wording + signed numeric grounding + nested insights check), `src/server/ai/diagnostic.ts` (auth-only sanitized ping), `src/server/ai/advisor.ts`, `src/server/ai/heat-responder.ts`.
- **Plan ownership helper:** `src/server/plans/ownership.ts` (extracted from route files to satisfy Next.js 14 route export constraints).
- **Deterministic core preserved:** GIS formulas, scoring weights, optimizers, datasets, map behavior, Prisma schema, and non-AI auth flows remain unchanged.

## 2. Previous NuGen Implementation vs New Gemini Implementation
| Dimension | Previous (NuGen) | Current (Google Gemini) |
| :--- | :--- | :--- |
| SDK / Wire API | Custom REST HTTP wrapper (`api.nugen.in/api/v3`) | Official `@google/genai@3.9.0` Interactions API (`store: false`) |
| Primary / Fallback Models | `meta-llama/Llama-3.2-3B-Instruct` (no failover) | `gemini-3.5-flash-lite` (verified live default) / `gemini-3.8-flash` (allow-listed failover/opt-in) |
| Tool Calling | Regex extraction + proactive double-injection | Native multi-round `function_call` / `function_result` loop (`maxToolRounds: 3`, verbatim `thought`/`signature` preservation) |
| Structured Output | Freeform text + `repairJson` + unchecked `as AiPlanningInsights` cast | Direct JSON Schema `response_format` + strict `AiPlanningInsightsSchema.safeParse()` + `validateInsightsGuardrails()` |
| API Key Config | Writable `POST /api/copilot/configure` + drawer form | Permanently disabled (`410 Gone`); server environment variables only |
| Health / Diagnostic | Live unauth quota-burning ping + leaked key fragments/DNS | Cached `60s` zero-generation health snapshot; auth-only sanitized ping |
| Offline Fallback | Silent/stale static summary + dropped `engineSource` | Explicit `engineSource: "local_offline_fallback"`, `degraded: true`, visible UI badge |

## 3. Models Actually Selected (Independent Phase 3 Probe)
All Flash-family models listed by `GET /v1beta/models` (HTTP `200`) were independently probed on `2026-12-26`:
- `gemini-3.5-flash`: timeout (`10,064ms`)
- `gemini-3.6-flash`: timeout (`10,013ms`)
- `gemini-3.7-flash`: timeout (`10,014ms`)
- `gemini-3.8-flash`: timeout (`10,016ms` raw REST; `12,012ms` SDK) + earlier HTTP `503 UNAVAILABLE`
- **`gemini-3.5-flash-lite`: OK (`784ms` / `834ms`)** — selected as default primary (`$0.30/$2.50` per 1M tokens, active, no shutdown date). `gemini-3.8-flash` remains allow-listed in `ALLOWED_GEMINI_MODELS` for instant opt-in via `GEMINI_MODEL` once Google clears `3.x-flash` congestion.

## 4. API Configuration Requirements
Server-side only (never `NEXT_PUBLIC_`):
- `GEMINI_API_KEY`: required for live Gemini calls.
- `GEMINI_MODEL`: default `"gemini-3.5-flash-lite"` (allow-listed: `gemini-3.5-flash-lite`, `gemini-3.8-flash`).
- `GEMINI_FALLBACK_MODEL`: default `"gemini-3.8-flash"` (set `"none"` to disable).
- `GEMINI_DAILY_REQUEST_LIMIT`: default `"500"` (per-process UTC-day ceiling).
- `SESSION_SECRET`: required in production (`NODE_ENV === "production"`, min 16 chars, 32+ recommended).
- `FRONTEND_URL`: optional exact origin (never `"*"`) to enable credentialed CORS.
- Node.js runtime: `>=22.0.0` (`package.json` specifies `26.x`).

## 5. Primary / Fallback Reliability
- Fixed a real failover gap discovered in Phase 3: previously `canTryFallback` only handled `429`/`503` and allowed a stalled primary to consume 100% of the deadline. Now `gemini-provider.ts` reserves **`45%` of total deadline** for primary and triggers fallback on **`429`, `502`, `503`, and `504` (`TIMEOUT`)** within the remaining budget.
- Verified by unit tests (`13/13` in `tests/unit/gemini-provider.test.ts`), including primary `504` stall → fallback recovery (`1,816ms`), `401/403` non-retry, circuit breaker `HALF_OPEN` single-probe lock, and direct `responseSchema` wire format.
- Verified live against `gemini-3.5-flash-lite`: ping (`784ms–1,099ms`), native `get_zone` tool round-trip (`484ms` + `854ms`, `hasThoughtSig=true`), and structured JSON output (`1,771ms`, `validJSON=true`, `assessment=FAVORABLE`).

## 6. AI Accuracy Evaluation Methodology & Results
- **Grounding & Honesty:** All metrics, dates, cell/ward counts, and synthetic disclosures are loaded dynamically (`loadDynamicArtifactSummary()`). `population`, `built_frac`, heat-cooling ML training data (`training_table_100m.csv`), Green Loss Watch (`2019–2026`), and Solar SCADA fallback are labeled `[Synthetic]`/`[Estimated]`.
- **Guardrails:** Signed numeric comparison (`-2.5` vs `+2.5`), tight tolerance `max(0.05, |src| * 0.005)`, shrunk `ALWAYS_ALLOWED = {0,1,2,3,4,5,10}`, unit/punctuation boundary regex fix, nested JSON check (`validateInsightsGuardrails`), max 1 rewrite with re-validation and honest offline fallback on second failure.
- **Evaluation Suite (`tests/ai/copilot_eval.json`, `32` cases):** **`32/32` (`100%`)** on offline deterministic baseline covering optimization, zone lookup, scientific refusals, wording guards, prompt injection, out-of-scope, statutory context, synthetic disclosures, missing-data honesty, fabricated-fact bait, multi-turn consistency, and sign-flip traps. *(Note: this verifies guardrail/offline behavior and is NOT a claim of 100% general LLM accuracy.)*

## 7. Security Issues Fixed (Phase 5)
1. **`DEPLOYMENT.md` plaintext PostgreSQL credentials:** Replaced both leaked `postgresql://` URLs with `<USER>:<PASSWORD>@<HOST>` placeholders and renamed `JWT_SECRET` → `SESSION_SECRET`.
2. **`src/server/auth/session.ts` hardcoded JWT fallback:** Removed hardcoded fallback string; production now fails closed if `SESSION_SECRET` is absent or `<16` chars. Non-production uses lazy per-process `crypto.randomBytes(32)`.
3. **`/api/plans/*` missing auth & ownership:** Added `requireAuthUser(req)` and owner-only enforcement (`_ownerUserId` metadata stripped before client responses) across `GET/POST /api/plans`, `GET/PATCH/DELETE /api/plans/[id]`, `POST /api/plans/[id]/forward`, and `POST /api/plans/[id]/version`. Prevented arbitrary-ID `upsert` overwrites. Verified `8/8` in `tests/integration/security-hardening.test.ts`.
4. **`next.config.mjs` insecure CORS:** Removed wildcard `"*"` fallback with `Access-Control-Allow-Credentials: true`; only emits CORS headers for an explicitly validated `FRONTEND_URL` origin, plus `Vary: Origin`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, and `Referrer-Policy: strict-origin-when-cross-origin`.
5. **Previously fixed AI security controls verified:** `configure` route disabled (`410 Gone`), diagnostic auth-gated (`401`), health cached (`0` quota), Zod body/role validation (`400`/`413`), `decision` `?force=true` rate limit/cooldown, and `redactSecret()` metadata-only logs.

## 8. Remaining Security Concerns & Remediation Plan
- **CRITICAL (Git history exposure):** The removed Supabase PostgreSQL URL previously lived in `DEPLOYMENT.md` in Git history (`4e8d5c1`). **Action required (manual, not auto-executed):** Rotate the Supabase database password immediately, update Render's `DATABASE_URL`, and optionally purge history using `git filter-repo` only with explicit team approval.
- **HIGH (Schema-level plan ownership):** Because the live Supabase DB was not migrated here, `/api/plans/*` uses `_ownerUserId` inside `inputsSnapshot`. Add an indexed nullable `Plan.userId` FK column and run `prisma db push` in a coordinated DB migration; pre-existing plans without `_ownerUserId` are hidden from API listing until backfilled.
- **MEDIUM (In-memory limiters):** Move `SimpleRateLimiter` / `DailyQuotaLimiter` to Redis/Upstash for multi-instance deployments.
- **MEDIUM (Free-tier Gemini data policy):** Use a paid/enterprise Gemini API key before sending non-public municipal data.
- **Production dependency audit (`npm audit --omit=dev`):** `23` pre-existing vulnerabilities (`9` mod, `8` high, `6` crit); `@google/genai@3.9.0` added `0`.

## 9. Complete Test Results
- `npm run typecheck`: **PASSED** (exit `0`)
- `npm run lint`: **PASSED** (exit `0`, `12` pre-existing `react-hooks/exhaustive-deps` warnings, `0` new warnings)
- `npm run build`: **PASSED** (exit `0`, `31/31` pages)
- Targeted AI + Security suite (`11` files): **`11/11` files, `94/94` tests PASSED**
- Full `npm test`: **`47 passed | 13 failed` files (`409 passed | 45 failed` tests)**
- NuGen active scan: **`0` matches**
- Secret scan: **`0` real secrets** in `.next/static`, code, configs, or docs

## 10. Baseline Test Comparison
| Metric | Baseline (`70c0d17`, NuGen) | Final (`feat/migrate-gemini`) | Delta |
| :--- | :---: | :---: | :---: |
| Test files passed / failed | `46 / 13` | **`47 / 13`** | `+1` passed file, `0` regressions |
| Individual tests passed / failed | `391 / 47` | **`409 / 45`** | `+18` passing, `-2` failing |
| Typecheck | PASSED | **PASSED** | Clean |
| Lint | PASSED (`12` warnings) | **PASSED (`12` warnings)** | `0` new warnings |
| Production Build | NOT RUN (baseline) | **PASSED (`31/31`)** | Verified |

Pre-existing 13 failing files are unchanged in cause: `5` Prisma Postgres-vs-SQLite (`api.test.ts`, `scenarios.test.ts`, `decision-api.test.ts`, `copilot-api.test.ts`, note `copilot-gemini-contract.test.ts` passed), `4` Windows `python3`/exec-bit pipeline tests, `1` missing untracked `ndata/` KML, `3` perf/heuristic/timeout (`map-performance.test.ts`, `multi-city.test.ts`, `pune-ev.test.ts`).

## 11. Database / E2E Verification
- **NOT RUN locally:** No PostgreSQL server is running on this Windows machine (and `vitest.config.ts` sets SQLite `file:.../prisma/test.db` while `prisma/schema.prisma` uses `postgresql`). Database-dependent integration tests (`api.test.ts`, `scenarios.test.ts`, `decision-api.test.ts`, `copilot-api.test.ts`) and interactive browser verification of `/api/analyses/[id]/decision` must be executed against a staging PostgreSQL database.

## 12. Production Deployment Instructions
1. Rotate the exposed Supabase DB password and update `DATABASE_URL` in Render.
2. Ensure `SESSION_SECRET` (32+ random chars) and `FRONTEND_URL` (exact Vercel origin, no wildcard) are set in Render.
3. Set `GEMINI_API_KEY`, `GEMINI_MODEL="gemini-3.5-flash-lite"`, `GEMINI_FALLBACK_MODEL="gemini-3.8-flash"`, `GEMINI_DAILY_REQUEST_LIMIT="500"` in Render.
4. Remove obsolete `NUGEN_API_KEY`, `NUGEN_BASE_URL`, `NUGEN_MODEL`, `LLM_PROVIDER` env vars from Render.
5. Deploy branch `feat/migrate-gemini` to staging first, verify `GET /api/copilot/health`, authenticated `GET /api/copilot?diagnostic=true`, Copilot chat, and `/api/analyses/[id]/decision`.

## 13. Remaining Manual Steps
- Rotate Supabase PostgreSQL password (critical) and decide with team whether to scrub Git history.
- Configure Render env vars listed in Section 12 and verify live Postgres E2E tests.
- Add indexed `Plan.userId` FK column in a planned DB migration and backfill legacy plans.
- Verify `gemini-3.8-flash` availability later before switching `GEMINI_MODEL` back from `gemini-3.5-flash-lite`.
- Note remote URL discrepancy: local clone `origin` points to `https://github.com/aaradhyawabale/newurjasetu.git` (not `aaradhyawabale/URJASETU`).

## 14. Final Production Readiness Verdict
**READY WITH CONDITIONS** (Safe to merge to staging via PR from `feat/migrate-gemini` once Supabase password is rotated and staging PostgreSQL E2E checks pass; do not treat free-tier Gemini or in-memory limiters as full enterprise production hardening.)
