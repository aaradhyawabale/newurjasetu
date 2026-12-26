# Gemini Architecture — UrjaSetu AI Layer

## Overview
UrjaSetu replaces the legacy NuGen AI HTTP wrapper (`meta-llama/Llama-3.2-3B-Instruct` at `api.nugen.in/api/v3`) with **Google Gemini** accessed exclusively server-side through the official `@google/genai@3.9.0` SDK and the **Interactions API** in stateless mode (`store: false`).

## Component Architecture

```mermaid
flowchart LR
  UI_Dock["CopilotDock (Civic)"] --> ClientAPI["src/api/client.ts"]
  UI_Drawer["CopilotDrawer (Legacy)"] --> RouteCopilot["POST /api/copilot"]
  ClientAPI --> RouteCopilot
  UI_Card["AiInsightsCard"] --> RouteDecision["POST /api/analyses/[id]/decision"]
  UI_Drawer --> RouteHealth["GET /api/copilot/health"]
  RouteCopilot --> Advisor["src/server/ai/advisor.ts"]
  RouteDecision --> Advisor
  Advisor --> Prompts["src/server/ai/prompts.ts"]
  Advisor --> Tools["src/server/ai/tools.ts"]
  Advisor --> Guardrails["src/server/ai/guardrails.ts"]
  Advisor --> Gemini["src/server/ai/llm/gemini-provider.ts"]
  RouteHealth --> Gemini
  Gemini --> Breaker["circuit-breaker.ts"]
  Gemini --> Limiter["rate-limiter.ts"]
  Gemini --> API["Google Gemini Interactions API (store: false)"]
  Advisor -. "missing key / error / guardrail failure" .-> Fallback["Local Offline Responder"]
```

## Module Responsibilities
- `src/server/ai/llm/types.ts`: Provider-agnostic request/response types, usage counters (`promptTokens`, `completionTokens`, `thoughtTokens`), health snapshot type, and typed error hierarchy (`LLMAuthError`, `LLMRateLimitError`, `LLMServiceUnavailableError`, `LLMServerError`, `LLMTimeoutError`).
- `src/server/ai/llm/gemini-provider.ts`: Server-only `GeminiProvider` wrapping `@google/genai@3.9.0` with:
  - SDK internal retries disabled (`httpOptions: { retryOptions: { attempts: 1 } }`)
  - Allow-listed models (`gemini-3.8-flash`, `gemini-3.5-flash-lite`)
  - Stateless `store: false` on every call
  - Native multi-round tool loop (`maxToolRounds: 3`) resending all prior model steps (`thought`, `signature`, `function_call`) verbatim
  - Overall deadline enforcement (`Promise.race` + `AbortSignal.timeout`)
  - Bounded retry policy (1 jittered retry on 429/5xx/network only; never retries 400/401/403)
  - Single fallback-model call on primary `429`/`503`
  - Cached zero-generation health snapshot (`60s` TTL)
  - Metadata-only structured logging (`requestId`, `model`, `status`, `fallbackUsed`, `latencyMs`, token counts)
- `src/server/ai/llm/circuit-breaker.ts`: Closed/Open/Half-Open state machine with `halfOpenInFlight` single-probe lock.
- `src/server/ai/llm/rate-limiter.ts`: Stale-key evicting `SimpleRateLimiter`, UTC-day `DailyQuotaLimiter`, `extractRateLimitKey`, and `decisionForceRefreshLimiter` (5/hr/user).
- `src/server/ai/prompts.ts`: Versioned prompts (`PROMPT_VERSION = "2.0.0"`), dynamic runtime artifact summary loader, and `AI_PLANNING_INSIGHTS_JSON_SCHEMA`.
- `src/server/ai/tools.ts`: Five allow-listed, Zod-validated read/compute-only tools reading live artifacts dynamically.
- `src/server/ai/guardrails.ts`: Scientific wording validator, signed numeric grounding checker (`max(0.05, |src| * 0.005)`), and nested JSON validator (`validateInsightsGuardrails`).
- `src/server/ai/advisor.ts`: Orchestrates `generatePlanningInsights()`, `generateCopilotResponse()`, spatial command extraction, and explicit offline fallback (`generateLocalCopilotResponse()`).
- `src/server/ai/heat-responder.ts`: Deterministic offline Heat Planner responder reading live artifact metrics.
- `src/server/ai/diagnostic.ts`: Auth-only sanitized Gemini ping (`runGeminiConnectionDiagnostic`).

## Route Contracts
- `POST /api/copilot`: Guest + auth access, 64 KB cap, strict Zod schema (`role: "user" | "assistant"` only), rate limit (20/min/key), daily ceiling (500/day), explicit `engineSource: "gemini_cloud" | "local_offline_fallback"` and `degraded` boolean, no raw error leaks.
- `GET /api/copilot`: Cached status snapshot.
- `GET /api/copilot?diagnostic=true`: Auth-required (`401` otherwise) sanitized live ping.
- `GET /api/copilot/health`: Cached zero-generation snapshot (`{ ok, configured, model, fallbackModel, circuitState, cachedAt }`).
- `GET/POST /api/copilot/configure`: Permanently disabled (`410 Gone`).
- `POST /api/analyses/[id]/decision`: Auth + ownership check, cached return unless `?force=true`, per-user 5/hr limit + 60s per-analysis cooldown on force refresh, daily ceiling, persisted `meta.modelUsed`.

## Non-AI Scope Integrity
GIS calculations, scientific formulas, optimizers, scoring weights, datasets, map rendering, Prisma models, and non-AI authentication were left untouched.
