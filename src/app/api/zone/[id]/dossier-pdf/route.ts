import { NextRequest, NextResponse } from "next/server";
import { getPriorityCellByIdSync, getModelCardSync, getCellEnsembleStats } from "@/server/priority/loader";
import { generateZoneDossierPdf } from "@/server/pdf/generate-zone-dossier-pdf";
import { sanitizeHeaderFilename } from "@/server/utils/response";

function parseBoundedNumber(
  raw: unknown,
  fallback: number | undefined,
  min: number,
  max: number
): { valid: boolean; value: number | undefined } {
  if (raw === null || raw === undefined || raw === "") {
    return { valid: true, value: fallback };
  }
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num) || num < min || num > max) {
    return { valid: false, value: undefined };
  }
  return { valid: true, value: num };
}

export async function GET(
  request: NextRequest,
  { params }: { params: { id: string } | Promise<{ id: string }> }
) {
  try {
    const { id } = await Promise.resolve(params);
    const searchParams = request.nextUrl.searchParams;
    const ndviParsed = parseBoundedNumber(searchParams.get("target_ndvi"), 0.65, 0.0, 1.0);
    const budgetParsed = parseBoundedNumber(searchParams.get("budget_ha"), 10.0, 0.01, 10000);
    const rankParsed = parseBoundedNumber(searchParams.get("rank"), undefined, 1, 100000);
    const freqParsed = parseBoundedNumber(searchParams.get("selection_frequency"), undefined, 0, 1);

    if (!ndviParsed.valid || !budgetParsed.valid || !rankParsed.valid || !freqParsed.valid) {
      return NextResponse.json(
        { error: "Invalid numeric query parameter (NaN or out of bounds)" },
        { status: 400 }
      );
    }

    const targetNdvi = ndviParsed.value ?? 0.65;
    const budgetHa = budgetParsed.value ?? 10.0;

    const zone = getPriorityCellByIdSync(id);
    if (!zone) {
      return NextResponse.json(
        { error: `Priority zone not found with ID: ${id}` },
        { status: 404 }
      );
    }

    const ensembleStats = getCellEnsembleStats(id) || undefined;
    const modelCard = getModelCardSync() || undefined;

    const enrichedZone = {
      ...zone,
      rank: rankParsed.value !== undefined ? Math.trunc(rankParsed.value) : undefined,
      selection_frequency: freqParsed.value,
    };

    const pdfBytes = await generateZoneDossierPdf({
      zone: enrichedZone,
      targetNdvi,
      budgetHa,
      modelCard,
      ensembleStats,
    });

    const safeZoneId = sanitizeHeaderFilename(zone.id, "zone", 64);

    return new Response(Buffer.from(pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="UrjaSetu-Zone-Dossier-${safeZoneId}.pdf"`,
      },
    });
  } catch (error) {
    console.error("Error generating zone dossier PDF:", error);
    return NextResponse.json(
      { error: "Failed to generate zone dossier PDF" },
      { status: 500 }
    );
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: { id: string } | Promise<{ id: string }> }
) {
  try {
    const { id } = await Promise.resolve(params);
    let body: any = {};
    try {
      body = await request.json();
    } catch {
      body = {};
    }

    const ndviParsed = parseBoundedNumber(body.target_ndvi, 0.65, 0.0, 1.0);
    const budgetParsed = parseBoundedNumber(body.budget_ha, 10.0, 0.01, 10000);
    const rankParsed = parseBoundedNumber(body.rank, undefined, 1, 100000);
    const freqParsed = parseBoundedNumber(body.selection_frequency, undefined, 0, 1);

    if (!ndviParsed.valid || !budgetParsed.valid || !rankParsed.valid || !freqParsed.valid) {
      return NextResponse.json(
        { error: "Invalid numeric body parameter (NaN or out of bounds)" },
        { status: 400 }
      );
    }

    const targetNdvi = ndviParsed.value ?? 0.65;
    const budgetHa = budgetParsed.value ?? 10.0;
    const rank = rankParsed.value !== undefined ? Math.trunc(rankParsed.value) : undefined;
    const selection_frequency = freqParsed.value;

    const zone = getPriorityCellByIdSync(id);
    if (!zone) {
      return NextResponse.json(
        { error: `Priority zone not found with ID: ${id}` },
        { status: 404 }
      );
    }

    const ensembleStats = getCellEnsembleStats(id) || undefined;
    const modelCard = getModelCardSync() || undefined;

    const enrichedZone = {
      ...zone,
      rank,
      selection_frequency,
    };

    const pdfBytes = await generateZoneDossierPdf({
      zone: enrichedZone,
      targetNdvi,
      budgetHa,
      modelCard,
      ensembleStats,
    });

    const safeZoneId = sanitizeHeaderFilename(zone.id, "zone", 64);

    return new Response(Buffer.from(pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="UrjaSetu-Zone-Dossier-${safeZoneId}.pdf"`,
      },
    });
  } catch (error) {
    console.error("Error generating zone dossier PDF:", error);
    return NextResponse.json(
      { error: "Failed to generate zone dossier PDF" },
      { status: 500 }
    );
  }
}
