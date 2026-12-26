/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Plan Single API: /api/plans/[id]
 * Requires authentication and verifies plan ownership on all operations.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/server/db/prisma";
import { requireAuthUser } from "@/server/auth/session";
import { handleRouteError } from "@/server/utils/response";
import { extractPlanOwnerId, sanitizePlanForClient } from "@/server/plans/ownership";

const MAX_PLAN_JSON_CHARS = 250_000;

const updatePlanSchema = z.object({
  title: z.string().trim().min(1).max(200).optional(),
  status: z.enum(["Draft", "Saved", "Forwarded"]).optional(),
  inputsSnapshot: z.union([z.string().max(MAX_PLAN_JSON_CHARS), z.record(z.any())]).optional(),
  outputsSnapshot: z.union([z.string().max(MAX_PLAN_JSON_CHARS), z.record(z.any())]).optional(),
  sections: z.union([z.string().max(MAX_PLAN_JSON_CHARS), z.record(z.any())]).optional(),
  notes: z.string().max(10_000).optional(),
});

export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireAuthUser(req);

    const plan = await prisma.plan.findUnique({
      where: { id: params.id },
      include: {
        versions: { orderBy: { versionNumber: "desc" } },
        events: { orderBy: { timestamp: "desc" } },
      },
    });

    if (!plan || plan.isDeleted || extractPlanOwnerId(plan.inputsSnapshot) !== user.userId) {
      return NextResponse.json(
        { success: false, error: "Plan not found" },
        { status: 404 }
      );
    }

    return NextResponse.json({ success: true, data: sanitizePlanForClient(plan) });
  } catch (err: any) {
    if (err?.message === "UNAUTHORIZED") return handleRouteError(err);
    return NextResponse.json(
      { success: false, error: "Failed to load plan" },
      { status: 500 }
    );
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireAuthUser(req);
    const existing = await prisma.plan.findUnique({ where: { id: params.id } });

    if (!existing || existing.isDeleted || extractPlanOwnerId(existing.inputsSnapshot) !== user.userId) {
      return NextResponse.json(
        { success: false, error: "Plan not found" },
        { status: 404 }
      );
    }

    const rawBody = await req.json();
    const parsed = updatePlanSchema.parse(rawBody);

    const updateData: Record<string, any> = {};
    if (parsed.title !== undefined) updateData.title = parsed.title;
    if (parsed.status !== undefined) updateData.status = parsed.status;
    if (parsed.notes !== undefined) updateData.notes = parsed.notes;

    if (parsed.inputsSnapshot !== undefined) {
      let inputsObj: Record<string, any> = {};
      if (typeof parsed.inputsSnapshot === "string") {
        try {
          inputsObj = JSON.parse(parsed.inputsSnapshot || "{}");
        } catch {
          return NextResponse.json({ success: false, error: "Invalid inputsSnapshot JSON" }, { status: 400 });
        }
      } else {
        inputsObj = { ...parsed.inputsSnapshot };
      }
      inputsObj._ownerUserId = user.userId;
      updateData.inputsSnapshot = JSON.stringify(inputsObj);
    }

    if (parsed.outputsSnapshot !== undefined) {
      updateData.outputsSnapshot =
        typeof parsed.outputsSnapshot === "string"
          ? parsed.outputsSnapshot
          : JSON.stringify(parsed.outputsSnapshot);
    }

    if (parsed.sections !== undefined) {
      updateData.sections =
        typeof parsed.sections === "string"
          ? parsed.sections
          : JSON.stringify(parsed.sections);
    }

    const updated = await prisma.plan.update({
      where: { id: params.id },
      data: updateData,
      include: {
        versions: { orderBy: { versionNumber: "desc" } },
        events: { orderBy: { timestamp: "desc" } },
      },
    });

    return NextResponse.json({ success: true, data: sanitizePlanForClient(updated) });
  } catch (err: any) {
    if (err?.message === "UNAUTHORIZED") return handleRouteError(err);
    return NextResponse.json(
      { success: false, error: "Failed to update plan" },
      { status: 400 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireAuthUser(req);
    const existing = await prisma.plan.findUnique({ where: { id: params.id } });

    if (!existing || existing.isDeleted || extractPlanOwnerId(existing.inputsSnapshot) !== user.userId) {
      return NextResponse.json(
        { success: false, error: "Plan not found" },
        { status: 404 }
      );
    }

    await prisma.plan.update({
      where: { id: params.id },
      data: { isDeleted: true },
    });

    return NextResponse.json({ success: true, message: "Plan deleted successfully" });
  } catch (err: any) {
    if (err?.message === "UNAUTHORIZED") return handleRouteError(err);
    return NextResponse.json(
      { success: false, error: "Failed to delete plan" },
      { status: 500 }
    );
  }
}
