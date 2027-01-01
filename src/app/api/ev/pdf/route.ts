import { NextRequest } from "next/server";
import { z } from "zod";
import { generateReportPdf } from "@/server/pdf/generate-report-pdf";
import { errorResponse, handleRouteError, sanitizeHeaderFilename } from "@/server/utils/response";

export const dynamic = "force-dynamic";

const exportEvPdfSchema = z.object({
  label: z.string().max(120).optional(),
  mapImage: z.string().max(2_000_000).optional(),
  report: z.object({
    engineVersion: z.string(),
    timestamp: z.string(),
    placementSnapshot: z.object({
      id: z.string(),
      type: z.string(),
      lat: z.number(),
      lng: z.number(),
      lengthM: z.number(),
      widthM: z.number(),
      bearingDeg: z.number(),
      areaM2: z.number(),
      params: z.record(z.any()),
      label: z.string().optional(),
    }),
    validation: z.any(),
    constraints: z.array(z.any()),
    criteria: z.array(z.any()),
    overall: z.object({
      score: z.number(),
      band: z.string(),
      tone: z.string(),
      confidence: z.number(),
      verdictSummary: z.string(),
      canCalculateOverall: z.boolean(),
      evidenceCompleteness: z.number(),
    }),
    supporting: z.array(z.string()),
    risks: z.array(z.string()),
    warnings: z.array(z.string()),
    recommendations: z.array(z.string()),
    assumptions: z.array(z.string()),
    dataGaps: z.array(z.string()),
    dataSources: z.array(z.any()),
    evidence: z.array(z.any()),
    limitations: z.array(z.string()),
    narrativeText: z.string(),
    analyzedFeatures: z.array(z.any()),
    searchRings: z.any(),
    sensitivity: z.any().optional(),
  }),
});

export async function POST(req: NextRequest) {
  try {
    const rawText = await req.text();
    if (Buffer.byteLength(rawText, "utf8") > 2_500_000) {
      return errorResponse("Export payload exceeds maximum size", "PAYLOAD_TOO_LARGE", 413);
    }

    const { report, label, mapImage } = exportEvPdfSchema.parse(JSON.parse(rawText || "{}"));
    const pdfBytes = await generateReportPdf(report as any, mapImage);
    const safeLabel = sanitizeHeaderFilename(label || report.placementSnapshot.label || "EV-Site", "EV-Site", 48);

    return new Response(Buffer.from(pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="UrjaSetu-EV-${safeLabel}.pdf"`,
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
