/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Plan API: /api/plans
 * Authenticated list & create/autosave draft plans with ownership enforcement.
 * Note: Uses _ownerUserId inside inputsSnapshot until a dedicated Plan.userId FK
 * migration is applied on the production PostgreSQL database.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/server/db/prisma";
import { requireAuthUser } from "@/server/auth/session";
import { handleRouteError } from "@/server/utils/response";
import {
  parseJsonObject,
  extractPlanOwnerId,
  sanitizePlanForClient,
} from "@/server/plans/ownership";

const MAX_PLAN_JSON_CHARS = 250_000;

const createPlanSchema = z.object({
  id: z.string().trim().min(1).max(128).optional(),
  title: z.string().trim().min(1).max(200).default("Untitled Municipal Heat Plan"),
  status: z.enum(["Draft", "Saved", "Forwarded"]).default("Draft"),
  inputsSnapshot: z.union([z.string().max(MAX_PLAN_JSON_CHARS), z.record(z.any())]).default("{}"),
  outputsSnapshot: z.union([z.string().max(MAX_PLAN_JSON_CHARS), z.record(z.any())]).default("{}"),
  sections: z.union([z.string().max(MAX_PLAN_JSON_CHARS), z.record(z.any())]).default("{}"),
  notes: z.string().max(10_000).default(""),
});

export async function GET(req: NextRequest) {
  try {
    const user = await requireAuthUser(req);

    const plans = await prisma.plan.findMany({
      where: { isDeleted: false },
      orderBy: { updatedAt: "desc" },
      include: {
        versions: {
          select: { id: true, versionNumber: true, versionName: true, createdAt: true },
          orderBy: { versionNumber: "desc" },
        },
        events: {
          select: { id: true, eventType: true, recipient: true, timestamp: true },
          orderBy: { timestamp: "desc" },
        },
      },
    });

    // Enforce ownership: return only plans owned by the authenticated user
    const owned = plans
      .filter((p) => extractPlanOwnerId(p.inputsSnapshot) === user.userId)
      .map((p) => sanitizePlanForClient(p));

    return NextResponse.json({ success: true, data: owned });
  } catch (err: any) {
    if (err?.message === "UNAUTHORIZED") return handleRouteError(err);
    return NextResponse.json(
      { success: false, error: "Failed to load plans" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuthUser(req);
    const rawBody = await req.json();
    const parsed = createPlanSchema.parse(rawBody);

    const inputsObj = parseJsonObject(parsed.inputsSnapshot);
    inputsObj._ownerUserId = user.userId;
    const inputsStr = JSON.stringify(inputsObj);

    const outputsStr =
      typeof parsed.outputsSnapshot === "string"
        ? parsed.outputsSnapshot
        : JSON.stringify(parsed.outputsSnapshot);

    const sectionsStr =
      typeof parsed.sections === "string"
        ? parsed.sections
        : JSON.stringify(parsed.sections);

    let plan;
    if (parsed.id) {
      const existing = await prisma.plan.findUnique({ where: { id: parsed.id } });
      if (existing) {
        const ownerId = extractPlanOwnerId(existing.inputsSnapshot);
        if (ownerId !== user.userId) {
          return NextResponse.json(
            { success: false, error: "Plan not found" },
            { status: 404 }
          );
        }
        plan = await prisma.plan.update({
          where: { id: parsed.id },
          data: {
            title: parsed.title,
            status: parsed.status,
            inputsSnapshot: inputsStr,
            outputsSnapshot: outputsStr,
            sections: sectionsStr,
            notes: parsed.notes,
          },
        });
      } else {
        plan = await prisma.plan.create({
          data: {
            id: parsed.id,
            title: parsed.title,
            status: parsed.status,
            inputsSnapshot: inputsStr,
            outputsSnapshot: outputsStr,
            sections: sectionsStr,
            notes: parsed.notes,
          },
        });
      }
    } else {
      plan = await prisma.plan.create({
        data: {
          title: parsed.title,
          status: parsed.status,
          inputsSnapshot: inputsStr,
          outputsSnapshot: outputsStr,
          sections: sectionsStr,
          notes: parsed.notes,
        },
      });
    }

    return NextResponse.json({ success: true, data: sanitizePlanForClient(plan) });
  } catch (err: any) {
    if (err?.message === "UNAUTHORIZED") return handleRouteError(err);
    if (err?.name === "ZodError") {
      return NextResponse.json(
        { success: false, error: "Invalid plan payload" },
        { status: 400 }
      );
    }
    return NextResponse.json(
      { success: false, error: "Failed to save plan" },
      { status: 400 }
    );
  }
}
