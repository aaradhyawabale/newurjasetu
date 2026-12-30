import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/server/db/prisma";
import { verifyPassword, createSessionToken, setSessionCookie } from "@/server/auth/session";
import { authLoginRateLimiter } from "@/server/ai/llm/rate-limiter";
import { successResponse, errorResponse, handleRouteError, getClientIp } from "@/server/utils/response";

const loginSchema = z.object({
  email: z.string().email("Invalid email address").max(254),
  password: z.string().min(1, "Password is required").max(128),
});

export async function POST(req: NextRequest) {
  try {
    const rate = authLoginRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      return errorResponse(
        "Too many login attempts. Please wait a minute before trying again.",
        "RATE_LIMIT_EXCEEDED",
        429
      );
    }

    const body = await req.json();
    const parsed = loginSchema.parse(body);

    const user = await prisma.user.findUnique({
      where: { email: parsed.email.toLowerCase() },
    });

    if (!user) {
      return errorResponse("Invalid email or password", "INVALID_CREDENTIALS", 401);
    }

    const isValid = await verifyPassword(parsed.password, user.passwordHash);
    if (!isValid) {
      return errorResponse("Invalid email or password", "INVALID_CREDENTIALS", 401);
    }

    const token = await createSessionToken({
      userId: user.id,
      email: user.email,
      name: user.name,
    });

    const response = successResponse({
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
      },
    });

    setSessionCookie(response, token);
    return response;
  } catch (err) {
    return handleRouteError(err);
  }
}
