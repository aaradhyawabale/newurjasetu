import { NextRequest } from "next/server";
import { z } from "zod";
import { getSessionUser, requireAuthUser } from "@/server/auth/session";
import { successResponse, errorResponse, handleRouteError } from "@/server/utils/response";
import {
  generateCopilotResponse,
  generateLocalCopilotResponse,
  isAIConfigured,
  AIAdvisorError,
  CopilotChatContext,
} from "@/server/ai/advisor";
import { geminiProvider } from "@/server/ai/llm/gemini-provider";
import {
  extractRateLimitKey,
  globalAIDailyQuotaLimiter,
  globalAIRouteRateLimiter,
} from "@/server/ai/llm";

const MAX_BODY_BYTES = 64 * 1024;
const MAX_HISTORY_TURNS = 10;
const MAX_HISTORY_CHARS = 12_000;

const CopilotRequestSchema = z.object({
  message: z.string().trim().min(1, "Message is required and cannot be empty").max(2000),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(4000),
      })
    )
    .max(MAX_HISTORY_TURNS)
    .optional(),
  context: z.record(z.unknown()).optional(),
});

export async function GET(req: NextRequest) {
  try {
    const isDiagnostic = req.nextUrl?.searchParams?.get("diagnostic") === "true";
    if (isDiagnostic) {
      await requireAuthUser(req);
      const { runGeminiConnectionDiagnostic } = await import("@/server/ai/diagnostic");
      const diagnostic = await runGeminiConnectionDiagnostic();
      return successResponse(diagnostic);
    }

    const snapshot = geminiProvider.getHealthSnapshot();
    return successResponse({
      ...snapshot,
      hasLocalEngine: true,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    // Optional planner authentication: guests and planners can both query Copilot
    await getSessionUser(req).catch(() => null);

    // Rate limiting (bounded IP key)
    const clientKey = extractRateLimitKey(req.headers);
    const rateCheck = globalAIRouteRateLimiter.check(clientKey);
    if (!rateCheck.allowed) {
      return errorResponse(
        "Too many requests to AI Copilot. Please wait a moment.",
        "RATE_LIMIT_EXCEEDED",
        429
      );
    }

    // Read body with explicit size ceiling
    let rawBody: string;
    try {
      rawBody = await req.text();
    } catch {
      return errorResponse("Failed to read request body", "BAD_REQUEST", 400);
    }
    if (Buffer.byteLength(rawBody, "utf8") > MAX_BODY_BYTES) {
      return errorResponse("Request payload too large (max 64KB)", "PAYLOAD_TOO_LARGE", 413);
    }

    let jsonBody: unknown;
    try {
      jsonBody = JSON.parse(rawBody);
    } catch {
      return errorResponse("Invalid JSON payload", "BAD_REQUEST", 400);
    }

    const parsed = CopilotRequestSchema.safeParse(jsonBody);
    if (!parsed.success) {
      return errorResponse(
        parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "),
        "BAD_REQUEST",
        400
      );
    }

    const { message, history, context } = parsed.data;
    const totalHistoryChars = (history || []).reduce((sum, t) => sum + t.content.length, 0);
    if (totalHistoryChars > MAX_HISTORY_CHARS) {
      return errorResponse("Conversation history exceeds size limit", "BAD_REQUEST", 400);
    }

    const typedContext = context as CopilotChatContext | undefined;

    // Missing API key → honest offline fallback
    if (!isAIConfigured()) {
      const local = generateLocalCopilotResponse(message, typedContext, history);
      return successResponse({
        ...local,
        engineSource: "local_offline_fallback",
        degraded: true,
        cloudUnavailable: true,
        error: "LLM_NOT_CONFIGURED",
      });
    }

    // Global UTC-day quota ceiling → honest offline fallback
    const quota = globalAIDailyQuotaLimiter.check();
    if (!quota.allowed) {
      const local = generateLocalCopilotResponse(message, typedContext, history);
      return successResponse({
        ...local,
        engineSource: "local_offline_fallback",
        degraded: true,
        cloudUnavailable: true,
        error: "DAILY_QUOTA_REACHED",
      });
    }

    try {
      const result = await generateCopilotResponse(message, typedContext, history);
      return successResponse(result);
    } catch (err: unknown) {
      const statusCode = Number((err as any)?.statusCode ?? 500);
      const code = String((err as any)?.code || "LLM_ERROR");
      // Log metadata only — no raw prompts, replies, or keys
      console.error(`[Copilot Fallback] status=${statusCode} code=${code}`);

      const local = generateLocalCopilotResponse(message, typedContext, history);
      return successResponse({
        ...local,
        engineSource: "local_offline_fallback",
        degraded: true,
        cloudUnavailable: true,
        error: code,
      });
    }
  } catch (err: unknown) {
    if (err instanceof AIAdvisorError) {
      return errorResponse(err.message, err.code, err.statusCode);
    }
    return handleRouteError(err);
  }
}
