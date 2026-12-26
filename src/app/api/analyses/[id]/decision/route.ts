import { NextRequest } from "next/server";
import { prisma } from "@/server/db/prisma";
import { requireAuthUser } from "@/server/auth/session";
import { successResponse, errorResponse, handleRouteError } from "@/server/utils/response";
import {
  generatePlanningInsights,
  isAIConfigured,
  getAIModel,
  AIAdvisorError,
} from "@/server/ai/advisor";
import { decisionForceRefreshLimiter, globalAIDailyQuotaLimiter } from "@/server/ai/llm";
import { AnalysisReportResult } from "@/server/analysis-engine/engine";

const FORCE_REFRESH_COOLDOWN_MS = 60_000;
const lastAnalysisForceAt = new Map<string, number>();

export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireAuthUser(req);
    const configured = isAIConfigured();

    const analysis = await prisma.analysis.findFirst({
      where: {
        userId: user.userId,
        OR: [{ id: params.id }, { placementId: params.id }],
      },
      orderBy: { createdAt: "desc" },
    });

    if (!analysis) {
      return errorResponse("Analysis report not found", "NOT_FOUND", 404);
    }

    let parsedResult: AnalysisReportResult;
    try {
      parsedResult = JSON.parse(analysis.result);
    } catch {
      return errorResponse("Malformed analysis result in storage", "INTERNAL_ERROR", 500);
    }

    const aiInsights = parsedResult.aiInsights || null;

    return successResponse({
      configured,
      model: getAIModel(),
      hasInsights: Boolean(aiInsights),
      aiInsights,
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireAuthUser(req);

    const analysis = await prisma.analysis.findFirst({
      where: {
        userId: user.userId,
        OR: [{ id: params.id }, { placementId: params.id }],
      },
      orderBy: { createdAt: "desc" },
    });

    if (!analysis) {
      return errorResponse("Analysis report not found", "NOT_FOUND", 404);
    }

    let parsedResult: AnalysisReportResult;
    try {
      parsedResult = JSON.parse(analysis.result);
    } catch {
      return errorResponse("Malformed analysis result in storage", "INTERNAL_ERROR", 500);
    }

    // Check query params: if ?force=true is not passed and we already have cached insights, return cached
    const { searchParams } = new URL(req.url);
    const forceRefresh = searchParams.get("force") === "true";

    if (!forceRefresh && parsedResult.aiInsights) {
      return successResponse({
        cached: true,
        aiInsights: parsedResult.aiInsights,
      });
    }

    if (forceRefresh) {
      const userRate = decisionForceRefreshLimiter.check(user.userId);
      if (!userRate.allowed) {
        return errorResponse(
          "Too many forced AI refreshes. Please wait before regenerating.",
          "RATE_LIMIT_EXCEEDED",
          429
        );
      }
      const lastAt = lastAnalysisForceAt.get(analysis.id) ?? 0;
      if (Date.now() - lastAt < FORCE_REFRESH_COOLDOWN_MS) {
        return errorResponse(
          "Please wait 60 seconds before force-refreshing this analysis.",
          "RATE_LIMIT_EXCEEDED",
          429
        );
      }
    }

    if (!isAIConfigured()) {
      return errorResponse(
        "Gemini API key is not configured on the server. Please add GEMINI_API_KEY to your server environment.",
        "KEY_NOT_CONFIGURED",
        503
      );
    }

    const quota = globalAIDailyQuotaLimiter.check();
    if (!quota.allowed) {
      return errorResponse(
        "Daily AI request ceiling reached. Please try again tomorrow.",
        "RATE_LIMIT_EXCEEDED",
        429
      );
    }

    if (forceRefresh) {
      lastAnalysisForceAt.set(analysis.id, Date.now());
    }

    // Call Google Gemini advisor
    const aiInsights = await generatePlanningInsights(parsedResult);

    // Persist insights inside the stored analysis result
    parsedResult.aiInsights = aiInsights;
    await prisma.analysis.update({
      where: { id: analysis.id },
      data: {
        result: JSON.stringify(parsedResult),
      },
    });

    return successResponse({
      cached: false,
      aiInsights,
    });
  } catch (err) {
    if (err instanceof AIAdvisorError) {
      return errorResponse(err.message, err.code, err.statusCode);
    }
    return handleRouteError(err);
  }
}
