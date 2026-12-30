/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Plan API: /api/plans
 * List plans and create/autosave draft plans.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/server/db/prisma";
import { requireAuthUser } from "@/server/auth/session";
import { errorResponse, handleRouteError } from "@/server/utils/response";

const MAX_SNAPSHOT_BYTES = 262144;

const createPlanSchema = z.object({
  id: z.string().min(1).max(120).optional(),
  title: z.string().trim().min(1).max(200).default("Untitled Municipal Heat Plan"),
  status: z.enum(["Draft", "Saved", "Forwarded"]).default("Draft"),
  inputsSnapshot: z.union([z.string().max(MAX_SNAPSHOT_BYTES), z.record(z.any())]).default("{}"),
  outputsSnapshot: z.union([z.string().max(MAX_SNAPSHOT_BYTES), z.record(z.any())]).default("{}"),
  sections: z.union([z.string().max(MAX_SNAPSHOT_BYTES), z.record(z.any())]).default("{}"),
  notes: z.string().max(10000).default(""),
});

export async function GET(req: NextRequest) {
  try {
    const user = await requireAuthUser(req);
    const plans = await prisma.plan.findMany({
      where: { userId: user.userId, isDeleted: false },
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

    return NextResponse.json({ success: true, data: plans });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireAuthUser(req);
    const rawBody = await req.json();
    const parsed = createPlanSchema.parse(rawBody);

    const inputsStr = typeof parsed.inputsSnapshot === "string"
      ? parsed.inputsSnapshot
      : JSON.stringify(parsed.inputsSnapshot);

    const outputsStr = typeof parsed.outputsSnapshot === "string"
      ? parsed.outputsSnapshot
      : JSON.stringify(parsed.outputsSnapshot);

    const sectionsStr = typeof parsed.sections === "string"
      ? parsed.sections
      : JSON.stringify(parsed.sections);

    if (
      inputsStr.length > MAX_SNAPSHOT_BYTES ||
      outputsStr.length > MAX_SNAPSHOT_BYTES ||
      sectionsStr.length > MAX_SNAPSHOT_BYTES
    ) {
      return errorResponse("Plan payload exceeds maximum allowed size", "PAYLOAD_TOO_LARGE", 413);
    }

    let plan;
    if (parsed.id) {
      const existing = await prisma.plan.findUnique({
        where: { id: parsed.id },
        select: { id: true, userId: true, isDeleted: true },
      });

      if (existing) {
        if (existing.userId !== user.userId || existing.isDeleted) {
          return errorResponse("Plan not found", "NOT_FOUND", 404);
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
            userId: user.userId,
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
          userId: user.userId,
          title: parsed.title,
          status: parsed.status,
          inputsSnapshot: inputsStr,
          outputsSnapshot: outputsStr,
          sections: sectionsStr,
          notes: parsed.notes,
        },
      });
    }

    return NextResponse.json({ success: true, data: plan });
  } catch (err) {
    return handleRouteError(err);
  }
}
