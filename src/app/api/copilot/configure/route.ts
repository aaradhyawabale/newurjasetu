import { NextRequest, NextResponse } from "next/server";
import { requireAuthUser } from "@/server/auth/session";
import { handleRouteError } from "@/server/utils/response";

/**
 * Disabled endpoint: runtime .env.local mutation and process.env overwrites
 * are prohibited for security. Configure NUGEN_API_KEY via environment variables.
 */
export async function POST(req: NextRequest) {
  try {
    await requireAuthUser(req);

    return NextResponse.json(
      {
        success: false,
        code: "RUNTIME_ENV_MUTATION_DISABLED",
        error: "Runtime configuration of .env.local is disabled for security.",
        message:
          "Runtime .env.local writes are disabled. Set NUGEN_API_KEY and NUGEN_MODEL in your host environment variables or local .env file and restart the server.",
      },
      { status: 403 }
    );
  } catch (err) {
    return handleRouteError(err);
  }
}
