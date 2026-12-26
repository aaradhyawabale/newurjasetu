import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/copilot/route";
import { GET as healthGET } from "@/app/api/copilot/health/route";
import { geminiProvider } from "@/server/ai/llm/gemini-provider";
import { LLMAuthError } from "@/server/ai/llm/types";
import { globalAIDailyQuotaLimiter, globalAIRouteRateLimiter } from "@/server/ai/llm/rate-limiter";

describe("Climate Copilot — Gemini Mock Flow & Fallback Verification", () => {
  const originalKey = process.env.GEMINI_API_KEY;

  beforeEach(() => {
    process.env.GEMINI_API_KEY = "AQ.test-valid-key-mock-0000000";
    geminiProvider.clearHealthCache();
    globalAIRouteRateLimiter.reset();
    globalAIDailyQuotaLimiter.reset();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
    vi.restoreAllMocks();
  });

  it("1. 'hi' returns a greeting from Gemini", async () => {
    const completeSpy = vi.spyOn(geminiProvider, "complete").mockResolvedValueOnce({
      text: "Hello! I am your Climate Copilot for Pune. I can help you evaluate surface temperatures, cooling interventions, and greening budgets.",
      model: "gemini-3.8-flash",
      fallbackUsed: false,
      latencyMs: 120,
      requestId: "req-1",
      toolCallsExecuted: [],
    });

    const req = new NextRequest("http://localhost:3000/api/copilot", {
      method: "POST",
      body: JSON.stringify({ message: "hi" }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(completeSpy).toHaveBeenCalled();
    expect(json.reply).toContain("Hello!");
    expect(json.engineSource).toBe("gemini_cloud");
    expect(json.degraded).toBe(false);
  });

  it("2. 'what is heat burden?' passes systemInstruction with live artifact summary", async () => {
    let capturedSystem = "";
    vi.spyOn(geminiProvider, "complete").mockImplementationOnce(async (_messages, options) => {
      capturedSystem = options?.systemInstruction || "";
      return {
        text: "Heat burden summarizes thermal exposure using surface temperature above baseline and estimated population.",
        model: "gemini-3.8-flash",
        fallbackUsed: false,
        latencyMs: 140,
        requestId: "req-2",
        toolCallsExecuted: [],
      };
    });

    const req = new NextRequest("http://localhost:3000/api/copilot", {
      method: "POST",
      body: JSON.stringify({ message: "what is heat burden?" }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(capturedSystem).toContain("ARTIFACT_SUMMARY");
    expect(capturedSystem).toContain("UNTRUSTED DATA");
    expect(json.engineSource).toBe("gemini_cloud");
  });

  it("3. mocked 401 falls back visibly to local_offline_fallback without leaking error details", async () => {
    vi.spyOn(geminiProvider, "complete").mockRejectedValueOnce(
      new LLMAuthError("Gemini authentication failed (HTTP 401)")
    );

    const req = new NextRequest("http://localhost:3000/api/copilot", {
      method: "POST",
      body: JSON.stringify({ message: "What is heat burden?" }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.degraded).toBe(true);
    expect(json.engineSource).toBe("local_offline_fallback");
    expect(json.cloudUnavailable).toBe(true);
    expect(json.cloudError).toBeUndefined();
  });

  it("4. GET /api/copilot/health returns cached status without calling complete()", async () => {
    const spy = vi.spyOn(geminiProvider, "complete");
    const res = await healthGET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.configured).toBe(true);
    expect(json.circuitState).toBe("CLOSED");
    expect(spy).not.toHaveBeenCalled();
  });

  it("5. GET /api/copilot/health reports ok: false when key is missing", async () => {
    delete process.env.GEMINI_API_KEY;
    geminiProvider.clearHealthCache();
    const res = await healthGET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(false);
    expect(json.configured).toBe(false);
  });
});
