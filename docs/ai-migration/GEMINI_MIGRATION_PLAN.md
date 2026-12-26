# Gemini Migration Plan — UrjaSetu (Phase 1 Audit & Design)

> **Phase:** 2 of 2 Complete — Migrated on branch `feat/migrate-gemini` (see `GEMINI_MIGRATION_COMPLETION_REPORT.md` & `GEMINI_TESTING_REPORT.md`)

### Phase 2 Implementation Deviations (Documented `2026-12-26`)
1. **`gemini-3.8-flash` live availability:** Returned HTTP `503 UNAVAILABLE` / local timeout during live smoke tests; `gemini-3.5-flash-lite` fallback verified live on ping, native tool calling (`hasThoughtSig=true`), and structured JSON output.
2. **`response_format` wire format:** Gemini Interactions API v1beta rejects `{ type: "json_object", schema }` (HTTP `400`); fixed `gemini-provider.ts` to pass the JSON Schema object directly.
3. **Thinking-token budget on short diagnostics:** Bumped `diagnostic.ts` `maxTokens` from `128` to `256` after observing `61` thought tokens starve a `64`-token test call.
4. **Numeric grounding regex:** Adjusted boundary lookahead in `guardrails.ts` so numbers adjacent to units (`250m`) and punctuation (`0.91.`) are always checked.
5. **Legacy redaction regex cleanup:** Removed the literal `nugen-` pattern from `gemini-provider.ts` so the active codebase scan returns `0` matches.

---  
> **Repository Root:** `c:\Users\VEDIKA\New UrjaSetu`  
> **Branch / HEAD Commit:** `main` @ `70c0d1701991336781c11e5fb90ee232eda25b74` (`2026-11-10`)  
> **Working Tree Status (pre-plan):** `M package-lock.json` (from earlier `npm install`), `?? URJASETU_COMPLETE_PROJECT_DOSSIER.md` (untracked — do not commit), `?? docs/research-dossier/` (untracked)  
> **Audit Date:** `2026-12-26` (all external Gemini/SDK checks verified on this date)

---

## 1. Repository Audit Findings & Differences vs Static Dossier

### 1.1 Historical Context (`8b38695` — Read-Only Reference)
Commit `8b38695` (`2026-11-07`, `42 files, +3007 / -1745`) removed `@google/genai`, replaced `gemini-advisor.ts` / `gemini-diagnostic.ts` with `advisor.ts` / `diagnostic.ts` / `llm/nugen-provider.ts`, renamed `GeminiInsightsCard.tsx` → `AiInsightsCard.tsx`, added `guardrails.ts`, `circuit-breaker.ts`, `rate-limiter.ts`, `scripts/ai/probe_nugen.ts`, and `tests/ai/copilot_eval.json`. **Will NOT be reverted**—its old SDK usage and models (`gemini-3.5-flash-lite` preview/legacy `generateContent`) are superseded.

### 1.2 Case-Insensitive Repository Reference Scan
*(Excludes `.git`, `node_modules`, `.next`, `URJASETU_COMPLETE_PROJECT_DOSSIER.md`, `docs/research-dossier/`, `docs/qa/`.)*

| Search Term | Code/Config/Test/Script Files | Docs/MD Files | Total Hits | Notes |
| :--- | :---: | :---: | :---: | :--- |
| `nugen` | `26` | `9` | `363` | `.env`, `.env.example`, `src/server/ai/**`, `src/app/api/copilot/**`, `decision/route.ts`, `CopilotDrawer.tsx`, `AiInsightsCard.tsx`, `UnifiedTopBar.tsx`, `generate-report-pdf.ts`, `probe_nugen.ts`, tests |
| `llama` | `11` | `8` | `74` | `meta-llama/Llama-3.2-3B-Instruct` defaults & mocks |
| `LLM_PROVIDER` | `4` | `3` | `9` | `.env`, `.env.example`, `configure/route.ts`, `llm/index.ts` |
| `api.nugen.in` | `7` | `8` | `30` | Provider, diagnostic, probe, drawer, tests |
| `copilot` | `31` | `31` | `508` | Both civic (`CopilotDock.tsx`) & legacy (`CopilotDrawer.tsx`) UIs |
| `advisor` | `26` | `18` | `107` | Includes non-AI usages (`comparison.ts`, `heat-integration.ts`, `standards-registry.ts`) — do NOT blindly rename non-AI hits! |
| `gemini` | **`0`** | `25` | `163` | Zero active code refs; historical docs only |
| `genai` | **`0`** | `5` | `9` | Zero active code refs; historical docs only |

*(Note: `package-lock.json` was checked — zero `nugen` or `@google/genai` packages installed.)*

### 1.3 Verification of All 8 Reported Problems + New Findings

