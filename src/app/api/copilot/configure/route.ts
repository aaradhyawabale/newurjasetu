import { errorResponse } from "@/server/utils/response";

/**
 * In-app API key configuration has been permanently removed.
 * Configure GEMINI_API_KEY, GEMINI_MODEL, and GEMINI_FALLBACK_MODEL
 * via server environment variables (.env.local locally, host secret manager in production).
 *
 * @license Apache-2.0
 */
export async function POST() {
  return errorResponse(
    "In-app AI configuration has been removed. Configure GEMINI_API_KEY via server environment variables.",
    "GONE",
    410
  );
}

export async function GET() {
  return errorResponse(
    "In-app AI configuration has been removed. Configure GEMINI_API_KEY via server environment variables.",
    "GONE",
    410
  );
}
