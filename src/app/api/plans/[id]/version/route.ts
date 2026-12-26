/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Plan Versioning API: /api/plans/[id]/version
 * Requires authentication and verifies plan ownership before creating snapshot.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/server/db/prisma";
import { requireAuthUser } from "@/server/auth/session";
import { handleRouteError } from "@/server/utils/response";
import { extractPlanOwnerId, sanitizePlanForClient } from "@/server/plans/ownership";

const createVersionSchema = z.object({
  versionName: z.string().trim().min(1).max(200).default("Municipal Approval Snapshot"),
  notes: z.string().max(5_000).default(""),
});

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireAuthUser(req);
    const rawBody = await req.json().catch(() => ({}));
    const { versionName, notes } = createVersionSchema.parse(rawBody);

    const plan = await prisma.plan.findUnique({
      where: { id: params.id },
      include: {
        versions: { orderBy: { versionNumber: "desc" }, take: 1 },
      },
    });

    if (!plan || plan.isDeleted || extractPlanOwnerId(plan.inputsSnapshot) !== user.userId) {
      return NextResponse.json({ success: false, error: "Plan not found" }, { status: 404 });
    }

    const sanitizedPlan = sanitizePlanForClient(plan);
    const nextVerNumber = (plan.versions[0]?.versionNumber || 0) + 1;

    const version = await prisma.planVersion.create({
      data: {
        planId: plan.id,
        versionNumber: nextVerNumber,
        versionName: versionName.trim(),
        inputsSnapshot: sanitizedPlan.inputsSnapshot,
        outputsSnapshot: plan.outputsSnapshot,
        sections: plan.sections,
        notes: notes || plan.notes,
      },
    });

    await prisma.planEvent.create({
      data: {
        planId: plan.id,
        eventType: "VersionSaved",
        notes: `Created version v${nextVerNumber}: ${versionName}`,
      },
    });

    await prisma.plan.update({
      where: { id: plan.id },
      data: { status: "Saved" },
    });

    return NextResponse.json({ success: true, data: version });
  } catch (err: any) {
    if (err?.message === "UNAUTHORIZED") return handleRouteError(err);
    return NextResponse.json(
      { success: false, error: "Failed to create version" },
      { status: 400 }
    );
  }
}