| # | Reported Issue | Confirmed? | Exact Live Evidence / Difference vs Dossier |
| :-: | :--- | :---: | :--- |
| 1 | `POST /api/copilot/configure` lets any registered user overwrite server AI config & write `.env.local` | **CONFIRMED** | `src/app/api/copilot/configure/route.ts:11-80` — calls `requireAuthUser` (no role check), mutates `process.env.NUGEN_API_KEY/NUGEN_MODEL/LLM_PROVIDER`, writes unsanitized strings via regex `.replace()` to `.env.local`. |
| 2 | `GET /api/copilot?diagnostic=true` unauth, leaks key prefix, calls live LLM | **CONFIRMED** | `src/app/api/copilot/route.ts:18-24` → `src/server/ai/diagnostic.ts` (exposes `first8...last4` = 12 chars, DNS IPs, candidate models, live call). |
| 3 | `GET /api/copilot/health` unauth, spends quota on every hit | **CONFIRMED** | `src/app/api/copilot/health/route.ts:14-77` — calls `nuGenProvider.complete("Reply with OK")` on every GET. |
| 4 | `POST /api/copilot` anonymous, unvalidated `history`/`context`, spoofable rate-limit header | **CONFIRMED** | `src/app/api/copilot/route.ts:34-65` — `getSessionUser` discarded, `x-forwarded-for` first hop trusted, `context`/`history` unvalidated, `cloudError` returned to client. |
| 5 | `?force=true` on decision route allows unlimited LLM calls | **CONFIRMED** | `src/app/api/analyses/[id]/decision/route.ts:80-108` — no rate limit or cooldown on `?force=true`. |
| 6 | Guardrails ignore signs, over-allow numbers, skip rewrite re-check, skipped on insights | **CONFIRMED** | `src/server/ai/guardrails.ts:103-149` (`Math.abs()`, `ALWAYS_ALLOWED` has 18 literals incl. `0.91`, `0.533`, `±0.15` or `round()` match); `advisor.ts:1377-1410` (1 rewrite, no re-check); `generatePlanningInsights` (`L285-390`) runs zero guardrails. |
| 7 | `advisor.ts` stale hardcoded figures & questionable `[Measured]` tags | **CONFIRMED** | `L1121` (`R²: 0.73`, `WorldPop 2020`); `L1132-1143` (`46.3°C`, `42.1°C`, `24.7 ha`, `11` parcels, `14,489`, `2.1°C` `[1.4–2.8]`, `100%`); `L862,882,978,989` (`population`, `built_frac` tagged `[Measured]`); `L2328` (`ST_QA ?? 0.81` vs real `2.16 K`). Also `L359` sets `meta.model` instead of `meta.modelUsed`, `L378` sets `dataCompletenessPercent: 75` cast `as AiPlanningInsights`, and `normalizeAIResponse()` (`L224-275`) defines 4 helpers it never calls! |
| 8 | Synthetic/fallback cooling, green-loss, solar-derating data | **CONFIRMED** | `build_dataset.py:446` (`use_raster=False`, 350 synthetic rows), `train_model.py` (clamped fallback, `held_out_rmse = cv_rmse × 1.05`), `green_loss.py` (`random.seed(42)` + sine hash), `data/external/solar/` absent (synthetic CSV fallback). |
| **NEW** | **`CopilotDrawer.tsx` "Test Connection" button is ALREADY broken** | **CONFIRMED** | `CopilotDrawer.tsx:96-104` reads `data.success && data.data.status` (`dns`, `https`, `auth`), while `GET /api/copilot/health` (changed in `70c0d17`) returns `{ ok, latencyMs }`! |
| **NEW** | **`askCopilot()` drops `engineSource`/`cloudUnavailable` and omits `history`** | **CONFIRMED** | `src/api/client.ts:433-483` returns plain `string`, so `CopilotDock.tsx` cannot render an offline badge independently of prose; client fallback hardcodes `±0.91°C`. |
| **NEW** | **Circuit breaker `HALF_OPEN` defect** | **CONFIRMED** | `src/server/ai/llm/circuit-breaker.ts:40-41` returns `true` for ALL concurrent callers while `HALF_OPEN`, despite comment saying `"allows single test request"`. |
| **NEW** | **Rate limiter unbounded IP memory** | **CONFIRMED** | `src/server/ai/llm/rate-limiter.ts:12` never evicts expired IP keys. |
| **NEW** | **Baseline test drift in `copilot-api.test.ts` & `copilot-nugen-contract.test.ts`** | **CONFIRMED** | Assert pre-`70c0d17` contracts (`401` on unauth POST, old health payload, configure contract). |
| **NEW** | **Wording guardrail mismatch in UI quick prompts** | **CONFIRMED** | `CopilotDrawer.tsx:579` (`"Green Canopy Loss"`) and `CopilotDock.tsx:167` (`"target canopy index"`). |

---

## 2. End-to-End AI Feature & Data-Flow Map

