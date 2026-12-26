/**
 * Google Gemini Provider — Official @google/genai SDK (Interactions API, stateless store: false)
 * Server-only module. Never import in client components.
 *
 * @license Apache-2.0
 */

import crypto from "crypto";
import { GoogleGenAI } from "@google/genai";
import { CircuitBreaker, globalLLMCircuitBreaker } from "./circuit-breaker";
import {
  LLMAuthError,
  LLMError,
  LLMExecutedToolCall,
  LLMHealthSnapshot,
  LLMMessage,
  LLMOptions,
  LLMRateLimitError,
  LLMResponse,
  LLMServerError,
  LLMServiceUnavailableError,
  LLMTimeoutError,
  LLMUsage,
} from "./types";

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
export const DEFAULT_GEMINI_FALLBACK_MODEL = "gemini-3.8-flash";
export const ALLOWED_GEMINI_MODELS = new Set<string>([
  "gemini-3.5-flash-lite",
  "gemini-3.8-flash",
]);

const DEFAULT_CHAT_TIMEOUT_MS = 25_000;
const DEFAULT_MAX_TOOL_ROUNDS = 3;
const DEFAULT_MAX_OUTPUT_TOKENS = 4096;
const HEALTH_CACHE_TTL_MS = 60_000;

/**
 * Strips HTML tags from untrusted text.
 */
export function stripHtml(input: string): string {
  return String(input || "").replace(/<[^>]*>?/gm, "");
}

/**
 * Redacts API keys and auth tokens from any string before logging or returning.
 */
