# Model Selection Justification

Date verified: `2026-12-26` (via official `ai.google.dev` documentation and live REST `/v1beta/models` probe on the project key).

## Selected Models (Updated Phase 3 Live Probe — `2026-12-26`)

| Role | Model ID | Thinking Level | Why Selected |
| :--- | :--- | :--- | :--- |
| Primary (Default) | `gemini-3.5-flash-lite` | `low` (Copilot), `medium` (Insights) | **Verified accessible & fast (`484ms–1,099ms`)** across repeated live probes, native tool calling (`hasThoughtSig=true`), structured JSON output, `$0.30/$2.50` per 1M tokens, no shutdown date. |
| Fallback (Optional) | `gemini-3.8-flash` | `low` (Copilot), `medium` (Insights) | Listed on key and allow-listed for instant opt-in via `GEMINI_MODEL`, but timed out (`>10–12s`) / returned HTTP `503` across two separate live probe windows. |

### Phase 3 Independent Flash-Family Probe (`2026-12-26`)
All models below were returned by `GET /v1beta/models` (HTTP `200`) and probed with `store: false`, `thinking_level: "low"`, `max_output_tokens: 256`:
- `gemini-3.5-flash`: `LOCAL_TIMEOUT_10000ms`
- `gemini-3.6-flash`: `LOCAL_TIMEOUT_10000ms`
- `gemini-3.7-flash`: `LOCAL_TIMEOUT_10000ms`
- `gemini-3.8-flash`: `LOCAL_TIMEOUT_10016ms` (raw REST) & `LOCAL_TIMEOUT_12012ms` (SDK) — plus earlier HTTP `503 UNAVAILABLE`
- **`gemini-3.5-flash-lite`: OK (`784ms` / `834ms`)**

Because `gemini-3.8-flash` (and `3.5`/`3.6`/`3.7-flash`) consistently stalled locally while `gemini-3.5-flash-lite` responded cleanly every time, the default primary was promoted to `gemini-3.5-flash-lite` and failover budget reservation + `502`/`504` timeout fallback were added to `gemini-provider.ts`.

## Models Explicitly Rejected
- **`gemini-4-argon`**: Deprecated `2026-12-15` (auto-routes to `gemini-4-carbon` at `$4/$20` per 1M tokens — unnecessary cost).
- **`gemini-2.5-*` family**: Auto-rerouted since `2026-12-01` — avoid relying on deprecated identifiers.
- **`gemini-3.1-flash-lite`**: Scheduled shutdown `May 7, 2027` (`gemini-3.5-flash-lite` supersedes it with no shutdown date).

## Pricing & Operational Risk (Verified `2026-12-26`)
- **`gemini-3.8-flash`**: Paid tier is **`$0.75 / $3.75`** per 1M input/output tokens through **`2026-12-31`**, doubling to **`$1.50 / $7.50`** on **`2027-01-01`**.
- **`gemini-3.5-flash-lite`**: Paid tier is **`$0.30 / $2.50`** per 1M input/output tokens.
- **Free-Tier Data Usage Policy**: Google may use Free Tier inputs and outputs to improve its products. Do not send sensitive personal data or confidential municipal records on a Free Tier key; upgrade to a paid tier before handling non-public data.

## Live Availability Observation (`2026-12-26`)
During live smoke testing on the supplied key:
- `GET /v1beta/models` returned **HTTP 200** listing both `gemini-3.8-flash` and `gemini-3.5-flash-lite`.
- `gemini-3.8-flash` returned **HTTP 503 UNAVAILABLE** (`"currently experiencing high demand"`) on REST `generateContent` and `interactions` endpoints, and stalled past local deadline via SDK.
- `gemini-3.5-flash-lite` responded cleanly and passed ping, native `function_call`, and structured output checks.
- **Implication**: Keeping `GEMINI_FALLBACK_MODEL="gemini-3.5-flash-lite"` enabled in production is essential so transient `3.8-flash` 503 spikes transparently degrade to `3.5-flash-lite` instead of dropping users into offline fallback. Note: `thinking_level: "minimal"` is NOT supported by `gemini-3.8-flash`; only `"low"`, `"medium"`, and `"high"` are allowed.

## Allow-List Enforcement
`src/server/ai/llm/gemini-provider.ts` restricts model IDs strictly to `ALLOWED_GEMINI_MODELS = Set(["gemini-3.8-flash", "gemini-3.5-flash-lite"])`. Unlisted environment values fall back safely to defaults.
