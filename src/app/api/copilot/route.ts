import { NextRequest } from "next/server";
import { requireAuthUser } from "@/server/auth/session";
import { successResponse, errorResponse, handleRouteError } from "@/server/utils/response";
import {
  generateCopilotResponse,
  generateLocalCopilotResponse,
  isAIConfigured,
  getAIModel,
  sanitizeErrorMessage,
  AIAdvisorError,
  CopilotChatContext,
  CopilotChatMessage,
} from "@/server/ai/advisor";
import { nuGenProvider } from "@/server/ai/llm/nugen-provider";
import { LLMAuthError, LLMTimeoutError } from "@/server/ai/llm/types";
import { globalAIRouteRateLimiter } from "@/server/ai/llm";

export async function GET(req: NextRequest) {
  const isDiagnostic = req.nextUrl?.searchParams?.get("diagnostic") === "true";
  if (isDiagnostic) {
    try {
      await requireAuthUser(req);
      const { runNuGenConnectionDiagnostic } = await import("@/server/ai/diagnostic");
      const diagnostic = await runNuGenConnectionDiagnostic();
      return successResponse(diagnostic);
    } catch (err) {
      return handleRouteError(err);
    }
  }

  return successResponse({
    configured: isAIConfigured(),
    model: getAIModel(),
    status: "ready",
    hasLocalEngine: true,
  });
}

export async function POST(req: NextRequest) {
  try {
    await requireAuthUser(req);

    // Apply per-IP rate limit
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "127.0.0.1";
    const rateCheck = globalAIRouteRateLimiter.check(ip);
    if (!rateCheck.allowed) {
      return errorResponse("Too many requests to AI Copilot. Please wait a moment.", "RATE_LIMIT_EXCEEDED", 429);
    }

    let body: any;
    try {
      body = await req.json();
    } catch {
      return errorResponse("Invalid JSON payload", "BAD_REQUEST", 400);
    }

    const { message, context, history, fallbackToLocal } = body as {
      message?: string;
      context?: CopilotChatContext;
      history?: CopilotChatMessage[];
      fallbackToLocal?: boolean;
    };

    if (!message || typeof message !== "string" || message.trim().length === 0) {
      return errorResponse("Message is required and cannot be empty", "BAD_REQUEST", 400);
    }

    // If NuGen API key is missing on the server
    if (!isAIConfigured()) {
      console.error("[Copilot Error] NUGEN_API_KEY environment variable is not configured or empty.");
      if (fallbackToLocal === true) {
        const localRes = generateLocalCopilotResponse(message.trim(), context, history);
        return successResponse({
          ...localRes,
          modelUsed: "local-gis-rules-engine",
          engineSource: "local_gis_engine",
          cloudUnavailable: true,
          cloudError: "NuGen API key is not configured on the server.",
        });
      }
      return errorResponse(
        "AI Copilot cloud key is not configured on the server.",
        "KEY_NOT_CONFIGURED",
        503
      );
    }

    // Default route is ALWAYS NuGen AI
    try {
      const result = await generateCopilotResponse(message.trim(), context, history);
      return successResponse({
        ...result,
        engineSource: "nugen_cloud",
      });
    } catch (err: unknown) {
      const sanitizedErr = sanitizeErrorMessage(err);
      const endpoint = `${nuGenProvider.getBaseUrl()}/inference/chat/completions`;
      const model = nuGenProvider.getModel();

      let statusCode = 500;
      let errorType: "LLM_UNAUTHORIZED" | "LLM_TIMEOUT" | "LLM_ERROR" = "LLM_ERROR";

      if (
        err instanceof LLMAuthError ||
        (err as any)?.statusCode === 401 ||
        (err as any)?.statusCode === 403 ||
        (err as any)?.code === "KEY_NOT_CONFIGURED" ||
        (err as any)?.code === "AUTH_ERROR"
      ) {
        statusCode = 401;
        errorType = "LLM_UNAUTHORIZED";
      } else if (
        err instanceof LLMTimeoutError ||
        (err as any)?.statusCode === 504 ||
        (err as any)?.code === "TIMEOUT"
      ) {
        statusCode = 504;
        errorType = "LLM_TIMEOUT";
      }

      console.error(
        `[Copilot LLM Failure] Status: ${statusCode}, Endpoint: ${endpoint}, Model: ${model}, Response: ${sanitizedErr}`
      );

      if (fallbackToLocal === true) {
        const localRes = generateLocalCopilotResponse(message.trim(), context, history);
        return successResponse({
          ...localRes,
          modelUsed: "local-gis-rules-engine",
          engineSource: "local_gis_engine",
          cloudUnavailable: true,
          cloudError: sanitizedErr,
        });
      }

      return errorResponse(sanitizedErr, errorType, statusCode);
    }
  } catch (err: unknown) {
    if (err instanceof AIAdvisorError) {
      return errorResponse(err.message, err.code, err.statusCode);
    }
    return handleRouteError(err);
  }
}