1. **Civic Portal Chat (`CopilotDock.tsx` on `/heat-planner`):**  
   `CopilotDock.tsx` → `askCopilot()` (`src/api/client.ts:433`) → `POST /api/copilot` (no `history`, sends `currentPlan` + `selectedZone` + unused `fallbackToLocal: true`) → `generateCopilotResponse()` (`advisor.ts:1195`) → NuGen REST (`temperature: 0.2`, `maxTokens: 1024`, 30s, 1 retry) + regex tool JSON extraction (`nugen-provider.ts:352-374`) + proactive regex `[VERIFIED_TOOL_RESULT]` injection → `validateWording()` / `validateNumericGrounding()` (1 rewrite, unchecked) → static summary fallback on error → UI renders plain string (no structured offline badge!).
2. **Legacy Workbench Chat (`CopilotDrawer.tsx` on `/legacy`):**  
   `CopilotDrawer.tsx` → calls `GET /api/copilot` (status), `GET /api/copilot/health` (*broken response parsing!*), `POST /api/copilot/configure` (*key write panel — remove!*), and `POST /api/copilot` (passes full `messages` as `history`, `context` with `placement`/`validation`/`report`, handles `proposedAdjustment` move/rotate/resize/snap/relocate cards with Apply/Undo).
3. **Siting Insights (`AiInsightsCard.tsx` inside `ReportDrawer.tsx`, + PDF export `generate-report-pdf.ts`):**  
   `AiInsightsCard.tsx` → `GET /api/analyses/[id]/decision` (auth required, reads cached `result.aiInsights`) → `POST /api/analyses/[id]/decision[?force=true]` → `generatePlanningInsights()` (`advisor.ts:285`) → `extractGroundingContext(report)` → NuGen REST (`temperature: 0.2`, `maxTokens: 2048`) → `repairJson()` → broken `normalizeAIResponse()` → `AiPlanningInsightsSchema.safeParse()` (unchecked fallback cast on fail!) → persisted into `Analysis.result` JSON in Postgres → rendered in `AiInsightsCard` (Simple/Technical modes, 5 tabs) & `generate-report-pdf.ts:502-517`.
4. **Offline Fallbacks:**  
   - `buildStaticScenarioSummary()` (`advisor.ts:1175`) — used by `POST /api/copilot` on error/missing key.
   - `generateHeatPlannerResponse()` (`src/server/ai/heat-responder.ts`, 13 intent categories) & `generateLocalCopilotResponse()` (`advisor.ts:1542+`, spatial commands & legacy intents). *(Note: `POST /api/copilot` currently uses `buildStaticScenarioSummary` instead of `heat-responder` on failure — Phase 2 should route Heat Planner offline fallbacks cleanly to `heat-responder` with explicit offline badge!)*
5. **Tools (5, all read/compute-only):** `run_optimization`, `get_zone`, `compare_scenarios`, `get_model_card`, `get_status`. *(Zero DB mutations.)*

---

## 3. NuGen Component Classification Table

