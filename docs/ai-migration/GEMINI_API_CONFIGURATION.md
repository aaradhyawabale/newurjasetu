# Gemini API Configuration

## Environment Variables (Names Only — Never Commit Secrets)

| Variable | Required | Default | Purpose |
| :--- | :--- | :--- | :--- |
| `GEMINI_API_KEY` | Yes (for live AI) | *(empty)* | Server-side Google Gemini API key. Never prefix with `NEXT_PUBLIC_`. |
| `GEMINI_MODEL` | No | `gemini-3.8-flash` | Primary allow-listed model ID. |
| `GEMINI_FALLBACK_MODEL` | No | `gemini-3.5-flash-lite` | Secondary allow-listed model tried once on primary `429`/`503`. Set `"none"` to disable. |
| `GEMINI_DAILY_REQUEST_LIMIT` | No | `500` | Per-process UTC-day request ceiling to protect quota. |

## Local Development Setup
1. Keep secrets strictly inside gitignored `.env.local`.
2. Add the four variable names above to `.env.local` (see `.env.example` for template).
3. Restart `npm run dev` whenever changing `.env.local`.
4. Do NOT use `/api/copilot/configure` — it is permanently disabled (`410 Gone`).

## SDK & Interactions API Settings
- Package: `@google/genai@3.9.0` (exact pin in `package.json`; published `2026-12-10`; requires Node `>=22.0.0`).
- Client options: `{ apiKey, httpOptions: { retryOptions: { attempts: 1 } } }` (disables SDK's default 5 retries so retries never stack).
- Request options:
  - `store: false` (stateless — no server-side interaction persistence in Google)
  - `system_instruction`: versioned string from `src/server/ai/prompts.ts`
  - `generation_config`: `{ max_output_tokens, thinking_level }` (`temperature` and `top_p` are `@deprecated` in `GenerationConfig_2` and omitted)
  - `tools`: 5 read/compute-only function declarations (`COPILOT_TOOL_DEFINITIONS`)
  - `response_format`: `AI_PLANNING_INSIGHTS_JSON_SCHEMA` directly (Gemini Interactions API expects the JSON Schema object itself, not a `{ type: "json_object", schema }` wrapper)

## Timeouts & Retry Policy
- **Chat (`generateCopilotResponse`)**: `25,000ms` overall deadline, `maxTokens: 4096`, `thinkingLevel: "low"`, `maxToolRounds: 3`.
- **Insights (`generatePlanningInsights`)**: `45,000ms` overall deadline, `maxTokens: 8192`, `thinkingLevel: "medium"`, strict `responseSchema`.
- **Diagnostic (`runGeminiConnectionDiagnostic`)**: `12,000ms` deadline, auth-only (`GET /api/copilot?diagnostic=true`).
- **Retry**: At most 1 jittered retry (`400–900ms`) on `429`, `5xx`, or transient network errors; NEVER retries `400`, `401`, or `403`.
- **Fallback**: On primary `429`/`503` with `>1,500ms` remaining, calls `GEMINI_FALLBACK_MODEL` once.

## Production Deployment Steps (Manual — Not Applied)
1. Set `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_FALLBACK_MODEL`, and `GEMINI_DAILY_REQUEST_LIMIT` in the backend host's secret manager (e.g., Render Environment).
2. Remove obsolete `NUGEN_API_KEY`, `NUGEN_BASE_URL`, `NUGEN_MODEL`, and `LLM_PROVIDER` variables from host settings.
3. Ensure the runtime uses Node `>=22.0.0`.
4. Verify `GET /api/copilot/health` returns `{ ok: true, configured: true }` and an authenticated `GET /api/copilot?diagnostic=true` succeeds.
5. For horizontally scaled deployments, replace the in-memory `SimpleRateLimiter` / `DailyQuotaLimiter` with shared Redis-backed limiters.
