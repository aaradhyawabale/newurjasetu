import { NextRequest } from "next/server";
import { z } from "zod";
import { runAnalysisEngine, AnalysisEngineError } from "@/server/analysis-engine/engine";
import { getCityConfig, CityId } from "@/config/cities";
import { calculateDistanceMeters } from "@/server/gis/geometry";
import { getStudyArea, loadSnapshot } from "@/server/providers/snapshot-loader";
import { extractEvContextFromFeatures } from "@/server/ev/host-extractor";
import { successResponse, errorResponse, handleRouteError } from "@/server/utils/response";

export const dynamic = "force-dynamic";

const analyzeEvSchema = z.object({
  city: z.enum(["pune", "pcmc", "nashik"]).default("pune"),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  lengthM: z.number().positive().max(250).default(25),
  widthM: z.number().positive().max(250).default(15),
  bearingDeg: z.number().min(-360).max(360).default(0),
  bayCount: z.number().int().min(1).max(64).default(6),
  chargerPowerKw: z.enum(["22", "60", "120", "240"]).default("60"),
  gridDedicatedTransformer: z.boolean().default(true),
  label: z.string().max(140).optional(),
  preferSnapshot: z.boolean().optional().default(false),
});

export async function POST(req: NextRequest) {
  try {
    const rawText = await req.text();
    if (Buffer.byteLength(rawText, "utf8") > 32 * 1024) {
      return errorResponse("Request payload exceeds 32 KB limit", "PAYLOAD_TOO_LARGE", 413);
    }

    const parsed = analyzeEvSchema.parse(JSON.parse(rawText || "{}"));
    const {
      city,
      lat,
      lng,
      lengthM,
      widthM,
      bearingDeg,
      bayCount,
      chargerPowerKw,
      gridDedicatedTransformer,
      label,
      preferSnapshot,
    } = parsed;

    const detectedCity = getStudyArea(lat, lng);
    const requestedCfg = getCityConfig(city);
    if (!detectedCity) {
      return errorResponse(
        `Selected coordinates (${lat.toFixed(4)}, ${lng.toFixed(4)}) are outside the supported ${requestedCfg.name} and regional study boundaries.`,
        "OUTSIDE_STUDY_AREA",
        400
      );
    }

    if (detectedCity !== city) {
      const actualCfg = getCityConfig(detectedCity);
      return errorResponse(
        `Coordinates lie in ${actualCfg.name}, outside the selected ${requestedCfg.name} boundary. Switch the city selector to ${actualCfg.shortName} or pick a location inside ${requestedCfg.shortName}.`,
        "OUTSIDE_STUDY_AREA",
        400
      );
    }

    const siteId = `ev_${city}_${Math.round(lat * 10000)}_${Math.round(lng * 10000)}`;
    const report = await runAnalysisEngine({
      analysisId: crypto.randomUUID(),
      placementId: siteId,
      type: "EV Charging Station",
      lat,
      lng,
      lengthM,
      widthM,
      bearingDeg,
      customParams: {
        bayCount,
        chargerPowerKw,
        gridDedicatedTransformer,
      },
      label: label?.trim() || `EV Candidate (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
      preferOfflineSnapshot: preferSnapshot,
    });

    const snapshot = loadSnapshot(city as CityId);

    // Compute nearest known OSM-recorded charger gap
    let nearestKnownCharger: {
      name: string;
      operator?: string;
      distanceM: number;
      source: string;
      extractedAt: string;
    } | null = null;

    for (const st of snapshot.existingEvStations) {
      const d = Math.round(calculateDistanceMeters(lat, lng, st.lat, st.lng));
      if (!nearestKnownCharger || d < nearestKnownCharger.distanceM) {
        nearestKnownCharger = {
          name: st.name,
          operator: st.operator,
          distanceM: d,
          source: "OpenStreetMap (ODbL 1.0)",
          extractedAt: snapshot.metadata.extractedAt,
        };
      }
    }

    const extractedContext = extractEvContextFromFeatures(
      report.analyzedFeatures || [],
      { lat, lng }
    );

    const conflicts = report.constraints || [];
    const cappedAt =
      report.validation.status === "fail"
        ? 24
        : report.validation.status === "warn"
        ? 65
        : null;

    return successResponse({
      city: requestedCfg,
      report,
      capAttribution: {
        cappedAt,
        validationStatus: report.validation.status,
        triggers: conflicts.map((c) => ({
          id: c.id,
          severity: c.severity,
          category: c.category,
          label: c.label,
          description: c.description,
        })),
      },
      nearestChargerGap: {
        distanceM:
          report.criteria.find((c) => c.id === "ev_gap_separation")?.rawMetric ??
          nearestKnownCharger?.distanceM ??
          null,
        nearestStation: nearestKnownCharger,
        note: "based on OSM-recorded chargers only; real coverage may be higher",
      },
      suggestedHosts: extractedContext.hosts.slice(0, 8),
      contextLayers: extractedContext,
      snapshotExtractedAt: snapshot.metadata.extractedAt,
      disclaimers: {
        grid: "Proximity to mapped power features is not grid capacity — verify with MSEDCL transformer headroom and feeder load.",
        gap: "Distance to nearest known charger is based on OSM-recorded chargers only; real coverage may be higher.",
        equity:
          "Equity profile weights OSM charger spatial separation (0.40) only; it has no Census income, demographic, or EV-registration data.",
      },
    });
  } catch (err) {
    if (err instanceof AnalysisEngineError) {
      return errorResponse(err.message, err.code, err.statusCode);
    }
    return handleRouteError(err);
  }
}