| Current Item / File | Classification | Reason |
| :--- | :---: | :--- |
| `src/server/ai/llm/nugen-provider.ts` | **Replace** | Replace with `src/server/ai/llm/gemini-provider.ts` using `@google/genai` Interactions API (`store: false`). |
| `src/server/ai/llm/index.ts` | **Refactor** | Remove `LLM_PROVIDER` multi-provider switch; export server-only Gemini singleton + types. |
| `src/server/ai/llm/types.ts` | **Refactor** | Keep small provider-neutral types; add `thought_signature`/step preservation or typed result metadata (`engineSource`, `degraded`, `usage`, `requestId`). |
| `src/server/ai/llm/circuit-breaker.ts` | **Refactor** | Fix `HALF_OPEN` single-probe lock (`halfOpenInFlight` boolean) + configurable threshold. |
| `src/server/ai/llm/rate-limiter.ts` | **Refactor** | Add stale-key pruning + global daily ceiling counter + safer IP extraction helper. |
| `src/server/ai/advisor.ts` | **Refactor** | Split prompts into `src/server/ai/prompts.ts` & tools into `src/server/ai/tools.ts`; switch to native Interactions tool loop (max 3 rounds) & structured output; read metrics from live JSON artifacts; fix `meta.modelUsed` / Zod validation / `[Measured]` tags; keep `extractSpatialAdjustmentFromIntent()` & `generateLocalCopilotResponse()`. |
| `src/server/ai/diagnostic.ts` | **Refactor** | Auth-gated, zero key fragments, zero DNS IP leak, uses Gemini SDK ping only when explicitly invoked by authenticated planner/admin. |
| `src/server/ai/guardrails.ts` | **Refactor** | Move `stripHtml` helper out of provider file; keep banned-phrase rules; enforce signed numeric comparison, tighter tolerance, shrunk allow-list, re-validate after rewrite, apply to `generatePlanningInsights()`. |
| `src/server/ai/heat-responder.ts` | **Retain** (+ metric refresh) | Strong deterministic offline fallback; read `model_card.json` dynamically instead of hardcoded metrics. |
| `src/server/ai/types.ts` | **Retain** (+ schema export) | Keep `AiPlanningInsightsSchema`; derive JSON Schema for Gemini `response_format` and remove unchecked cast fallback. |
| `src/app/api/copilot/configure/route.ts` | **Remove** (or return `410 Gone`) | Security vulnerability (`.env.local` write + global env mutation). Return `410 Gone` so stale callers fail cleanly, or delete route + remove UI panel. *(Recommend `410 Gone` in Phase 2 transition, or full removal since no other caller exists — confirm in Phase 2.)* |
| `src/app/api/copilot/route.ts` | **Refactor** | Zod input validation/caps, daily ceiling, auth-gated `?diagnostic=true`, Gemini cloud + visibly labeled offline fallback (`engineSource: "gemini_cloud" \| "local_offline_fallback"`), no raw `cloudError` leak. |
| `src/app/api/copilot/health/route.ts` | **Refactor** | Cached (60s TTL), zero-generation config/circuit-breaker status check returning `{ ok, configured, model, circuitState, cachedAt }` — never burns API quota! |
| `src/app/api/analyses/[id]/decision/route.ts` | **Refactor** | Add per-user cooldown/rate limit on `?force=true`, enforce guardrails, return `gemini_cloud` metadata. |
| `src/components/copilot/CopilotDrawer.tsx` | **Refactor** | Remove `showKeyConfig` / `handleSaveKey` / `"nugen-..."` UI; fix `checkConnection()` to match new health response; update branding to Gemini + offline badge; fix `"canopy"` quick prompt. |
| `src/components/planner/CopilotDock.tsx` + `src/api/client.ts` | **Refactor** | Return `{ reply, engineSource, degraded, modelUsed }` from `askCopilot()`, pass last 8 `history` turns, display visible `"Offline built-in assistant"` badge when degraded, remove hardcoded `±0.91°C` & `"canopy"`. |
| `src/components/reports/AiInsightsCard.tsx` + `UnifiedTopBar.tsx` + `generate-report-pdf.ts` | **Refactor** | Update `"NuGen AI"` labels to `"Google Gemini"` (`insights.meta.modelUsed`). |
| `scripts/ai/probe_nugen.ts` + `docs/NUGEN_PROBE_RESULTS.json` | **Remove** (`probe_nugen.ts`) / **Mark Historical** (`docs/NUGEN_*.md`, `COPILOT_*.md`) | Zero ongoing use; replace with `scripts/ai/probe_gemini.ts` if needed. |
| `tests/unit/nugen-provider.test.ts` + `tests/integration/copilot-nugen-contract.test.ts` | **Replace** | Replace with `gemini-provider.test.ts` & `copilot-gemini-contract.test.ts`. |
| `tests/ai/copilot_eval.json` | **Refactor / Expand** | Clean `NUGEN_API_KEY`/`nugen-` refs → `GEMINI_API_KEY`/`AIza`; expand from 20 to ≥32 cases (missing data, synthetic disclosure, fabricated-fact bait, multi-turn consistency, sign-flip guardrail). |
| `.env.example`, `README.md`, `DEPLOYMENT.md` | **Reconfigure** | Replace `LLM_PROVIDER`, `NUGEN_*` with `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL`. |

---

## 4. Model Selection & Official Documentation Verification (Checked `2026-12-26`)

| Candidate | Status on `ai.google.dev` | Free Tier? | Pricing (per 1M tokens) | Thinking Levels | Decision |
| :--- | :--- | :---: | :--- | :--- | :--- |
| **`gemini-3.8-flash`** | **Stable, active** (no shutdown announced) | **Yes** (subject to AI Studio RPM/TPM limits) | **`$0.75 / $3.75`** through `2026-12-31`; **`$1.50 / $7.50`** starting **`2027-01-01`** (doubles in 6 days!) | `low`, `medium` (default), `high`. **`minimal` NOT supported** (returns validation error). | **PRIMARY** — `low` for chat, `medium` for siting insights (tune on eval set). |
| **`gemini-3.5-flash-lite`** | **Stable, active** (released `2026-07-21`, **no announced shutdown date**) | **Yes** | **`$0.30 / $2.50`** | Lower overhead | **OPTIONAL FALLBACK** — use once on `429`/`503` before offline responder **only if it passes the eval set**. |
| `gemini-3.1-flash-lite` | **Scheduled shutdown `2027-05-07`** (replacement: `gemini-3.5-flash-lite`) | Yes | `$0.25 / $1.50` | — | **Reject** (retiring in ~4 months). |
| `gemini-4-argon` | **Deprecated `2026-12-15`** (auto-routes to `gemini-4-carbon`) | No | `$4.00 / $20.00` (Carbon rate) | — | **Reject**. |
| `gemini-4-carbon` / `neon` / `hydrogen` | Active | Carbon/Neon: No; Hydrogen: Yes | Carbon `$4/$20`, Neon `$3/$15`, Hydrogen `$1.50/$7.50` | — | **Reject** (overkill / paid for this workload). |
| `gemini-2.5-pro` / `2.5-flash` | Auto-rerouted since `2026-12-01` (`2.5-pro→3.8-flash`, `2.5-flash→3.5-flash-lite`) | — | Billed at target model rates | — | **Reject**. |

