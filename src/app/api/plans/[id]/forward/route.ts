/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Plan Forwarding API: /api/plans/[id]/forward
 * Requires authentication and verifies plan ownership before recording hand-off.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/server/db/prisma";
import { requireAuthUser } from "@/server/auth/session";
import { handleRouteError } from "@/server/utils/response";
import { extractPlanOwnerId, sanitizePlanForClient } from "@/server/plans/ownership";

const forwardPlanSchema = z.object({
  recipient: z.string().trim().min(1, "Recipient role or department is required").max(200),
  notes: z.string().max(5_000).default(""),
  attachDossier: z.boolean().default(true),
});

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireAuthUser(req);
    const rawBody = await req.json();
    const { recipient, notes } = forwardPlanSchema.parse(rawBody);

    const plan = await prisma.plan.findUnique({
      where: { id: params.id },
    });

    if (!plan || plan.isDeleted || extractPlanOwnerId(plan.inputsSnapshot) !== user.userId) {
      return NextResponse.json({ success: false, error: "Plan not found" }, { status: 404 });
    }

    const event = await prisma.planEvent.create({
      data: {
        planId: plan.id,
        eventType: "Forwarded",
        recipient: recipient.trim(),
        notes: notes.trim(),
      },
    });

    const updatedPlan = await prisma.plan.update({
      where: { id: plan.id },
      data: { status: "Forwarded" },
    });

    const shareUrl = `/plans/${plan.id}`;
    const mailtoSubject = encodeURIComponent(`[UrjaSetu] Municipal Climate Plan Forwarded: ${plan.title}`);
    const mailtoBody = encodeURIComponent(
      `Respected ${recipient},\n\nThe municipal heat priority and greening plan "${plan.title}" has been forwarded for departmental review and implementation.\n\nReview the live digital plan here:\nhttps://urjasetu.pune.gov.in/plans/${plan.id}\n\nNote:\n${notes || "No additional notes."}\n\nGenerated via UrjaSetu Pune Heat Intelligence Platform.\nHand-off recorded on ${new Date().toISOString()}`
    );
    const mailtoLink = `mailto:?subject=${mailtoSubject}&body=${mailtoBody}`;

    return NextResponse.json({
      success: true,
      data: {
        event,
        plan: sanitizePlanForClient(updatedPlan),
        shareUrl,
        mailtoLink,
      },
    });
  } catch (err: any) {
    if (err?.message === "UNAUTHORIZED") return handleRouteError(err);
    return NextResponse.json(
      { success: false, error: "Failed to forward plan" },
      { status: 400 }
    );
  }
}
