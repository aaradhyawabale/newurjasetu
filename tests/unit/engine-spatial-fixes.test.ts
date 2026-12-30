import { describe, it, expect, vi, beforeEach } from "vitest";
import * as turf from "@turf/turf";
import { validateSpatialFeature } from "@/server/gis/spatial-validation";
import {
  computeFootprintDistanceToGeometryMeters,
  computeGeometryDistanceMeters,
  createFootprintPolygon,
  calculateAccessRoadAlignment,
} from "@/server/gis/geometry";
import { validateCriterionWeights } from "@/server/analysis-engine/weight-profiles";
import { calculateShadedAreaM2 } from "@/server/solar/shadow-engine";
import { runAnalysisEngine } from "@/server/analysis-engine/engine";
import { OverpassProvider } from "@/server/providers/overpass";
import { OpenMeteoProvider } from "@/server/providers/open-meteo";
import { NasaPowerProvider } from "@/server/providers/nasa-power";

describe("Batch 3: Engine, Spatial & Geometry Defects", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("spatial-validation checks ALL Polygon vertices (not just the first vertex)", () => {
    const outOfBoundsPolygon: GeoJSON.Feature<GeoJSON.Polygon> = {
      type: "Feature",
      properties: {},
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [73.8567, 18.5204], // inside Pune
            [74.5, 19.2],       // far outside Pune plausibility box
            [74.5, 18.5204],
            [73.8567, 18.5204],
          ],
        ],
      },
    };
    const res = validateSpatialFeature(outOfBoundsPolygon);
    expect(res.containedInPlausibilityBox).toBe(false);
    expect(res.valid).toBe(false);
  });

  it("spatial-validation handles MultiPolygon geometries properly inside Pune", () => {
    const multiPoly: GeoJSON.Feature<GeoJSON.MultiPolygon> = {
      type: "Feature",
      properties: {},
      geometry: {
        type: "MultiPolygon",
        coordinates: [
          [
            [
              [73.850, 18.515],
              [73.855, 18.515],
              [73.855, 18.520],
              [73.850, 18.520],
              [73.850, 18.515],
            ],
          ],
          [
            [
              [73.860, 18.521],
              [73.865, 18.521],
              [73.865, 18.525],
              [73.860, 18.525],
              [73.860, 18.521],
            ],
          ],
        ],
      },
    };
    const res = validateSpatialFeature(multiPoly);
    expect(res.containedInPlausibilityBox).toBe(true);
    expect(res.valid).toBe(true);
    expect(res.geometryType).toBe("MultiPolygon");
  });

  it("computeFootprintDistanceToGeometryMeters handles MultiLineString & Polygon vertices near footprint edge", () => {
    // 200m x 200m footprint centered at (18.5204, 73.8567)
    const footprint = createFootprintPolygon(18.5204, 73.8567, 200, 200, 0);
    // MultiLineString passing ~120m north of center (~20m north of north edge), while footprint corners are ~100m away along E-W
    const mls: GeoJSON.MultiLineString = {
      type: "MultiLineString",
      coordinates: [
        [
          [73.8567, 18.5225], // far north start
          [73.8567, 18.52145], // vertex ~17m from midpoint of north edge
        ],
      ],
    };
    const dist = computeFootprintDistanceToGeometryMeters(footprint, mls);
    const exactVertexDist = computeGeometryDistanceMeters([73.8567, 18.52145], footprint.geometry);
    expect(dist).toBeCloseTo(exactVertexDist, 2);
    expect(dist).toBeLessThan(30);
  });

  it("calculateAccessRoadAlignment supports Polygon road plazas without returning null", () => {
    const footprint = createFootprintPolygon(18.5204, 73.8567, 40, 30, 0);
    const roadPlaza: GeoJSON.Polygon = {
      type: "Polygon",
      coordinates: [
        [
          [73.8573, 18.5202],
          [73.8576, 18.5202],
          [73.8576, 18.5206],
          [73.8573, 18.5206],
          [73.8573, 18.5202],
        ],
      ],
    };
    const res = calculateAccessRoadAlignment(footprint, roadPlaza);
    expect(res).not.toBeNull();
    expect(res!.lengthM).toBeGreaterThan(0);
    expect(res!.lengthM).toBeLessThan(100);
  });

  it("validateCriterionWeights normalizes 3 equal weights to exact sum 1.0", () => {
    const res = validateCriterionWeights(
      "Hospital",
      { a: 1, b: 1, c: 1 },
      ["a", "b", "c"]
    );
    expect(res.valid).toBe(true);
    const sum = Object.values(res.normalizedWeights).reduce((acc, v) => acc + v, 0);
    expect(sum).toBeCloseTo(1.0, 9);
  });

  it("calculateShadedAreaM2 avoids silent catch and flags union fallback / topology errors", () => {
    const solar = createFootprintPolygon(18.5204, 73.8567, 40, 40, 0);
    const validShadow = createFootprintPolygon(18.5204, 73.8567, 20, 20, 0);
    const degenerateBowtie: GeoJSON.Feature<GeoJSON.Polygon> = turf.polygon([
      [
        [73.8565, 18.5202],
        [73.8569, 18.5206],
        [73.8565, 18.5206],
        [73.8569, 18.5202],
        [73.8565, 18.5202],
      ],
    ]);
    const res = calculateShadedAreaM2(solar, [validShadow, degenerateBowtie]);
    expect((res as any).geometryWarnings?.length || 0).toBeGreaterThan(0);
  });

  it("engine.ts: Building utility_power_proximity measures power distance (<500m), not EV gap, and does not silently pass unknown criteria", async () => {
    vi.spyOn(OverpassProvider.prototype, "getFeaturesAround").mockResolvedValue({
      source: "Mock Overpass",
      retrievedAt: new Date().toISOString(),
      datasetTimestamp: new Date().toISOString(),
      license: "ODbL 1.0",
      isStale: false,
      cacheStatus: "miss",
      elements: [
        {
          type: "way",
          id: 101,
          tags: { highway: "secondary", name: "JM Road" },
          geometry: [
            { lat: 18.5206, lon: 73.8564 },
            { lat: 18.5206, lon: 73.8570 },
          ],
        },
        {
          type: "node",
          id: 102,
          lat: 18.5205,
          lon: 73.8575, // ~85m from site
          tags: { power: "substation", name: "MSEDCL 11kV Sub" },
        },
        {
          type: "node",
          id: 103,
          lat: 18.5220,
          lon: 73.8580,
          tags: { building: "commercial" },
        },
        {
          type: "node",
          id: 104,
          lat: 18.5222,
          lon: 73.8582,
          tags: { building: "residential" },
        },
      ],
    });
    vi.spyOn(OpenMeteoProvider.prototype, "getElevationAndSlope").mockResolvedValue({
      source: "Mock DEM",
      retrievedAt: new Date().toISOString(),
      datasetTimestamp: new Date().toISOString(),
      license: "CC-BY-4.0",
      isStale: false,
      cacheStatus: "miss",
      centerElevationM: 560,
      slopePercent: 2.0,
      aspectDeg: 180,
      samplePointsCount: 9,
    });
    vi.spyOn(NasaPowerProvider.prototype, "getSolarResource").mockResolvedValue({
      source: "Mock NASA",
      retrievedAt: new Date().toISOString(),
      datasetTimestamp: new Date().toISOString(),
      license: "Public Domain",
      isStale: false,
      cacheStatus: "miss",
      annualAverageGhiKwhM2Day: 5.3,
      annualAverageTempC: 26,
      monthlyGhi: {},
      monthlyTemp: {},
    });

    const report = await runAnalysisEngine({
      placementId: "test-bld-1",
      type: "Building",
      lat: 18.5204,
      lng: 73.8567,
      lengthM: 60,
      widthM: 40,
      bearingDeg: 0,
    });

    const utilPower = report.criteria.find((c) => c.id === "utility_power_proximity");
    expect(utilPower).toBeDefined();
    // Must measure ~85m to substation, NOT 2500m EV gap!
    expect(utilPower!.rawMetric).toBeLessThan(150);
    expect(utilPower!.value).not.toContain("EV");
    expect(report.recommendations?.join(" ")).toContain("does NOT establish transformer headroom");
  });

  it("engine.ts: EV power_grid_proximity enforces 500m optimal benchmark (not 800m) and flags OSM EV omission bias", async () => {
    vi.spyOn(OverpassProvider.prototype, "getFeaturesAround").mockResolvedValue({
      source: "Mock Overpass",
      retrievedAt: new Date().toISOString(),
      datasetTimestamp: new Date().toISOString(),
      license: "ODbL 1.0",
      isStale: false,
      cacheStatus: "miss",
      elements: [
        {
          type: "way",
          id: 111,
          tags: { highway: "primary", name: "JM Road" },
          geometry: [
            { lat: 18.5205, lon: 73.8564 },
            { lat: 18.5205, lon: 73.8570 },
          ],
        },
        {
          type: "node",
          id: 112,
          lat: 18.5204,
          lon: 73.8629, // ~655m east of 73.8567 -> between 500m and 800m
          tags: { power: "substation", name: "Substation 655m" },
        },
      ],
    });
    vi.spyOn(OpenMeteoProvider.prototype, "getElevationAndSlope").mockResolvedValue({
      source: "Mock DEM",
      retrievedAt: new Date().toISOString(),
      datasetTimestamp: new Date().toISOString(),
      license: "CC-BY-4.0",
      isStale: false,
      cacheStatus: "miss",
      centerElevationM: 560,
      slopePercent: 1.5,
      aspectDeg: 180,
      samplePointsCount: 9,
    });

    const evReport = await runAnalysisEngine({
      placementId: "test-ev-500",
      type: "EV Charging Station",
      lat: 18.5204,
      lng: 73.8567,
      lengthM: 30,
      widthM: 20,
      bearingDeg: 0,
    });

    const powerCrit = evReport.criteria.find((c) => c.id === "power_grid_proximity");
    expect(powerCrit).toBeDefined();
    expect(powerCrit!.rawMetric).toBeGreaterThan(500);
    expect(powerCrit!.rawMetric).toBeLessThan(800);
    expect(powerCrit!.status).toBe("acceptable");
    expect(powerCrit!.score).toBe(72);
    expect(evReport.warnings?.join(" ")).toContain("omission bias");
  });

  it("engine.ts: Drainage impervious_surface_proxy uses 1km circle area (no 4x inflation) and Transit Station avoids commercial double-counting", async () => {
    const commercialNodes = Array.from({ length: 10 }, (_, idx) => ({
      type: "node" as const,
      id: 200 + idx,
      lat: 18.521 + idx * 0.0001,
      lon: 73.8567,
      tags: { building: "commercial" },
    }));
    const residentialNodes = Array.from({ length: 10 }, (_, idx) => ({
      type: "node" as const,
      id: 300 + idx,
      lat: 18.519 - idx * 0.0001,
      lon: 73.8567,
      tags: { building: "residential" },
    }));

    vi.spyOn(OverpassProvider.prototype, "getFeaturesAround").mockResolvedValue({
      source: "Mock Overpass",
      retrievedAt: new Date().toISOString(),
      datasetTimestamp: new Date().toISOString(),
      license: "ODbL 1.0",
      isStale: false,
      cacheStatus: "miss",
      elements: [
        {
          type: "way",
          id: 101,
          tags: { highway: "primary", name: "FC Road" },
          geometry: [
            { lat: 18.5206, lon: 73.8564 },
            { lat: 18.5206, lon: 73.8570 },
          ],
        },
        ...commercialNodes,
        ...residentialNodes,
      ],
    });
    vi.spyOn(OpenMeteoProvider.prototype, "getElevationAndSlope").mockResolvedValue({
      source: "Mock DEM",
      retrievedAt: new Date().toISOString(),
      datasetTimestamp: new Date().toISOString(),
      license: "CC-BY-4.0",
      isStale: false,
      cacheStatus: "miss",
      centerElevationM: 560,
      slopePercent: 1.8,
      aspectDeg: 180,
      samplePointsCount: 9,
    });
    vi.spyOn(OpenMeteoProvider.prototype, "getClimateIndicators").mockResolvedValue({
      source: "Mock Climate",
      retrievedAt: new Date().toISOString(),
      datasetTimestamp: new Date().toISOString(),
      license: "CC-BY-4.0",
      isStale: false,
      cacheStatus: "miss",
      maxDailyRainfallMm: 95,
      annualTotalRainfallMm: 780,
    } as any);

    const transitReport = await runAnalysisEngine({
      placementId: "test-transit-1",
      type: "Transit Station",
      lat: 18.5204,
      lng: 73.8567,
      lengthM: 120,
      widthM: 40,
      bearingDeg: 0,
    });
    const densityCrit = transitReport.criteria.find((c) => c.id === "density_catchment");
    // 10 commercial + 10 residential = 20 distinct buildings (previously 30!)
    expect(densityCrit!.rawMetric).toBe(20);

    // For impervious surface with 1000 buildings within 1km: 1000*140 / (pi * 1_000_000) ~= 4.46% -> 4%
    const thousandBldgs = Array.from({ length: 1000 }, (_, idx) => ({
      type: "node" as const,
      id: 1000 + idx,
      lat: 18.5204 + ((idx % 20) - 10) * 0.0002,
      lon: 73.8567 + (Math.floor(idx / 20) - 25) * 0.00015,
      tags: { building: "residential" },
    }));
    vi.spyOn(OverpassProvider.prototype, "getFeaturesAround").mockResolvedValue({
      source: "Mock Overpass",
      retrievedAt: new Date().toISOString(),
      datasetTimestamp: new Date().toISOString(),
      license: "ODbL 1.0",
      isStale: false,
      cacheStatus: "miss",
      elements: thousandBldgs,
    });
    const drainageReport = await runAnalysisEngine({
      placementId: "test-drain-1",
      type: "Drainage",
      lat: 18.5204,
      lng: 73.8567,
      lengthM: 100,
      widthM: 20,
      bearingDeg: 0,
    });
    const impCrit = drainageReport.criteria.find((c) => c.id === "impervious_surface_proxy");
    // With correct 1km radius (or 500m filtered count), 1000 buildings * 140m2 over pi*1e6 m2 is ~4-5%, NOT 18%!
    expect(impCrit!.rawMetric).toBeLessThanOrEqual(6);
  });
});