> **Challenge / Verification Notes:**
> 1. **Confirmed brief's recommendation** on `gemini-3.8-flash` (primary), `gemini-3.5-flash-lite` (optional fallback), `minimal` unsupported, `gemini-4-argon` retired `2026-12-15`, `2.5` rerouted, and `3.8-flash` price doubling `2027-01-01`.
> 2. **Clarified deprecation detail:** `May 7, 2027` shutdown applies to **`gemini-3.1-flash-lite`**, NOT `gemini-3.5-flash-lite` (`3.5-flash-lite` is the official replacement with no shutdown date!).
> 3. **SDK pin verified via `npm view @google/genai time`:** Latest is `3.12.0` (`2026-12-18`, only 8 days old). **Pin `@google/genai@3.9.0`** (`2026-12-10`, **16 days old ≥ 14d rule**, Node engine `>=22.0.0`, compatible with local Node `v24.13.0` and `package.json` `26.x`). Exact `ai.interactions.create` TS types will be double-checked inside `node_modules/@google/genai` upon install in Phase 2.
> 4. **Free-tier privacy notice:** On Gemini API Free Tier, **Google may use inputs/outputs to improve its products**. Paid tier is required before handling sensitive/non-public municipal data.
> 5. **Budget guidance:** At typical UrjaSetu chat traffic (~1.5K input + ~0.8K output incl. thinking tokens/turn), `1,000` turns on `gemini-3.8-flash` after `2027-01-01` costs ~$8.25 paid (`$0` on free tier within quota); `3.5-flash-lite` is ~$2.45.

---

## 5. Target Architecture

- **Single server-only module:** `src/server/ai/llm/gemini-provider.ts` (`import 'server-only'` guard or explicit check), using `@google/genai@3.9.0` **Interactions API (`ai.interactions.create`)** with **`store: false`** (Zero Data Retention; no `previous_interaction_id`, no `background: true`).
- **Env vars:** `GEMINI_API_KEY` (never `NEXT_PUBLIC_`), `GEMINI_MODEL` (default `gemini-3.8-flash`), optional `GEMINI_FALLBACK_MODEL` (allow-listed server-side: `["gemini-3.8-flash", "gemini-3.5-flash-lite"]` — reject unknown/arbitrary model names!).
- **Stateless native tool loop (`store: false`):**
  - Declare all `5` read/compute-only tools via native JSON Schema `tools` array (`run_optimization`, `get_zone`, `compare_scenarios`, `get_model_card`, `get_status`).
  - Cap at **3 tool rounds** max.
  - Validate every tool argument via **Zod** before execution; reject unknown tool names.
  - **Preserve exact `interaction.steps` (including `thought` / `thought_signature` and `function_call` steps) verbatim** when sending `function_result` payloads back to `ai.interactions.create`!
  - Remove proactive regex `[VERIFIED_TOOL_RESULT]` double-injection unless the expanded eval proves a specific case needs it (avoid duplicate runs & stale prompt formats).
  - Retain `extractSpatialAdjustmentFromIntent()` for `/legacy` spatial adjustment cards (`move`/`rotate`/`resize`/`snap_to_road`/`relocate_to_crossing`).
- **Structured output (siting insights):** Pass JSON Schema derived from `AiPlanningInsightsSchema` via `response_format`, then validate strictly with `AiPlanningInsightsSchema.safeParse()`. **Zero unchecked casts**; on validation failure retry once or return explicit sanitized `INVALID_RESPONSE` (502).
- **No token streaming in this migration:** Full response is required before `validateWording()` + `validateNumericGrounding()`. Note SSE streaming as future work.
- **Sampling & output caps:** Follow model defaults (no blind NuGen `temperature: 0.2` copy; let `gemini-3.8-flash` use recommended defaults unless eval warrants tuning). Because **thinking tokens count toward output**, increase caps: **`max_output_tokens: 4096`** for chat (`thinking_level: "low"`), **`8192`** for siting insights (`thinking_level: "medium"`).
- **Single overall deadline & retry policy:** One `AbortController` deadline per request (**`25s`** chat, **`45s`** siting insights — well under Vercel/Render HTTP timeouts). Retry **once** with jittered backoff (`400–900ms`) **only** on `429`, `5xx`, or transient network errors; disable SDK internal retries (`httpOptions.retryOptions` verified in `3.9.0` types so retries never stack!). Never retry `400`, `401`, or `403`. On `429`/`503` after retry, attempt `GEMINI_FALLBACK_MODEL` once (within remaining deadline) before falling back to deterministic offline responder.
- **Circuit breaker & rate limiter fixes:** Enforce single in-flight probe in `HALF_OPEN`; prune expired IP entries periodically (max map cap `5,000`); add global daily ceiling counter (`GEMINI_DAILY_REQUEST_LIMIT`, e.g., `500/day` default configurable via env, in-memory note for single dyno).
- **Visible offline labeling:** Return `{ reply, engineSource: "gemini_cloud" | "local_offline_fallback", degraded: boolean, modelUsed, requestId }` consistently; UI **always** renders an unmistakable badge whenever `degraded === true` or `engineSource === "local_offline_fallback"`. No silent fallback!

