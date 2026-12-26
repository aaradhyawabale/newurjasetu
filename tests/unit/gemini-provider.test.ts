import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  GeminiProvider,
  redactSecret,
  validateModelName,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GEMINI_FALLBACK_MODEL,
} from "@/server/ai/llm/gemini-provider";
import { CircuitBreaker } from "@/server/ai/llm/circuit-breaker";
import { DailyQuotaLimiter, SimpleRateLimiter } from "@/server/ai/llm/rate-limiter";
import { LLMAuthError, LLMServerError, LLMTimeoutError } from "@/server/ai/llm/types";

describe("GeminiProvider Unit Tests (Mocked SDK)", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    process.env.GEMINI_API_KEY = "AQ.MockUnitTestKey1234567890abcdef";
    process.env.GEMINI_MODEL = DEFAULT_GEMINI_MODEL;
    process.env.GEMINI_FALLBACK_MODEL = DEFAULT_GEMINI_FALLBACK_MODEL;
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
  });

  it("validates allow-listed models and falls back safely on unknown names", () => {
    expect(validateModelName("gemini-3.8-flash", null)).toBe("gemini-3.8-flash");
    expect(validateModelName("models/gemini-3.5-flash-lite", null)).toBe("gemini-3.5-flash-lite");
    expect(validateModelName("gemini-4-argon", "gemini-3.5-flash-lite")).toBe("gemini-3.5-flash-lite");
    expect(validateModelName("evil-model", null)).toBeNull();
  });

  it("completes a basic request with store: false and parses usage", async () => {
    const createMock = vi.fn().mockResolvedValueOnce({
      steps: [{ type: "model_output", content: [{ type: "text", text: "OK" }] }],
      usage: { total_input_tokens: 10, total_output_tokens: 2, total_thought_tokens: 12, total_tokens: 24 },
    });
    const provider = new GeminiProvider(new CircuitBreaker(), () => ({ interactions: { create: createMock } }));

    const res = await provider.complete([{ role: "user", content: "Reply OK" }], {
      thinkingLevel: "low",
      maxTokens: 128,
    });

    expect(res.text).toBe("OK");
    expect(res.model).toBe(DEFAULT_GEMINI_MODEL);
    expect(res.fallbackUsed).toBe(false);
    expect(res.usage?.promptTokens).toBe(10);
    expect(res.usage?.thoughtTokens).toBe(12);
    expect(createMock).toHaveBeenCalledTimes(1);
    const body = createMock.mock.calls[0][0];
    expect(body.store).toBe(false);
    expect(body.generation_config.thinking_level).toBe("low");
    expect(body.generation_config.temperature).toBeUndefined();
  });

  it("runs a multi-round native tool loop preserving thought steps and signatures verbatim", async () => {
    const thoughtStep = { type: "thought", signature: "sig-opaque-abc-123", summary: "Calling zone lookup" };
    const callStep = { type: "function_call", id: "call-1", name: "get_zone", arguments: { id: "cell_250m_0001" } };

    const createMock = vi
      .fn()
      .mockResolvedValueOnce({
        steps: [thoughtStep, callStep],
        usage: { total_input_tokens: 20, total_output_tokens: 5, total_tokens: 25 },
      })
      .mockResolvedValueOnce({
        steps: [{ type: "model_output", content: [{ type: "text", text: "Zone cell_250m_0001 LST is 45.2°C." }] }],
        usage: { total_input_tokens: 40, total_output_tokens: 12, total_tokens: 52 },
      });

    const executeTool = vi.fn().mockResolvedValueOnce({ found: true, id: "cell_250m_0001", lst_mean: 45.2 });
    const provider = new GeminiProvider(new CircuitBreaker(), () => ({ interactions: { create: createMock } }));

    const res = await provider.complete([{ role: "user", content: "Check cell_250m_0001" }], {
      tools: [{ name: "get_zone", description: "Lookup zone", parameters: { type: "object", properties: {} } }],
      executeTool,
      maxToolRounds: 3,
    });

    expect(res.text).toContain("45.2");
    expect(res.toolCallsExecuted).toHaveLength(1);
    expect(executeTool).toHaveBeenCalledWith({ id: "call-1", name: "get_zone", arguments: { id: "cell_250m_0001" } });
    // Verify second round resent thought + signature + function_call + function_result verbatim
    const secondInput = createMock.mock.calls[1][0].input;
    expect(secondInput).toContainEqual(thoughtStep);
    expect(secondInput).toContainEqual(callStep);
    expect(secondInput.some((s: any) => s.type === "function_result" && s.call_id === "call-1")).toBe(true);
  });

  it("does NOT retry on 401/403 authentication errors and does not open circuit breaker", async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 2, cooldownPeriodMs: 60_000 });
    const err401 = Object.assign(new Error("API_KEY_INVALID"), { status: 401 });
    const createMock = vi.fn().mockRejectedValue(err401);
    const provider = new GeminiProvider(breaker, () => ({ interactions: { create: createMock } }));

    await expect(provider.complete([{ role: "user", content: "hi" }])).rejects.toBeInstanceOf(LLMAuthError);
    expect(createMock).toHaveBeenCalledTimes(1);
    expect(breaker.getState()).toBe("CLOSED");
  });

  it("retries once on 429 and falls back to GEMINI_FALLBACK_MODEL when primary returns 503", async () => {
    const err503 = Object.assign(new Error("Model experiencing high demand"), { status: 503 });
    const createMock = vi.fn().mockImplementation(async (body: any) => {
      if (body.model === "gemini-3.8-flash") {
        throw err503;
      }
      return {
        steps: [{ type: "model_output", content: [{ type: "text", text: "Recovered via fallback" }] }],
      };
    });

    const provider = new GeminiProvider(new CircuitBreaker(), () => ({ interactions: { create: createMock } }));
    const res = await provider.complete([{ role: "user", content: "hello" }], {
      model: "gemini-3.8-flash",
      fallbackModel: "gemini-3.5-flash-lite",
      timeoutMs: 10_000,
    });

    expect(res.text).toBe("Recovered via fallback");
    expect(res.model).toBe("gemini-3.5-flash-lite");
    expect(res.fallbackUsed).toBe(true);
    // Primary attempted twice (initial + 1 retry), then fallback once
    expect(createMock).toHaveBeenCalledTimes(3);
  });

  it("retries once on transient network error and surfaces failure when both attempts fail", async () => {
    const netErr = new Error("fetch failed: ECONNRESET");
    const createMock = vi.fn().mockRejectedValue(netErr);
    const provider = new GeminiProvider(new CircuitBreaker(), () => ({ interactions: { create: createMock } }));

    await expect(
      provider.complete([{ role: "user", content: "hi" }], { fallbackModel: null, timeoutMs: 5_000 })
    ).rejects.toBeInstanceOf(LLMServerError);
    expect(createMock).toHaveBeenCalledTimes(2);
  });

  it("reserves budget and falls back cleanly when primary times out (504)", async () => {
    const createMock = vi.fn().mockImplementation(async (body: any) => {
      if (body.model === "gemini-3.8-flash") {
        return new Promise(() => {}); // Stalls past primary deadline
      }
      return {
        steps: [{ type: "model_output", content: [{ type: "text", text: "Recovered after primary timeout" }] }],
      };
    });

    const provider = new GeminiProvider(new CircuitBreaker(), () => ({ interactions: { create: createMock } }));
    const res = await provider.complete([{ role: "user", content: "hello" }], {
      model: "gemini-3.8-flash",
      fallbackModel: "gemini-3.5-flash-lite",
      timeoutMs: 4_000,
    });

    expect(res.text).toBe("Recovered after primary timeout");
    expect(res.model).toBe("gemini-3.5-flash-lite");
    expect(res.fallbackUsed).toBe(true);
  });

  it("enforces hard deadline timeout even if SDK promise never settles", async () => {
    const createMock = vi.fn().mockImplementation(() => new Promise(() => {}));
    const provider = new GeminiProvider(new CircuitBreaker(), () => ({ interactions: { create: createMock } }));

    await expect(
      provider.complete([{ role: "user", content: "hang" }], { fallbackModel: null, timeoutMs: 150 })
    ).rejects.toBeInstanceOf(LLMTimeoutError);
  });

  it("handles circuit breaker HALF_OPEN single-probe lock correctly", () => {
    const breaker = new CircuitBreaker({ failureThreshold: 2, cooldownPeriodMs: 10 });
    breaker.recordFailure();
    breaker.recordFailure();
    expect(breaker.getState()).toBe("OPEN");
    expect(breaker.canExecute()).toBe(false);

    // Advance clock past resetTimeoutMs
    const spy = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 50);
    expect(breaker.canExecute()).toBe(true); // First probe allowed
    expect(breaker.getState()).toBe("HALF_OPEN");
    expect(breaker.canExecute()).toBe(false); // Second concurrent caller blocked!
    breaker.recordSuccess();
    expect(breaker.getState()).toBe("CLOSED");
    spy.mockRestore();
  });

  it("enforces DailyQuotaLimiter UTC-day ceiling and SimpleRateLimiter key eviction", () => {
    process.env.GEMINI_DAILY_REQUEST_LIMIT = "2";
    const daily = new DailyQuotaLimiter(2);
    expect(daily.check().allowed).toBe(true);
    expect(daily.check().allowed).toBe(true);
    expect(daily.check().allowed).toBe(false);

    const limiter = new SimpleRateLimiter(5, 60_000, 10);
    for (let i = 0; i < 20; i++) {
      limiter.check(`ip-${i}`);
    }
    expect(limiter.size()).toBeLessThanOrEqual(10);
  });

  it("redacts AIza, AQ., Bearer, and x-goog-api-key secrets", () => {
    const raw = "key=AIzaSySecret1234567890123 and AQ.Ab8RN6SecretToken999999 Bearer tok.123.456 x-goog-api-key: xyz999";
    const redacted = redactSecret(raw, "AQ.MockUnitTestKey1234567890abcdef");
    expect(redacted).not.toContain("AIzaSySecret");
    expect(redacted).not.toContain("AQ.Ab8RN6SecretToken");
    expect(redacted).not.toContain("tok.123.456");
    expect(redacted).not.toContain("xyz999");
  });

  it("passes responseSchema directly as response_format without json_object wrapper", async () => {
    const schema = {
      type: "object",
      properties: { preliminaryAssessment: { type: "string" } },
      required: ["preliminaryAssessment"],
    };
    const createMock = vi.fn().mockResolvedValueOnce({
      steps: [{ type: "model_output", content: [{ type: "text", text: '{"preliminaryAssessment":"FAVORABLE"}' }] }],
    });
    const provider = new GeminiProvider(new CircuitBreaker(), () => ({ interactions: { create: createMock } }));
    await provider.complete([{ role: "user", content: "assess" }], { responseSchema: schema, thinkingLevel: "medium" });
    expect(createMock.mock.calls[0][0].response_format).toEqual(schema);
  });

  it("returns cached zero-generation health snapshot without calling SDK", () => {
    const createMock = vi.fn();
    const provider = new GeminiProvider(new CircuitBreaker(), () => ({ interactions: { create: createMock } }));
    const snap1 = provider.getHealthSnapshot();
    const snap2 = provider.getHealthSnapshot();
    expect(snap1.ok).toBe(true);
    expect(snap1.model).toBe(DEFAULT_GEMINI_MODEL);
    expect(snap2.cachedAt).toBe(snap1.cachedAt);
    expect(createMock).not.toHaveBeenCalled();
  });
});
