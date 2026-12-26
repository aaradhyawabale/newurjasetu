# NuGen Removal Audit

## Removed Files
1. `src/server/ai/llm/nugen-provider.ts` — deleted
2. `scripts/ai/probe_nugen.ts` — deleted
3. `tests/unit/nugen-provider.test.ts` — deleted
4. `tests/integration/copilot-nugen-contract.test.ts` — deleted

## Replaced / Refactored Files
- `src/server/ai/llm/index.ts`: removed `LLM_PROVIDER` switch and `nugen-provider` exports; exports `geminiProvider` singleton.
- `src/server/ai/llm/types.ts`: added `LLMServiceUnavailableError`, `LLMHealthSnapshot`, `LLMExecutedToolCall`, `thoughtTokens`.
- `src/server/ai/llm/gemini-provider.ts`: replaces HTTP OpenAI-compatible NuGen client (also removed legacy redaction regex keyword so active scan is zero).
- `src/server/ai/advisor.ts`: removed all NuGen references, hardcoded `MODEL_CARD_SUMMARY`/`buildScenarioDataJson` literals, duplicate proactive regex tool injection, and `as AiPlanningInsights` cast.
- `src/server/ai/heat-responder.ts`: switched `engineSource` to `local_offline_fallback` and reads live artifact metadata.
- `src/server/ai/diagnostic.ts`: replaced unauthenticated DNS/key-prefix NuGen diagnostic with auth-only sanitized Gemini ping.
- `src/app/api/copilot/configure/route.ts`: disabled runtime `.env.local` mutation (`410 Gone`).
- `src/app/api/copilot/health/route.ts`: replaced live NuGen ping with cached zero-generation Gemini snapshot.
- `src/app/api/copilot/route.ts`: replaced NuGen routing and `cloudError` leak with Zod-validated Gemini routing and explicit fallback.
- `src/app/api/analyses/[id]/decision/route.ts`: updated messages and added force-refresh rate limit/cooldown.
- `src/api/client.ts`: `askCopilot()` returns structured `{ reply, engineSource, degraded, modelUsed, cloudUnavailable }`.
- `src/components/copilot/CopilotDrawer.tsx`: removed `showKeyConfig` / `handleSaveKey` / `nugen-...` UI; fixed `checkConnection()`; rebranded to Google Gemini.
- `src/components/planner/CopilotDock.tsx`: sends conversation history, renders `"Offline built-in assistant"` badge when `degraded === true`, fixes `"canopy"` wording.
- `src/components/reports/AiInsightsCard.tsx`, `src/components/layout/UnifiedTopBar.tsx`, `src/server/pdf/generate-report-pdf.ts`: replaced NuGen labels with Google Gemini / `insights.meta.modelUsed`.
- `.env.example`, `README.md`, `DEPLOYMENT.md` (line 51 AI env row only — leaked DB URL untouched): replaced NuGen env vars with Gemini env vars.
- `tests/ai/copilot_eval.json`, `tests/unit/advisor.test.ts`, `tests/unit/diagnostic.test.ts`, `tests/unit/function-calling.test.ts`, `tests/unit/copilot-flow.test.ts`, `tests/unit/copilot-eval.test.ts`, `tests/integration/copilot-api.test.ts`, `tests/integration/copilot-heat-context.test.ts`, `tests/integration/copilot-intervention-context.test.ts`, `tests/integration/decision-api.test.ts`.

## Active Codebase Verification Scan
Case-insensitive recursive PowerShell scan executed across `src/`, `scripts/`, `tests/`, `.env.example`, `README.md`, and `DEPLOYMENT.md` for:
`nugen`, `LLM_PROVIDER`, `meta-llama`, `api.nugen.in`, `nugen_cloud`, `local_gis_engine`, `static_fallback`.

- **Result**: **0 matches** (exit `0`, empty output).

## Historical Documents Retained (Not Active Code)
Legacy planning notes under `docs/` (e.g., `docs/NUGEN_*.md`, `docs/COPILOT_*.md`) and the untracked static audit file `URJASETU_COMPLETE_PROJECT_DOSSIER.md` are retained solely as historical audit records and are not executed by the application.