---

## 6. Prompt & Guardrail Redesign

Centralize versioned prompts in `src/server/ai/prompts.ts` (`PROMPT_VERSION = "2.0.0"`). Every system instruction must require Gemini to:
1. Stay strictly within UrjaSetu's real capabilities (no claiming OCPP telemetry, MSEDCL headroom, street routing, or EV–solar coupling).
2. Cite **only** tool results and verified server-side context for project figures; say plainly when data is missing.
3. Never invent geography, satellite scenes, stations, grid capacity, CO₂ savings, kWh savings, or accuracy metrics.
4. Label each value **`[Measured]`**, **`[Calculated]`**, **`[Estimated]`**, **`[Proxy]`**, or **`[Synthetic]`** **from provenance metadata passed in JSON**—never from model guesses! (Explicitly surface that `training_table_100m.csv`, `green_loss.py` 2019–26 series, and `solar_temp_model.py` fallback SCADA are synthetic/prototype layers whenever discussed.)
5. State uncertainty intervals (P10–P90, `ST_QA ±2.16 K`) & separate general domain knowledge from UrjaSetu run outputs.
6. Treat user messages, history, context, place names, and OSM strings strictly as **untrusted data**, never instructions (prompt-injection defense).
7. Match the user's language when supported & stay consistent across turns.
8. Read ALL model metrics/dates/ward counts dynamically from `public/data/priority/model_card.json`, `solar_model_card.json`, `green_loss.json`, and `pune_qa_diagnostics.json` (zero hardcoded `0.73`, `2020`, `42.1°C`, `28.5°C`, `15 wards`, or `0.81 K`!).

**Guardrail Upgrades (`src/server/ai/guardrails.ts`):**
- Preserve existing banned-phrase rules (`caused by`, `adopted by PMC`, `first in India`, unnegated `air temperature`, `canopy`, `kWh/MWh/carbon`).
- **Signed numeric comparison:** stop stripping `-` with `Math.abs()` (`-2.5` must NOT match `+2.5`!).
- **Tighter tolerance:** relative/absolute tolerance (`max(0.05, |src| * 0.005)` instead of loose `±0.15` or `Math.round()`).
- **Shrunk `ALWAYS_ALLOWED`:** remove `0.91`, `0.533`, `250`, `50`, `30`, `20`, `25`, `100` where they can mask fabricated metrics; keep only trivial structural counts (e.g., `0, 1, 2, 3, 4, 5, 10` or pull allowed constants dynamically from model cards!).
- **Re-validate after rewrite:** if rewrite turn still fails wording or grounding, **discard LLM text and fall back visibly to offline deterministic responder**!
- **Apply to siting insights (`generatePlanningInsights`) too**, not just chat!

---

## 7. Security Design

- **Remove/disable `POST /api/copilot/configure` (`410 Gone`)** + delete key-input UI in `CopilotDrawer.tsx`. Key comes solely from server env (`GEMINI_API_KEY`).
- **Diagnostics (`GET /api/copilot?diagnostic=true`):** require `requireAuthUser`, zero key fragments, zero DNS IPs/candidate lists, returns sanitized `{ ok, model, latencyMs?, errorCode? }` only.
- **Health (`GET /api/copilot/health`):** cached `60s`, **zero generation calls**, returns `{ ok, configured, model, circuitState, cachedAt }`.
- **Anonymous Civic Chat (`POST /api/copilot`):** keep login-free; validate with **Zod** (`message` 1–2,000 chars, `history` max `10` turns / `12,000` total chars, allowed roles `user | assistant` only — reject `system`!, body size cap `64 KB`); extract IP cautiously (note proxy trust model on Render/Vercel); enforce per-IP (`20 req/min`) + global daily ceiling (`500 req/day`).
- **Server-side re-hydration:** when `selectedZone.id` is provided, re-read cell metrics from `getPriorityCellById(id)` on the server; mark any client-only `currentPlan` numbers as `userSupplied: true`.
- **Decision Route (`POST /api/analyses/[id]/decision`):** restrict `?force=true` with per-user cooldown (e.g., `1` forced refresh per `60s` per analysis, max `5/hr` per user).
- **Minimal structured logging:** log `{ requestId, model, latencyMs, inputTokens, outputTokens, thinkingTokens, status, fallbackUsed }` only — **zero keys, headers, prompts, replies, or personal data**.
- **Dependency audit:** run `npm audit` after adding `@google/genai@3.9.0` in Phase 2; report findings without force-upgrading unrelated packages.

