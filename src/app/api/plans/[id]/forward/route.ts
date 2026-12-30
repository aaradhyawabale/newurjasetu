/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * Plan Forwarding API: /api/plans/[id]/forward
 * Records a formal municipal hand-off event with recipient role and timestamp.
 */

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/server/db/prisma";
import { requireAuthUser } from "@/server/auth/session";
import { errorResponse, handleRouteError } from "@/server/utils/response";

const forwardPlanSchema = z.object({
  recipient: z.string().trim().min(1, "Recipient role or department is required").max(200),
  notes: z.string().max(10000).default(""),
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

    const plan = await prisma.plan.findFirst({
      where: { id: params.id, userId: user.userId, isDeleted: false },
    });

    if (!plan) {
      return errorResponse("Plan not found", "NOT_FOUND", 404);
    }

    // Record Forward event
    const event = await prisma.planEvent.create({
      data: {
        planId: plan.id,
        eventType: "Forwarded",
        recipient: recipient.trim(),
        notes: notes.trim(),
      },
    });

    // Update plan status
    const updatedPlan = await prisma.plan.update({
      where: { id: plan.id },
      data: { status: "Forwarded" },
    });

    const shareUrl = `/plans/${plan.id}`;
    const fullShareUrl = `${req.nextUrl.origin}${shareUrl}`;
    const mailtoSubject = encodeURIComponent(`[UrjaSetu] Municipal Climate Plan Forwarded: ${plan.title}`);
    const mailtoBody = encodeURIComponent(
      `Respected ${recipient},\n\nThe municipal heat priority and greening plan "${plan.title}" has been forwarded for departmental review and implementation.\n\nReview the live digital plan here:\n${fullShareUrl}\n\nNote:\n${notes || "No additional notes."}\n\nGenerated via UrjaSetu Urban Heat Intelligence Platform.\nHand-off recorded on ${new Date().toISOString()}`
    );
    const mailtoLink = `mailto:?subject=${mailtoSubject}&body=${mailtoBody}`;

    return NextResponse.json({
      success: true,
      data: {
        event,
        plan: updatedPlan,
        shareUrl,
        mailtoLink,
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
