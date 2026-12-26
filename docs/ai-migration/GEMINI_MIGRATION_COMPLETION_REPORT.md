# Gemini Migration Completion Report

- **Branch:** `feat/migrate-gemini` (branched from `main` @ `70c0d1701991336781c11e5fb90ee232eda25b74`)
- **Date:** `2026-12-26`
- **Verdict:** **Ready with conditions**

## Conditions Before Production Merge
1. **Primary model availability:** `gemini-3.8-flash` experienced live `503 UNAVAILABLE` / timeout spikes during testing; keep `GEMINI_FALLBACK_MODEL="gemini-3.5-flash-lite"` enabled in production and verify `3.8-flash` stability after deploying.
2. **Pricing change on `2027-01-01`:** `gemini-3.8-flash` paid rates double from `$0.75/$3.75` to `$1.50/$7.50` per 1M tokens.
3. **Free-tier privacy:** Do not send confidential or personal data on a Free Tier Gemini API key.
4. **Live browser / DB E2E check:** Postgres-backed `/api/analyses/[id]/decision` E2E test was not run locally (no Postgres server running); verify after deploying with Postgres.
5. **Distributed rate limits:** In-memory `SimpleRateLimiter` / `DailyQuotaLimiter` are per-process only.
6. **Out-of-scope critical security flaws still open** (see below — must be addressed separately with user approval).

## Summary of Changes
- **Replaced:** NuGen REST provider (`nugen-provider.ts`) → `@google/genai@3.9.0` Interactions API (`gemini-provider.ts`, `store: false`, `attempts: 1`, deadline wrapper, native 3-round tool loop preserving `thought` + `signature`, direct JSON Schema `response_format`).
- **Removed:** `src/server/ai/llm/nugen-provider.ts`, `scripts/ai/probe_nugen.ts`, `tests/unit/nugen-provider.test.ts`, `tests/integration/copilot-nugen-contract.test.ts`, `LLM_PROVIDER` switch, in-app key-entry UI, and `.env.local` write route (`410 Gone`). Active codebase scan shows **0** NuGen/Llama/`LLM_PROVIDER` references.
- **Refactored / Added:**
  - Core: `gemini-provider.ts`, `types.ts`, `index.ts`, `circuit-breaker.ts`, `rate-limiter.ts`
  - AI layer: `prompts.ts` (`PROMPT_VERSION = "2.0.0"`), `tools.ts` (Zod-validated 5 read/compute tools reading live artifacts), `guardrails.ts` (signed numbers, tight tolerance, shrunk allow-list, nested insights check), `diagnostic.ts` (auth-only sanitized ping), `advisor.ts`, `heat-responder.ts`
  - Routes: `/api/copilot`, `/api/copilot/health` (cached zero-quota), `/api/copilot/configure` (`410 Gone`), `/api/analyses/[id]/decision` (cooldown + rate limit)
  - Client/UI/PDF: `src/api/client.ts`, `CopilotDock.tsx`, `CopilotDrawer.tsx`, `AiInsightsCard.tsx`, `UnifiedTopBar.tsx`, `generate-report-pdf.ts`
  - Tests: new `gemini-provider.test.ts` (12/12), `copilot-gemini-contract.test.ts` (6/6), expanded `copilot_eval.json` (32/32 = 100%), updated existing AI unit/integration tests.
  - Configs/Docs: `.env.example`, `README.md`, `DEPLOYMENT.md` (AI row only), 9 files in `docs/ai-migration/`.
- **Retained (Unchanged):** GIS/scientific formulas, scoring weights, optimizers, datasets, map behavior, Prisma schema, non-AI authentication.

## Verification Highlights
- `npm run typecheck`: **PASSED** (exit `0`)
- `npm run lint`: **PASSED** (exit `0`, 0 new warnings)
- `npm run build`: **PASSED** (exit `0`, 31/31 pages)
- Targeted AI tests: **`10/10` files, `85/85` tests PASSED** (`32/32` eval)
- Full `npm test`: `46 passed | 13 failed` files (`400 passed | 45 failed` tests) — zero new failures vs baseline
- Live smoke test (`smoke_migration.mjs`): **PASSED** (fallback `gemini-3.5-flash-lite` ping, native tool call with `hasThoughtSig=true`, structured JSON output)
- Secret scans: **0** real secrets in code, docs, or `.next/static`

## Urgent Out-of-Scope Issues (Not Modified)
1. **Plaintext Supabase Postgres connection string with password** committed in `DEPLOYMENT.md` (rotate password + scrub Git history).
2. **Hardcoded static JWT fallback** in `src/server/auth/session.ts` + `DEPLOYMENT.md` misnaming `SESSION_SECRET` as `JWT_SECRET`.
3. **Zero authentication / ownership** on ALL `/api/plans/*` endpoints.
4. **Insecure CORS** in `next.config.mjs` (`Credentials: true` + `Origin: FRONTEND_URL || "*"`).
5. **Non-AI bugs noted earlier:** `engine.ts` switch fallthrough & 4× radius proxy, `client.ts` solar model card key mismatch, mock `PUNE_WARDS`, `dossier-pdf` `Promise<{id}>` mismatch, `heat-integration.ts` `SAND2004-5235` typo.