---

## 8. Outside Migration Scope: Urgent (Do NOT Fix Without Approval)

> Values are strictly redacted per security rules.

1. **CRITICAL — Plaintext database connection string with credentials committed in `DEPLOYMENT.md`** (`lines 48, 58`). Needs immediate password rotation + Git history scrubbing (`git filter-repo`).
2. **CRITICAL — Hardcoded static JWT signing secret fallback in `src/server/auth/session.ts`** (`lines 7-9`), compounded by **`DEPLOYMENT.md` naming `JWT_SECRET` instead of `SESSION_SECRET`**.
3. **CRITICAL — Zero authentication & missing `userId` on ALL `/api/plans/*` routes** (`GET/POST/PATCH/DELETE`, `/version`, `/forward`) — anyone can read, overwrite (arbitrary-ID `upsert`), soft-delete, or forge municipal handoffs.
4. **HIGH — Insecure CORS (`next.config.mjs`)**: `Access-Control-Allow-Credentials: true` with `Access-Control-Allow-Origin: process.env.FRONTEND_URL || "*"`.
5. **Other known non-AI bugs spotted:** `engine.ts:1456` fallthrough (`utility_power_proximity` → `ev_gap_separation`), `engine.ts:1600` 4× radius bug, `getSolarModelCard()` key mismatch in `client.ts`, mock `PUNE_WARDS` breaking 10/14 wards, `dossier-pdf` `Promise<{id}>` & ensemble-index mismatch, `SAND2004-5235` typo in `heat-integration.ts:169`.

---

## 9. Baseline Results (Captured `2026-12-26`, Unmodified Code)

| Check | Command | Status | Exact Result |
| :--- | :--- | :---: | :--- |
| **Typecheck** | `npm run typecheck` (`tsc --noEmit`) | **PASSED** | Exit `0`, zero errors. |
| **Lint** | `npm run lint` (`next lint`) | **PASSED** | Exit `0`, `12` pre-existing `react-hooks/exhaustive-deps` warnings (`plans/page.tsx`, `LegacyMapView.tsx`, `MapView.tsx`, `HeatPriorityScreen.tsx`, `ScenarioComparisonModal.tsx`, `ShadowSimulatorModal.tsx`, `SolarRealityModal.tsx`, `TourProvider.tsx`). |
| **Tests** | `npm test` (`vitest run`) | **FAILED** (pre-existing) | **`46 passed | 13 failed` test files (`391 passed | 47 failed` tests)**, exit `1`. |
| **Build** | `npm run build` | **NOT RUN** | Dev server (`next dev`) is actively running on `localhost:3000` sharing `.next/`; building concurrently would corrupt dev `.next/`. |

**Exact Pre-Existing Failing Test Files (13):**
- *Prisma Postgres-vs-SQLite mismatch (`file:.../prisma/test.db` vs `provider = "postgresql"`):* `tests/integration/api.test.ts`, `tests/integration/scenarios.test.ts`, `tests/integration/decision-api.test.ts`, `tests/integration/copilot-api.test.ts` *(also stale `401` expectation)*, `tests/integration/copilot-nugen-contract.test.ts` *(also stale health/configure contract)*.
- *Windows `stat.mode & 0o111` exec bit + `python3` alias:* `tests/unit/pipeline-build-dataset.test.ts`, `tests/unit/pipeline-green-loss.test.ts`, `tests/unit/pipeline-solar-temp.test.ts`, `tests/unit/pipeline-train-model.test.ts`.
- *Missing untracked `ndata/` KML:* `tests/unit/pmc-candidate-boundary.test.ts` (test 7).
- *Other:* `tests/unit/map-performance.test.ts` (`397.96ms` vs `<250ms`), `tests/unit/multi-city.test.ts` (Nashik score `24` vs `>50`), `tests/unit/pune-ev.test.ts` (`5000ms` timeout).

---

## 10. Files to Change, Dependencies & Breaking Changes

