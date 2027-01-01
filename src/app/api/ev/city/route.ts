import { NextRequest } from "next/server";
import { CityId, CITY_LIST, getCityConfig, isValidCityId } from "@/config/cities";
import { INFRASTRUCTURE_TYPES } from "@/config/infra-types";
import { INFRASTRUCTURE_WEIGHT_PROFILES } from "@/server/analysis-engine/weight-profiles";
import {
  loadSnapshot,
  loadCityBoundaryGeoJson,
  getSnapshotOverpass,
} from "@/server/providers/snapshot-loader";
import { extractEvContextFromFeatures } from "@/server/ev/host-extractor";
import { successResponse, errorResponse, handleRouteError } from "@/server/utils/response";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const cityParam = req.nextUrl.searchParams.get("city");
    if (cityParam && !isValidCityId(cityParam)) {
      return errorResponse(
        `Unsupported city "${cityParam}". Supported cities: pune, pcmc, nashik.`,
        "INVALID_CITY",
        400
      );
    }

    const cityId: CityId = (cityParam?.toLowerCase() as CityId) || "pune";
    const cityConfig = getCityConfig(cityId);
    const snapshot = loadSnapshot(cityId);
    const boundaryGeoJson = loadCityBoundaryGeoJson(cityId);
    const evConfig = INFRASTRUCTURE_TYPES["EV Charging Station"];
    const evProfiles = INFRASTRUCTURE_WEIGHT_PROFILES["EV Charging Station"];

    const snapshotOverpass = getSnapshotOverpass(
      cityConfig.mapCenter.lat,
      cityConfig.mapCenter.lng,
      evConfig.searchRadiusR2M
    );

    const contextLayers = snapshotOverpass?.normalizedFeatures
      ? extractEvContextFromFeatures(
          snapshotOverpass.normalizedFeatures,
          cityConfig.mapCenter,
          snapshot.metadata.sources[0]?.provider || "OpenStreetMap Snapshot"
        )
      : { roads: [], hosts: [], powerFeatures: [] };

    return successResponse({
      city: cityConfig,
      supportedCities: CITY_LIST.map((c) => ({
        id: c.id,
        name: c.name,
        shortName: c.shortName,
        capabilities: c.capabilities,
      })),
      boundaryGeoJson,
      snapshotExtractedAt: snapshot.metadata.extractedAt,
      snapshotSources: snapshot.metadata.sources,
      snapshotLimitations: snapshot.metadata.limitations,
      searchRadiiM: {
        r1: evConfig.searchRadiusR1M,
        r2: evConfig.searchRadiusR2M,
      },
      weightProfiles: evProfiles,
      existingChargers: snapshot.existingEvStations.map((st) => ({
        ...st,
        source: "OpenStreetMap (ODbL 1.0)",
        extractedAt: snapshot.metadata.extractedAt,
      })),
      candidates: snapshot.candidateSites.map((c) => ({
        id: c.id,
        name: c.name,
        description: c.description,
        lat: c.lat,
        lng: c.lng,
        recommendedBays: c.recommendedBays,
        recommendedPowerKw: c.recommendedPowerKw,
        source: `${cityConfig.shortName} Snapshot (${snapshot.metadata.extractedAt.slice(0, 10)})`,
      })),
      contextLayers,
      disclaimers: {
        grid: "Proximity to mapped power features is not grid capacity — verify transformer headroom and feeder load with MSEDCL.",
        gap: "Nearest charger distance is based on OSM-recorded chargers only; real coverage may be higher.",
        equity:
          "Equity profile weights OSM charger spatial separation (0.40) only; it does not include Census income, demographic, or EV-registration data.",
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
