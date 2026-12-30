import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/server/db/prisma";
import { requireAuthUser } from "@/server/auth/session";
import { errorResponse, handleRouteError, sanitizeHeaderFilename } from "@/server/utils/response";
import { generateReportPdf } from "@/server/pdf/generate-report-pdf";

export const dynamic = "force-dynamic";

export async function GET(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireAuthUser(req);

    const analysis = await prisma.analysis.findFirst({
      where: {
        userId: user.userId,
        OR: [{ id: params.id }, { placementId: params.id }],
      },
      orderBy: { createdAt: "desc" },
    });

    if (!analysis) {
      return errorResponse("Analysis report not found", "NOT_FOUND", 404);
    }

    const report = JSON.parse(analysis.result);
    const pdfBytes = await generateReportPdf(report);

    const safeType = sanitizeHeaderFilename(report?.placementSnapshot?.type || "Site", "Site", 40);
    const safeId = sanitizeHeaderFilename(analysis.id.substring(0, 8), "report", 16);

    return new Response(Buffer.from(pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="UrjaSetu-Report-${safeType}-${safeId}.pdf"`,
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    const user = await requireAuthUser(req);
    const body = await req.json().catch(() => ({}));
    const mapPngBase64 = body.mapImage;

    const analysis = await prisma.analysis.findFirst({
      where: {
        userId: user.userId,
        OR: [{ id: params.id }, { placementId: params.id }],
      },
      orderBy: { createdAt: "desc" },
    });

    if (!analysis) {
      return errorResponse("Analysis report not found", "NOT_FOUND", 404);
    }

    const report = JSON.parse(analysis.result);
    const pdfBytes = await generateReportPdf(report, mapPngBase64);

    const safeType = sanitizeHeaderFilename(report?.placementSnapshot?.type || "Site", "Site", 40);
    const safeId = sanitizeHeaderFilename(analysis.id.substring(0, 8), "report", 16);

    return new Response(Buffer.from(pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="UrjaSetu-Report-${safeType}-${safeId}.pdf"`,
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