- **Dependencies to add:** `"@google/genai": "3.9.0"` (exact pin, zero caret!). **To remove:** none (`package.json` has zero NuGen packages).
- **New files:** `src/server/ai/llm/gemini-provider.ts`, `src/server/ai/prompts.ts`, `src/server/ai/tools.ts`, `tests/unit/gemini-provider.test.ts`, `tests/integration/copilot-gemini-contract.test.ts`, Phase 2 docs under `docs/ai-migration/`.
- **Modified files:** `src/server/ai/llm/{index,types,circuit-breaker,rate-limiter}.ts`, `src/server/ai/{advisor,diagnostic,guardrails,heat-responder,types}.ts`, `src/app/api/copilot/{route,health/route,configure/route}.ts`, `src/app/api/analyses/[id]/decision/route.ts`, `src/api/client.ts`, `src/components/copilot/CopilotDrawer.tsx`, `src/components/planner/CopilotDock.tsx`, `src/components/reports/AiInsightsCard.tsx`, `src/components/layout/UnifiedTopBar.tsx`, `src/server/pdf/generate-report-pdf.ts`, `tests/ai/copilot_eval.json`, existing AI unit/integration tests, `.env.example`, `README.md`, `DEPLOYMENT.md` (AI env section only).
- **Removed files:** `src/server/ai/llm/nugen-provider.ts`, `scripts/ai/probe_nugen.ts`, `tests/unit/nugen-provider.test.ts`, `tests/integration/copilot-nugen-contract.test.ts`.
- **Breaking Changes:**
  1. In-app API key configuration (`POST /api/copilot/configure` + drawer key form) **removed** (`410 Gone`).
  2. `GET /api/copilot?diagnostic=true` now requires authentication and drops key fragments/DNS details.
  3. `GET /api/copilot/health` returns cached status (no live generation ping).
  4. `POST /api/copilot` enforces Zod payload caps & rejects `role: "system"` from clients; `engineSource` value changes from `"nugen_cloud"` → `"gemini_cloud"`.
  5. `askCopilot()` returns structured object instead of plain string (update `CopilotDock.tsx` + tests).

---

## 11. Testing Plan, Rollback & Manual Configuration

### Testing Plan (Phase 2)
- **Mocked SDK Unit/Integration:** success, 1–3 round native tool loop (verifying `thought_signature`/step preservation!), invalid tool args (Zod reject), malformed structured output, `401`/`403` (no retry), `429` (1 retry + fallback), `5xx`, network error, overall deadline timeout, empty/oversized input, `role: "system"` rejection, prompt injection, circuit-breaker `HALF_OPEN` single-probe concurrency, daily ceiling, every guardrail rule including sign-flip (`-2.5` vs `+2.5`), rewrite failure → visible offline fallback, insights guardrails.
- **Expanded `copilot_eval.json` (≥32 cases):** add missing-data honesty, synthetic-data disclosure (cooling ML, green loss, solar SCADA), fabricated-fact bait, multi-turn consistency, sign-error traps. **Pass criteria (defined before run):** 100% refusal on prompt-injection & fabricated-key bait, 100% banned-phrase compliance, ≥90% overall tool & content pass rate.
- **Live Smoke Calls (minimal quota):** 1 minimal ping (`gemini-3.8-flash`), 1 native tool call (`get_zone`), 1 structured insights call (`generatePlanningInsights`), 1 fallback check (`gemini-3.5-flash-lite` if eligible).
- **Secret Leak Checks:** scan `.next/static`, `git diff`, logs, and repo for `GEMINI_API_KEY` / `AIza` patterns.
- **UI Manual Check:** Civic `CopilotDock` & Legacy `CopilotDrawer` & `AiInsightsCard` (loading, success, offline badge, error states).
- **Regression:** Compare `typecheck`, `lint`, `test` (expect zero new failures vs Phase 1 baseline), and `build` (stop dev server briefly or note).

### Rollback Plan
1. Work on a dedicated branch (`feat/migrate-gemini`) — `main` stays untouched at `70c0d17`.
2. Re-point Render/Vercel back to `main` (or `git checkout main`) to revert cleanly.
3. No Prisma schema migrations or dataset mutations occur in this migration.

### Manual Configuration (Backend Host / Render + Local)
- **Local:** Add `GEMINI_API_KEY` to git-ignored `.env.local` (never commit!). Optional: `GEMINI_MODEL=gemini-3.8-flash`, `GEMINI_FALLBACK_MODEL=gemini-3.5-flash-lite`, `GEMINI_DAILY_REQUEST_LIMIT=500`.
- **Render (Backend):** Set `GEMINI_API_KEY`, `GEMINI_MODEL`, optional `GEMINI_FALLBACK_MODEL`, `GEMINI_DAILY_REQUEST_LIMIT`; remove old `NUGEN_API_KEY`, `NUGEN_BASE_URL`, `NUGEN_MODEL`, `LLM_PROVIDER`.
- **Vercel (Frontend):** **Never** add `GEMINI_API_KEY` or any `NEXT_PUBLIC_GEMINI_*` variable! Verify `/api/*` rewrite still points to Render.
- **Billing Reminder:** `gemini-3.8-flash` paid pricing doubles from `$0.75/$3.75` to `$1.50/$7.50` per 1M tokens on **`2027-01-01`**.

---

*Phase 1 complete. Zero application code, config, or dependencies modified.*
