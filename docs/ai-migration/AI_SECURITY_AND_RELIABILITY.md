# AI Security & Reliability

## Security Controls Implemented
| Risk in Legacy NuGen Layer | Fix Applied in Gemini Layer |
| :--- | :--- |
| `POST /api/copilot/configure` let any signed-in user overwrite `.env.local` and `process.env` | Permanently disabled (`410 Gone`); UI key-entry panel deleted from `CopilotDrawer.tsx`. |
| `GET /api/copilot?diagnostic=true` was unauthenticated and leaked key fragments + DNS IPs | Now requires `requireAuthUser` (`401` otherwise) and returns sanitized ping only (`ok`, `status`, `model`, `latencyMs`). |
| `GET /api/copilot/health` burned API quota on every hit | Returns cached (`60s` TTL), zero-generation snapshot (`{ ok, configured, model, fallbackModel, circuitState, cachedAt }`). |
| `POST /api/copilot` accepted unvalidated `history` (including `role: "system"`), unbounded payload, spoofable `x-forwarded-for`, and returned `cloudError` | Strict Zod validation (`message` 1–2000 chars, `history` max 10 turns / 12,000 chars, roles strictly `user \| assistant`), 64 KB body limit (`413`), rightmost proxy hop `extractRateLimitKey()`, zero raw error text leaked. |
| `POST /api/analyses/[id]/decision?force=true` had no cooldown/rate limit | Enforces `decisionForceRefreshLimiter` (5/hr/user) + 60s per-analysis cooldown + daily ceiling. |
| Secret leakage in logs/errors | `redactSecret()` strips `GEMINI_API_KEY`, `AIza*`, `AQ.*`, `Bearer`, and `x-goog-api-key` headers. Logs record metadata only (no prompts, replies, headers, or PII). |
| Prompt injection via client context / history | `system_instruction` separates `TRUSTED_SERVER_DATA` from `USER_SUPPLIED_CLIENT_DATA` and treats all strings/history/OSM labels as untrusted data. |
| Tool abuse / bad args | All 5 tools in `src/server/ai/tools.ts` are read/compute-only, allow-listed, and Zod-validated. |

## Reliability Controls Implemented
- **Hard Deadline Wrapper**: Every `interactions.create` call runs inside `Promise.race` + `AbortSignal.timeout(remainingMs)` so stalled upstream connections cannot hang server threads (verified empirically during `gemini-3.8-flash` 503 stall).
- **Non-Stacking Retries**: SDK internal retry loop disabled (`attempts: 1`); provider performs max 1 jittered retry on `429`/`5xx`/network errors only.
- **Model Fallback**: Single fallback call to `GEMINI_FALLBACK_MODEL` (`gemini-3.5-flash-lite`) when primary returns `429`/`503`.
- **Circuit Breaker Fix**: `HALF_OPEN` state enforces a single in-flight probe via `halfOpenInFlight` lock.
- **Memory-Bounded Rate Limiting**: `SimpleRateLimiter` evicts expired keys and enforces a `5,000`-key cap; `DailyQuotaLimiter` caps per-process UTC-day calls (`GEMINI_DAILY_REQUEST_LIMIT`).
- **Validated Guardrails + Honest Fallback**:
  - `validateNumericGrounding` now preserves sign (`-2.5` vs `+2.5`), uses tight tolerance `max(0.05, |src| * 0.005)`, shrinks `ALWAYS_ALLOWED` to `{0,1,2,3,4,5,10}`, and parses numbers adjacent to units (`250m`) and punctuation (`0.91.`).
  - `generateCopilotResponse` re-validates after at most 1 rewrite; if still invalid or empty, returns `local_offline_fallback` with `degraded: true` rather than unvalidated text.
  - `generatePlanningInsights` runs strict `AiPlanningInsightsSchema.safeParse()` + `validateInsightsGuardrails()` (no silent `as AiPlanningInsights` cast).
  - UI surfaces an unmistakable `"Offline built-in assistant"` badge whenever `degraded === true`.

## Remaining Operational Limitations
- Rate limiter and daily quota counter are **in-memory per process** (must be moved to Redis/Upstash for multi-instance production).
- Free-tier Gemini API keys allow Google to use prompts/outputs for product improvement — use a paid/enterprise key for non-public municipal data.
- `gemini-3.8-flash` experienced live `503 UNAVAILABLE` spikes during testing; fallback to `gemini-3.5-flash-lite` is critical.
