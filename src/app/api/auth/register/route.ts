import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/server/db/prisma";
import { hashPassword, createSessionToken, setSessionCookie } from "@/server/auth/session";
import { authRegisterRateLimiter } from "@/server/ai/llm/rate-limiter";
import { successResponse, errorResponse, handleRouteError, getClientIp } from "@/server/utils/response";

const registerSchema = z.object({
  email: z.string().email("Invalid email address").max(254),
  password: z.string().min(6, "Password must be at least 6 characters").max(128),
  name: z.string().max(120).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const rate = authRegisterRateLimiter.check(getClientIp(req));
    if (!rate.allowed) {
      return errorResponse(
        "Too many registration attempts. Please try again shortly.",
        "RATE_LIMIT_EXCEEDED",
        429
      );
    }

    const body = await req.json();
    const parsed = registerSchema.parse(body);

    const existing = await prisma.user.findUnique({
      where: { email: parsed.email.toLowerCase() },
    });

    if (existing) {
      return errorResponse("User with this email already exists", "EMAIL_EXISTS", 400);
    }

    const passwordHash = await hashPassword(parsed.password);

    const user = await prisma.user.create({
      data: {
        email: parsed.email.toLowerCase(),
        passwordHash,
        name: parsed.name?.trim() || parsed.email.split("@")[0],
        scenarios: {
          create: {
            name: "Untitled scenario",
          },
        },
      },
      include: {
        scenarios: true,
      },
    });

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
      defaultScenarioId: user.scenarios[0]?.id,
    });

    setSessionCookie(response, token);
    return response;
  } catch (err) {
    return handleRouteError(err);
  }
}
