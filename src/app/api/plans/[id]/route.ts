/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Plan Single API: /api/plans/[id]
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/server/db/prisma";
import { requireAuthUser } from "@/server/auth/session";
import { errorResponse, handleRouteError } from "@/server/utils/response";

const MAX_SNAPSHOT_BYTES = 262144;

const updatePlanSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  status: z.enum(["Draft", "Saved", "Forwarded"]).optional(),
  inputsSnapshot: z.union([z.string().max(MAX_SNAPSHOT_BYTES), z.record(z.any())]).optional(),
  outputsSnapshot: z.union([z.string().max(MAX_SNAPSHOT_BYTES), z.record(z.any())]).optional(),
  sections: z.union([z.string().max(MAX_SNAPSHOT_BYTES), z.record(z.any())]).optional(),
  notes: z.string().max(10000).optional(),
});

export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireAuthUser(req);
    const plan = await prisma.plan.findFirst({
      where: { id: params.id, userId: user.userId, isDeleted: false },
      include: {
        versions: {
          orderBy: { versionNumber: "desc" },
        },
        events: {
          orderBy: { timestamp: "desc" },
        },
      },
    });

    if (!plan) {
      return errorResponse("Plan not found", "NOT_FOUND", 404);
    }

    return NextResponse.json({ success: true, data: plan });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireAuthUser(req);
    const existing = await prisma.plan.findFirst({
      where: { id: params.id, userId: user.userId, isDeleted: false },
      select: { id: true },
    });
    if (!existing) {
      return errorResponse("Plan not found", "NOT_FOUND", 404);
    }

    const rawBody = await req.json();
    const parsed = updatePlanSchema.parse(rawBody);

    const updateData: any = {};
    if (parsed.title !== undefined) updateData.title = parsed.title;
    if (parsed.status !== undefined) updateData.status = parsed.status;
    if (parsed.notes !== undefined) updateData.notes = parsed.notes;

    if (parsed.inputsSnapshot !== undefined) {
      const s =
        typeof parsed.inputsSnapshot === "string"
          ? parsed.inputsSnapshot
          : JSON.stringify(parsed.inputsSnapshot);
      if (s.length > MAX_SNAPSHOT_BYTES) {
        return errorResponse("Plan payload exceeds maximum allowed size", "PAYLOAD_TOO_LARGE", 413);
      }
      updateData.inputsSnapshot = s;
    }

    if (parsed.outputsSnapshot !== undefined) {
      const s =
        typeof parsed.outputsSnapshot === "string"
          ? parsed.outputsSnapshot
          : JSON.stringify(parsed.outputsSnapshot);
      if (s.length > MAX_SNAPSHOT_BYTES) {
        return errorResponse("Plan payload exceeds maximum allowed size", "PAYLOAD_TOO_LARGE", 413);
      }
      updateData.outputsSnapshot = s;
    }

    if (parsed.sections !== undefined) {
      const s =
        typeof parsed.sections === "string"
          ? parsed.sections
          : JSON.stringify(parsed.sections);
      if (s.length > MAX_SNAPSHOT_BYTES) {
        return errorResponse("Plan payload exceeds maximum allowed size", "PAYLOAD_TOO_LARGE", 413);
      }
      updateData.sections = s;
    }

    const updated = await prisma.plan.update({
      where: { id: params.id },
      data: updateData,
      include: {
        versions: { orderBy: { versionNumber: "desc" } },
        events: { orderBy: { timestamp: "desc" } },
      },
    });

    return NextResponse.json({ success: true, data: updated });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireAuthUser(req);
    const existing = await prisma.plan.findFirst({
      where: { id: params.id, userId: user.userId, isDeleted: false },
      select: { id: true },
    });
    if (!existing) {
      return errorResponse("Plan not found", "NOT_FOUND", 404);
    }

    await prisma.plan.update({
      where: { id: params.id },
      data: { isDeleted: true },
    });

    return NextResponse.json({ success: true, message: "Plan deleted successfully" });
  } catch (err) {
    return handleRouteError(err);
  }
}