export function redactSecret(raw: string, explicitKey?: string): string {
  let out = String(raw || "");
  if (explicitKey && explicitKey.length > 5) {
    out = out.split(explicitKey).join("[REDACTED]");
  }
  const envKey = cleanApiKey(process.env.GEMINI_API_KEY);
  if (envKey && envKey.length > 5) {
    out = out.split(envKey).join("[REDACTED]");
  }
  return out
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/gi, "Bearer [REDACTED]")
    .replace(/AIza[A-Za-z0-9_\-]{10,}/g, "[REDACTED]")
    .replace(/AQ\.[A-Za-z0-9_.\-]{10,}/g, "[REDACTED]")
    .replace(/x-goog-api-key['":\s]+[^\s'",}]+/gi, "x-goog-api-key: [REDACTED]");
}

function cleanApiKey(raw?: string): string | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  const trimmed = raw.trim().replace(/^["']|["']$/g, "").trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function validateModelName(candidate?: string | null, fallback?: string | null): string | null {
  if (!candidate || typeof candidate !== "string") return fallback ?? null;
  const cleaned = candidate.trim().replace(/^models\//, "");
  if (ALLOWED_GEMINI_MODELS.has(cleaned)) return cleaned;
  return fallback ?? null;
}

export function extractTextFromInteraction(interaction: any): string {
  if (!interaction) return "";
  if (Array.isArray(interaction.steps)) {
    const parts: string[] = [];
    for (const step of interaction.steps) {
      if (step?.type === "model_output" && Array.isArray(step.content)) {
        for (const item of step.content) {
          if (item?.type === "text" && typeof item.text === "string") {
            parts.push(item.text);
          }
        }
      }
    }
    if (parts.length > 0) return parts.join("");
  }
  if (Array.isArray(interaction.outputs)) {
    return interaction.outputs
      .filter((o: any) => o?.type === "text" && typeof o.text === "string")
      .map((o: any) => o.text)
      .join("");
  }
  return "";
}

function extractUsage(interaction: any): LLMUsage | undefined {
  const u = interaction?.usage;
  if (!u || typeof u !== "object") return undefined;
  return {
    promptTokens: Number(u.total_input_tokens ?? u.input_tokens ?? 0),
    completionTokens: Number(u.total_output_tokens ?? u.output_tokens ?? 0),
    thoughtTokens: u.total_thought_tokens !== undefined ? Number(u.total_thought_tokens) : undefined,
    totalTokens: Number(u.total_tokens ?? 0),
  };
}

function addUsage(a?: LLMUsage, b?: LLMUsage): LLMUsage | undefined {
  if (!a) return b;
  if (!b) return a;
  return {
    promptTokens: a.promptTokens + b.promptTokens,
    completionTokens: a.completionTokens + b.completionTokens,
    thoughtTokens: (a.thoughtTokens ?? 0) + (b.thoughtTokens ?? 0),
    totalTokens: a.totalTokens + b.totalTokens,
  };
}

function classifyGeminiError(err: unknown, apiKey?: string): LLMError {
  if (err instanceof LLMError) return err;
  const e = err as any;
  const status = Number(e?.status ?? e?.statusCode ?? 0);
  const msg = redactSecret(e?.message || String(err), apiKey);
  const lower = msg.toLowerCase();

  if (status === 401 || status === 403 || lower.includes("api_key_invalid") || lower.includes("permission_denied")) {
    return new LLMAuthError("Gemini authentication failed", status || 401);
  }
  if (status === 429 || lower.includes("resource_exhausted") || lower.includes("rate limit")) {
    return new LLMRateLimitError("Gemini rate limit exceeded");
  }
  if (status === 503 || lower.includes("service_unavailable") || lower.includes("high demand")) {
    return new LLMServiceUnavailableError("Gemini model temporarily unavailable", 503);
  }
  if (status === 400 || lower.includes("invalid_argument")) {
    return new LLMError("Invalid request to Gemini API", "BAD_REQUEST", 400, false);
  }
  if (status >= 500 || status === 502 || status === 504) {
    return new LLMServerError("Upstream Gemini server error", status || 500);
  }
  if (e?.name === "AbortError" || lower.includes("timeout")) {
    return new LLMTimeoutError("Gemini request timed out");
  }
  // Network / fetch transient errors
  if (lower.includes("fetch failed") || lower.includes("econnreset") || lower.includes("enotfound") || lower.includes("etimedout")) {
    return new LLMServerError("Network error contacting Gemini API", 503);
  }
  return new LLMError("Gemini invocation error", "LLM_ERROR", status || 500, false);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withDeadline<T>(promise: Promise<T>, remainingMs: number): Promise<T> {
  if (remainingMs <= 0) {
    return Promise.reject(new LLMTimeoutError("Overall request deadline exceeded"));
  }
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new LLMTimeoutError(`Gemini request exceeded ${remainingMs}ms deadline`));
    }, remainingMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export interface GeminiClientLike {
  interactions: {
    create(body: Record<string, unknown>, requestOptions?: Record<string, unknown>): Promise<any>;
  };
}

export type GeminiClientFactory = (apiKey: string) => GeminiClientLike;

function defaultClientFactory(apiKey: string): GeminiClientLike {
  // Disable SDK internal retries (default is 5) so our retry policy never stacks.
  return new GoogleGenAI({
    apiKey,
    httpOptions: { retryOptions: { attempts: 1 } },
  }) as unknown as GeminiClientLike;
}

export class GeminiProvider {
  public readonly name = "gemini";
  private readonly breaker: CircuitBreaker;
  private readonly clientFactory: GeminiClientFactory;
  private cachedHealth: { snapshot: LLMHealthSnapshot; expiresAt: number } | null = null;
  private clientCache: { keyHash: string; client: GeminiClientLike } | null = null;

  constructor(
    breaker: CircuitBreaker = globalLLMCircuitBreaker,
    clientFactory: GeminiClientFactory = defaultClientFactory
  ) {
    this.breaker = breaker;
    this.clientFactory = clientFactory;
  }

  public getApiKey(): string | undefined {
    return cleanApiKey(process.env.GEMINI_API_KEY);
  }

  public isConfigured(): boolean {
    return Boolean(this.getApiKey());
  }

  public getModel(): string {
    return validateModelName(process.env.GEMINI_MODEL, DEFAULT_GEMINI_MODEL) || DEFAULT_GEMINI_MODEL;
  }

  public getFallbackModel(): string | null {
    const raw = process.env.GEMINI_FALLBACK_MODEL;
    if (raw === "" || raw === "none" || raw === "disabled") return null;
    if (!raw) return DEFAULT_GEMINI_FALLBACK_MODEL;
    return validateModelName(raw, null);
  }

  private getClient(apiKey: string): GeminiClientLike {
    const keyHash = crypto.createHash("sha256").update(apiKey).digest("hex");
    if (!this.clientCache || this.clientCache.keyHash !== keyHash) {
      this.clientCache = { keyHash, client: this.clientFactory(apiKey) };
    }
    return this.clientCache.client;
  }

  private buildInitialInput(messages: LLMMessage[]): Array<Record<string, unknown>> {
    const steps: Array<Record<string, unknown>> = [];
    for (const msg of messages) {
      if (msg.role === "system") continue;
      if (msg.role === "user") {
        steps.push({
          type: "user_input",
          content: [{ type: "text", text: msg.content }],
        });
      } else if (msg.role === "assistant") {
        steps.push({
          type: "model_output",
          content: [{ type: "text", text: msg.content }],
        });
      }
    }
    return steps;
  }

  private logEvent(meta: Record<string, unknown>): void {
    // Log strictly metadata — NEVER keys, headers, prompts, replies, or PII.
    console.info("[Gemini]", JSON.stringify(meta));
  }

  private async invokeSingleStep(
    client: GeminiClientLike,
    apiKey: string,
    body: Record<string, unknown>,
    deadlineAt: number
  ): Promise<any> {
    const remaining = deadlineAt - Date.now();
    if (remaining <= 0) {
      throw new LLMTimeoutError("Overall request deadline exceeded");
    }

    let lastErr: LLMError | null = null;
    // Max 2 attempts total (initial + 1 jittered retry on 429/5xx/network only)
    for (let attempt = 0; attempt < 2; attempt++) {
      const attemptRemaining = deadlineAt - Date.now();
      if (attemptRemaining <= 0) {
        throw new LLMTimeoutError("Overall request deadline exceeded");
      }
      try {
        return await withDeadline(
          client.interactions.create(body, { signal: AbortSignal.timeout(attemptRemaining) }),
          attemptRemaining
        );
      } catch (err) {
        const classified = classifyGeminiError(err, apiKey);
        lastErr = classified;
        if (!classified.retryable || attempt === 1) {
          throw classified;
        }
        // Jittered backoff (400-900ms), bounded by remaining deadline
        const delayMs = Math.min(400 + Math.floor(Math.random() * 500), Math.max(0, deadlineAt - Date.now() - 1000));
        if (delayMs <= 0) throw classified;
        await sleep(delayMs);
      }
    }
    throw lastErr || new LLMError("Gemini invocation failed", "LLM_ERROR", 500, false);
  }

  private async runModelLoop(
    client: GeminiClientLike,
    apiKey: string,
    model: string,
    messages: LLMMessage[],
    options: LLMOptions,
    deadlineAt: number,
    requestId: string
  ): Promise<{ text: string; usage?: LLMUsage; toolCallsExecuted: LLMExecutedToolCall[] }> {
    const maxToolRounds = options.maxToolRounds ?? DEFAULT_MAX_TOOL_ROUNDS;
    const systemInstruction =
      options.systemInstruction ||
      messages
        .filter((m) => m.role === "system")
        .map((m) => m.content)
        .join("\n\n") ||
      undefined;

    const generationConfig: Record<string, unknown> = {
      max_output_tokens: options.maxTokens ?? DEFAULT_MAX_OUTPUT_TOKENS,
      thinking_level: options.thinkingLevel ?? "low",
    };

    const sdkTools = options.tools?.map((t) => ({
      type: "function",
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    }));

    const toolCallsExecuted: LLMExecutedToolCall[] = [];
    let accumulatedSteps: Array<Record<string, unknown>> = this.buildInitialInput(messages);
    let totalUsage: LLMUsage | undefined;
    let finalText = "";

    for (let round = 0; round <= maxToolRounds; round++) {
      const body: Record<string, unknown> = {
        model,
        store: false,
        input: accumulatedSteps,
        generation_config: generationConfig,
      };
      if (systemInstruction) {
        body.system_instruction = systemInstruction;
      }
      if (sdkTools && sdkTools.length > 0) {
        body.tools = sdkTools;
      }
      if (options.responseSchema) {
        body.response_format = options.responseSchema;
      }

      const interaction = await this.invokeSingleStep(client, apiKey, body, deadlineAt);
      totalUsage = addUsage(totalUsage, extractUsage(interaction));

      const returnedSteps: Array<Record<string, unknown>> = Array.isArray(interaction?.steps)
        ? interaction.steps
        : [];
      const functionCalls = returnedSteps.filter((s) => s?.type === "function_call");

      if (functionCalls.length === 0 || !options.executeTool || round === maxToolRounds) {
        finalText = extractTextFromInteraction(interaction);
        break;
      }

      // Stateless mode (store: false): resend EVERY model step verbatim, preserving thought signatures
      const resultSteps: Array<Record<string, unknown>> = [];
      for (const fc of functionCalls) {
        const callId = String(fc.id || `${requestId}-tc-${round}`);
        const name = String(fc.name || "");
        const args = (fc.arguments && typeof fc.arguments === "object" ? fc.arguments : {}) as Record<string, unknown>;
        let resultPayload: Record<string, unknown>;
        let isError = false;
        try {
          resultPayload = await options.executeTool({ id: callId, name, arguments: args });
        } catch (toolErr) {
          isError = true;
          resultPayload = {
            error: redactSecret(toolErr instanceof Error ? toolErr.message : String(toolErr), apiKey),
          };
        }
        toolCallsExecuted.push({ tool: name, args, result: resultPayload });
        resultSteps.push({
          type: "function_result",
          call_id: callId,
          name,
          is_error: isError,
          result: resultPayload,
        });
      }

      accumulatedSteps = [...accumulatedSteps, ...returnedSteps, ...resultSteps];
    }

    return { text: finalText, usage: totalUsage, toolCallsExecuted };
  }

  public async complete(messages: LLMMessage[], options: LLMOptions = {}): Promise<LLMResponse> {
    const apiKey = this.getApiKey();
    if (!apiKey) {
      throw new LLMAuthError("GEMINI_API_KEY is not configured on the server");
    }

    if (!this.breaker.canExecute()) {
      throw new LLMServiceUnavailableError("Gemini circuit breaker is open", 503);
    }

    const requestId = options.requestId || crypto.randomUUID();
    const primaryModel = validateModelName(options.model, this.getModel()) || DEFAULT_GEMINI_MODEL;
    const rawFallback = options.fallbackModel === undefined ? this.getFallbackModel() : options.fallbackModel;
    const fallbackModel =
      rawFallback && rawFallback !== primaryModel ? validateModelName(rawFallback, null) : null;

    const timeoutMs = options.timeoutMs ?? DEFAULT_CHAT_TIMEOUT_MS;
    const startTime = Date.now();
    const deadlineAt = startTime + timeoutMs;
    // Reserve budget for the fallback model so a stalled primary cannot starve failover
    const primaryDeadlineAt =
      fallbackModel && timeoutMs >= 4000
        ? startTime + Math.floor(timeoutMs * 0.45)
        : deadlineAt;
    const client = this.getClient(apiKey);

    try {
      const result = await this.runModelLoop(
        client,
        apiKey,
        primaryModel,
        messages,
        options,
        primaryDeadlineAt,
        requestId
      );
      this.breaker.recordSuccess();
      const latencyMs = Date.now() - startTime;
      this.logEvent({
        requestId,
        model: primaryModel,
        status: "OK",
        fallbackUsed: false,
        latencyMs,
        inputTokens: result.usage?.promptTokens ?? null,
        outputTokens: result.usage?.completionTokens ?? null,
        thoughtTokens: result.usage?.thoughtTokens ?? null,
      });
      return {
        text: result.text,
        model: primaryModel,
        fallbackUsed: false,
        usage: result.usage,
        latencyMs,
        requestId,
        toolCallsExecuted: result.toolCallsExecuted,
      };
    } catch (primaryErr) {
      const classified = classifyGeminiError(primaryErr, apiKey);
      const canTryFallback =
        Boolean(fallbackModel) &&
        (classified.statusCode === 429 ||
          classified.statusCode === 502 ||
          classified.statusCode === 503 ||
          classified.statusCode === 504) &&
        deadlineAt - Date.now() > 1500;

      if (canTryFallback && fallbackModel) {
        try {
          const fbResult = await this.runModelLoop(
            client,
            apiKey,
            fallbackModel,
            messages,
            options,
            deadlineAt,
            requestId
          );
          this.breaker.recordSuccess();
          const latencyMs = Date.now() - startTime;
          this.logEvent({
            requestId,
            model: fallbackModel,
            primaryModelFailed: primaryModel,
            primaryStatus: classified.statusCode,
            status: "OK_FALLBACK_MODEL",
            fallbackUsed: true,
            latencyMs,
            inputTokens: fbResult.usage?.promptTokens ?? null,
            outputTokens: fbResult.usage?.completionTokens ?? null,
            thoughtTokens: fbResult.usage?.thoughtTokens ?? null,
          });
          return {
            text: fbResult.text,
            model: fallbackModel,
            fallbackUsed: true,
            usage: fbResult.usage,
            latencyMs,
            requestId,
            toolCallsExecuted: fbResult.toolCallsExecuted,
          };
        } catch (fbErr) {
          const fbClassified = classifyGeminiError(fbErr, apiKey);
          this.breaker.recordFailure();
          this.logEvent({
            requestId,
            model: fallbackModel,
            status: fbClassified.statusCode,
            code: fbClassified.code,
            fallbackUsed: true,
            latencyMs: Date.now() - startTime,
          });
          throw fbClassified;
        }
      }

      if (classified.statusCode !== 400 && classified.statusCode !== 401 && classified.statusCode !== 403) {
        this.breaker.recordFailure();
      }
      this.logEvent({
        requestId,
        model: primaryModel,
        status: classified.statusCode,
        code: classified.code,
        fallbackUsed: false,
        latencyMs: Date.now() - startTime,
      });
      throw classified;
    }
  }

  /**
   * Cached, zero-generation health snapshot (does NOT consume Gemini API quota).
   */
  public getHealthSnapshot(): LLMHealthSnapshot {
    const now = Date.now();
    if (this.cachedHealth && now < this.cachedHealth.expiresAt) {
      return this.cachedHealth.snapshot;
    }
    const configured = this.isConfigured();
    const circuitState = this.breaker.getState();
    const snapshot: LLMHealthSnapshot = {
      ok: configured && circuitState !== "OPEN",
      configured,
      model: this.getModel(),
      fallbackModel: this.getFallbackModel(),
      circuitState,
      cachedAt: new Date(now).toISOString(),
    };
    this.cachedHealth = { snapshot, expiresAt: now + HEALTH_CACHE_TTL_MS };
    return snapshot;
  }

  public clearHealthCache(): void {
    this.cachedHealth = null;
  }
}

export const geminiProvider = new GeminiProvider();
