import { NextResponse } from "next/server";
import { geminiProvider } from "@/server/ai/llm/gemini-provider";

export const dynamic = "force-dynamic";

/**
 * Cached, zero-generation health check endpoint for Google Gemini.
 * GET /api/copilot/health
 *
 * Returns configuration and circuit-breaker status without consuming API quota
 * or exposing secrets.
 */
export async function GET() {
  const snapshot = geminiProvider.getHealthSnapshot();
  return NextResponse.json(snapshot, { status: 200 });
}
