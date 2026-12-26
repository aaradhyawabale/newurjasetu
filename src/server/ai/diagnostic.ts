/**
 * Sanitized Gemini Connection Diagnostic (Auth-Only)
 * Never exposes API key fragments, DNS IPs, internal headers, or candidate model lists.
 *
 * @license Apache-2.0
 */

import { geminiProvider, redactSecret } from "./llm/gemini-provider";

export interface GeminiDiagnosticResult {
  ok: boolean;
  provider: "gemini";
  configured: boolean;
  model: string;
  fallbackModel: string | null;
  status: "CONNECTED" | "MISSING_KEY" | "UNAUTHORIZED" | "UNAVAILABLE" | "TIMEOUT" | "ERROR";
  latencyMs?: number;
  errorCode?: string;
  message: string;
  checkedAt: string;
}

export async function runGeminiConnectionDiagnostic(): Promise<GeminiDiagnosticResult> {
  const checkedAt = new Date().toISOString();
  const model = geminiProvider.getModel();
  const fallbackModel = geminiProvider.getFallbackModel();

  if (!geminiProvider.isConfigured()) {
    return {
      ok: false,
      provider: "gemini",
      configured: false,
      model,
      fallbackModel,
      status: "MISSING_KEY",
      errorCode: "KEY_NOT_CONFIGURED",
      message: "GEMINI_API_KEY is not configured in the server environment.",
      checkedAt,
    };
  }

  try {
    const res = await geminiProvider.complete(
      [{ role: "user", content: "Reply with OK only." }],
      {
        model,
        fallbackModel,
        maxTokens: 256,
        thinkingLevel: "low",
        timeoutMs: 12_000,
      }
    );

    return {
      ok: true,
      provider: "gemini",
      configured: true,
      model: res.model,
      fallbackModel,
      status: "CONNECTED",
      latencyMs: res.latencyMs,
      message: res.fallbackUsed
        ? `Connected via fallback model (${res.model}); primary model temporarily unavailable.`
        : `Connected successfully to ${res.model}.`,
      checkedAt,
    };
  } catch (err: any) {
    const statusCode = Number(err?.statusCode ?? 500);
    const code = String(err?.code || "LLM_ERROR");
    let status: GeminiDiagnosticResult["status"] = "ERROR";
    if (statusCode === 401 || statusCode === 403) status = "UNAUTHORIZED";
    else if (statusCode === 429 || statusCode === 503) status = "UNAVAILABLE";
    else if (statusCode === 504 || code === "TIMEOUT") status = "TIMEOUT";

    return {
      ok: false,
      provider: "gemini",
      configured: true,
      model,
      fallbackModel,
      status,
      errorCode: code,
      message: redactSecret(err?.message || "Connection check failed"),
      checkedAt,
    };
  }
}
