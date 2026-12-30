import { describe, it, expect, vi, beforeEach } from "vitest";
import { execFileSync } from "node:child_process";
import * as turf from "@turf/turf";
import { getPythonExecutable } from "../python-helper";
import {
  calculateDistanceMeters,
  computeAreaM2,
  createFootprintPolygon,
  doesFootprintIntersect,
} from "@/server/gis/geometry";
import { wgs84ToUtm43N, queryHeatPoint, getHeatDiagnostics } from "@/server/heat-engine/loader";
import { INFRASTRUCTURE_TYPES } from "@/config/infra-types";
import {
  INFRASTRUCTURE_WEIGHT_PROFILES,
  validateCriterionWeights,
} from "@/server/analysis-engine/weight-profiles";
import { calculateSensitivityAnalysis } from "@/server/analysis-engine/sensitivity";
import { runAnalysisEngine, CriterionResult } from "@/server/analysis-engine/engine";
import { scoreManningHydraulicCapacity } from "@/server/analysis-engine/scoring";
import { optimizeInterventionBudget } from "@/server/priority/optimizer";
import { getPriorityCellsSync } from "@/server/priority/loader";
import { calculateSolarPosition } from "@/server/solar/solar-position";
import { projectGroundShadow, calculateShadedAreaM2 } from "@/server/solar/shadow-engine";
import {
  calculateTemperatureDerate,
  estimateSolarGeneration,
} from "@/server/solar/solar-reality";
import { OverpassProvider } from "@/server/providers/overpass";
import { OpenMeteoProvider } from "@/server/providers/open-meteo";
import { SolarResult } from "@/server/providers/types";

interface PyReferenceOutput {
  utmX: number;
  utmY: number;
  geodDistM: number;
  polyAreaM2: number;
  solar: Array<{ azimuth: number; elevation: number }>;
  knapsackSyntheticOptimal: number;
  knapsackRealOptimal: number;
}

let cachedPyRef: PyReferenceOutput | null = null;

function getPythonReferenceData(
  polyCoords: number[][],
  syntheticItems: Array<{ weight: number; value: number }>,
  syntheticCap: number,
  realItems: Array<{ weight: number; value: number }>,
  realCap: number
): PyReferenceOutput {
  if (cachedPyRef) return cachedPyRef;

  const payload = JSON.stringify({
    polyCoords,
    syntheticItems,
    syntheticCap,
    realItems,
    realCap,
  });

  const pyScript = `
import json, sys
import numpy as np
import pyproj
import pandas as pd
import pvlib
from scipy.optimize import milp, LinearConstraint, Bounds

req = json.loads(sys.stdin.read())
transformer = pyproj.Transformer.from_crs("EPSG:4326", "EPSG:32643", always_xy=True)
utm_x, utm_y = transformer.transform(73.8567, 18.5204)

geod = pyproj.Geod(ellps="WGS84")
_, _, geod_dist_m = geod.inv(73.8567, 18.5204, 73.8667, 18.5304)

lons = [c[0] for c in req["polyCoords"]]
lats = [c[1] for c in req["polyCoords"]]
poly_area_m2, _ = geod.polygon_area_perimeter(lons, lats)
poly_area_m2 = abs(poly_area_m2)

times = pd.DatetimeIndex(["2026-04-15T06:30:00Z", "2026-12-21T04:00:00Z"])
sp = pvlib.solarposition.get_solarposition(times, 18.5204, 73.8567, method="nrel_numpy")
solar = [
    {"azimuth": float(sp["azimuth"].iloc[i]), "elevation": float(sp["apparent_elevation"].iloc[i])}
    for i in range(len(times))
]

def solve_knapsack_ilp(items, cap):
    n = len(items)
    c = -np.array([it["value"] for it in items], dtype=float)
    w = np.array([[it["weight"] for it in items]], dtype=float)
    res = milp(
        c=c,
        integrality=np.ones(n),
        bounds=Bounds(0, 1),
        constraints=LinearConstraint(w, -np.inf, cap),
    )
    if not res.success:
        raise RuntimeError(f"MILP failed: {res.message}")
    return float(-res.fun)

print(json.dumps({
    "utmX": float(utm_x),
    "utmY": float(utm_y),
    "geodDistM": float(geod_dist_m),
    "polyAreaM2": float(poly_area_m2),
    "solar": solar,
    "knapsackSyntheticOptimal": solve_knapsack_ilp(req["syntheticItems"], req["syntheticCap"]),
    "knapsackRealOptimal": solve_knapsack_ilp(req["realItems"], req["realCap"]),
}))
`;

  const out = execFileSync(getPythonExecutable(), ["-c", pyScript], {
    input: payload,
    encoding: "utf-8",
    timeout: 60000,
    env: {
      ...process.env,
      OPENBLAS_NUM_THREADS: "1",
      OMP_NUM_THREADS: "1",
    },
  });
  cachedPyRef = JSON.parse(out.trim()) as PyReferenceOutput;
  return cachedPyRef;
}

describe("Numerical Verification Against Independent Mathematical & Python References", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  const footprint = createFootprintPolygon(18.5204, 73.8567, 200, 150, 0);
  const syntheticKnapsack = [
    { weight: 5.1, value: 5.05 }, // greedy prefers 0.99/ha -> misses 10.0 total if picked? No: 0.99*5.1 = 5.05, remaining 4.9 cannot fit 5.0s!
    { weight: 5.0, value: 4.8 },  // pair value = 9.6 vs greedy 5.05 + 4.2 = 9.25!
    { weight: 5.0, value: 4.8 },
    { weight: 4.9, value: 4.2 },
    { weight: 3.0, value: 2.1 },
    { weight: 2.0, value: 1.5 },
  ];

  const allCells = getPriorityCellsSync().filter(
    (c) => c.greenable_ha !== null && c.greenable_ha >= 0.1 && c.cooling_mean !== null
  );
  const top30Real = [...allCells]
    .sort((a, b) => (b.cooling_mean ?? 0) - (a.cooling_mean ?? 0))
    .slice(0, 30);

  function runRef() {
    // optimizer.ts objective='cooling' maximizes sum(cooling_mean) s.t. sum(greenable_ha) <= budget_ha
    return getPythonReferenceData(
      footprint.geometry.coordinates[0] as number[][],
      syntheticKnapsack,
      10.0,
      top30Real.map((c) => ({
        weight: c.greenable_ha as number,
        value: c.cooling_mean as number,
      })),
      10.0
    );
  }

  it("GIS: verifies distance, area, buffering, intersections & WGS84->UTM 43N against pyproj", () => {
    const ref = runRef();

    // WGS84 -> UTM 43N within 5 cm
    const utm = wgs84ToUtm43N(73.8567, 18.5204);
    expect(Math.abs(utm.utmX - ref.utmX)).toBeLessThan(0.05);
    expect(Math.abs(utm.utmY - ref.utmY)).toBeLessThan(0.05);

    // Geodesic distance vs WGS84 ellipsoid pyproj.Geod (<0.3% spherical-vs-ellipsoid difference)
    const dist = calculateDistanceMeters(18.5204, 73.8567, 18.5304, 73.8667);
    expect(Math.abs(dist - ref.geodDistM) / ref.geodDistM).toBeLessThan(0.004);

    // Polygon area vs pyproj WGS84 geodesic area (<0.5% and vs 200*150=30000 m2)
    const area = computeAreaM2(footprint);
    expect(Math.abs(area - 30000) / 30000).toBeLessThan(0.01);
    expect(Math.abs(area - ref.polyAreaM2) / ref.polyAreaM2).toBeLessThan(0.005);

    // 100m buffer area around center ~= pi * 100^2 = 31415.9 m2
    const buf = turf.buffer(turf.point([73.8567, 18.5204]), 100, { units: "meters" });
    expect(buf).toBeDefined();
    const bufArea = turf.area(buf!);
    expect(Math.abs(bufArea - Math.PI * 10000) / (Math.PI * 10000)).toBeLessThan(0.02);

    // Intersection check: shifted 10m vs shifted 500m
    expect(
      doesFootprintIntersect(footprint, { type: "Point", coordinates: [73.8567, 18.5204] })
    ).toBe(true);
    expect(
      doesFootprintIntersect(footprint, { type: "Point", coordinates: [73.88, 18.5204] })
    ).toBe(false);
  });

  it("Raster indexing: checks affine edge pixels and out-of-bounds FILL_NODATA behavior", () => {
    const diag = getHeatDiagnostics();
    const [originX, pixelW, , originY, , pixelH] = diag.metadata.affineTransform;
    const { width, height } = diag.metadata.rasterDimensions;
    expect(width).toBeGreaterThan(100);
    expect(height).toBeGreaterThan(100);

    // Test corner outside grid (west/north of Top-Left [73.730767, 18.620987])
    const outsideNW = queryHeatPoint(73.70, 18.65);
    expect(outsideNW.gridCell.isInsideGrid).toBe(false);
    expect(outsideNW.gridCell.col).toBe(-1);
    expect(outsideNW.gridCell.row).toBe(-1);
    expect(outsideNW.lst.classification).toBe("FILL_NODATA");

    // Verify expected affine formula inside grid at Pune center
    const centerPt = wgs84ToUtm43N(73.8567, 18.5204);
    const expectedCol = Math.floor((centerPt.utmX - originX) / pixelW);
    const expectedRow = Math.floor((centerPt.utmY - originY) / pixelH);
    const insideCenter = queryHeatPoint(73.8567, 18.5204);
    expect(insideCenter.gridCell.isInsideGrid).toBe(true);
    expect(insideCenter.gridCell.col).toBe(expectedCol);
    expect(insideCenter.gridCell.row).toBe(expectedRow);
  });

  it("EV siting: validates 6 criteria, 4 profiles summing to 1.0, missing-criteria renormalization & validation caps", async () => {
    const evConfig = INFRASTRUCTURE_TYPES["EV Charging Station"];
    expect(evConfig.criteria).toHaveLength(6);
    const evIds = evConfig.criteria.map((c) => c.id);
    expect(evIds).toEqual([
      "ev_gap_separation",
      "arterial_access",
      "parking_commercial_host",
      "power_grid_proximity",
      "terrain_slope",
      "osm_coverage",
    ]);

    const profiles = INFRASTRUCTURE_WEIGHT_PROFILES["EV Charging Station"];
    expect(profiles).toHaveLength(4);
    for (const p of profiles) {
      const check = validateCriterionWeights("EV Charging Station", p.weights, evIds);
      expect(check.valid).toBe(true);
      const sum = Object.values(check.normalizedWeights).reduce((s, w) => s + w, 0);
      expect(sum).toBeCloseTo(1.0, 6);
    }

    // Simulate Overpass failure so OSM criteria are missing/uncomputed -> score must renormalize cleanly over remaining DEM criterion
    vi.spyOn(OverpassProvider.prototype, "getFeaturesAround").mockRejectedValue(
      new Error("Simulated Overpass offline")
    );
    vi.spyOn(OpenMeteoProvider.prototype, "getElevationAndSlope").mockResolvedValue({
      source: "Mock DEM",
      retrievedAt: new Date().toISOString(),
      datasetTimestamp: new Date().toISOString(),
      license: "CC-BY-4.0",
      isStale: false,
      cacheStatus: "miss",
      centerElevationM: 560,
      slopePercent: 1.5, // idealMax=5 -> score 98
      aspectDeg: 180,
      samplePointsCount: 9,
    });

    const report = await runAnalysisEngine({
      placementId: "num-ev-1",
      type: "EV Charging Station",
      lat: 18.5204,
      lng: 73.8567,
      lengthM: 30,
      widthM: 20,
      bearingDeg: 0,
    });

    const slopeCrit = report.criteria.find((c) => c.id === "terrain_slope")!;
    const gapCrit = report.criteria.find((c) => c.id === "ev_gap_separation")!;
    expect(slopeCrit.computed).toBe(true);
    expect(gapCrit.computed).toBe(false);
    expect(gapCrit.score).toBeNull();
    // Only terrain_slope (weight 0.05 -> 10% rounded or 5% weight) computed -> 98, capped at 65 by validation 'warn'
    expect(report.validation.status).toBe("warn");
    expect(report.overall.evidenceCompleteness).toBeLessThanOrEqual(50);
    expect(report.overall.score).toBe(65);
  });

  it("Solar Farm: verifies exact missing-criteria weight renormalization without validation cap when NASA POWER fails", async () => {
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
          id: 901,
          tags: { highway: "secondary", name: "Access Rd" },
          geometry: [
            { lat: 18.5220, lon: 73.8560 },
            { lat: 18.5220, lon: 73.8575 },
          ],
        },
        {
          type: "node",
          id: 902,
          lat: 18.5230,
          lon: 73.8567, // ~290m north of center (< 1500m grid benchmark)
          tags: { power: "substation", name: "PV Feeder" },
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
    const { NasaPowerProvider } = await import("@/server/providers/nasa-power");
    vi.spyOn(NasaPowerProvider.prototype, "getSolarResource").mockRejectedValue(
      new Error("NASA POWER offline")
    );

    const solarReport = await runAnalysisEngine({
      placementId: "num-solar-renorm",
      type: "Solar Farm",
      lat: 18.5204,
      lng: 73.8567,
      lengthM: 250,
      widthM: 200,
      bearingDeg: 0,
    });
    expect(solarReport.validation.status).toBe("pass");
    const solarIrr = solarReport.criteria.find((c) => c.id === "solar_irradiance")!;
    expect(solarIrr.computed).toBe(false);
    expect(solarIrr.score).toBeNull();

    // Independent weighted average over computed criteria only:
    const computed = solarReport.criteria.filter((c) => c.computed && c.score !== null);
    const wSum = computed.reduce((s, c) => s + (c.score as number) * c.weight, 0);
    const wTotal = computed.reduce((s, c) => s + c.weight, 0);
    expect(solarReport.overall.score).toBe(Math.round(wSum / wTotal));
    expect(solarReport.overall.evidenceCompleteness).toBe(Math.round(wTotal * 100));
  });

  it("Sensitivity analysis: enforces mandatory caps (<=24 fail, <=65 warn) and rankStability thresholds", () => {
    const fakeCriteria: CriterionResult[] = [
      { id: "ev_gap_separation", label: "", value: "", rawMetric: 1500, score: 96, weight: 0.3, status: "optimal", benchmark: "", evidenceIds: [], description: "", computed: true },
      { id: "arterial_access", label: "", value: "", rawMetric: 40, score: 100, weight: 0.2, status: "optimal", benchmark: "", evidenceIds: [], description: "", computed: true },
      { id: "parking_commercial_host", label: "", value: "", rawMetric: 80, score: 88, weight: 0.2, status: "optimal", benchmark: "", evidenceIds: [], description: "", computed: true },
      { id: "power_grid_proximity", label: "", value: "", rawMetric: 200, score: 95, weight: 0.15, status: "optimal", benchmark: "", evidenceIds: [], description: "", computed: true },
      { id: "terrain_slope", label: "", value: "", rawMetric: 2, score: 98, weight: 0.05, status: "optimal", benchmark: "", evidenceIds: [], description: "", computed: true },
      { id: "osm_coverage", label: "", value: "", rawMetric: 30, score: 98, weight: 0.1, status: "optimal", benchmark: "", evidenceIds: [], description: "", computed: true },
    ];

    const failSens = calculateSensitivityAnalysis({
      type: "EV Charging Station",
      criteria: fakeCriteria,
      validationStatus: "fail",
    });
    expect(failSens.mandatoryConstraintActive).toBe(true);
    failSens.profiles.forEach((p) => expect(p.score).toBeLessThanOrEqual(24));

    const warnSens = calculateSensitivityAnalysis({
      type: "EV Charging Station",
      criteria: fakeCriteria,
      validationStatus: "warn",
    });
    warnSens.profiles.forEach((p) => expect(p.score).toBeLessThanOrEqual(65));

    const passSens = calculateSensitivityAnalysis({
      type: "EV Charging Station",
      criteria: fakeCriteria,
      validationStatus: "pass",
    });
    expect(passSens.rankStability).toBe("stable");
  });

  it("Optimizer: deterministic within budget & benchmarked against exact ILP (scipy.optimize.milp)", () => {
    const ref = runRef();

    // 1. Controlled synthetic instance showing classic greedy knapsack suboptimality
    const customCells = syntheticKnapsack.map((it, idx) => ({
      id: `syn_${idx}`,
      centroid: [73.85, 18.52] as [number, number],
      ward: "TestWard",
      population: 1000,
      lst_mean: 42,
      lst_std: 1,
      n_obs: 10,
      ndvi: 0.1,
      built_frac: 0.7,
      greenable_ha: it.weight,
      burden: 1000,
      cooling_mean: it.value / it.weight,
      cooling_p10: it.value / it.weight - 0.1,
      cooling_p90: it.value / it.weight + 0.1,
      heat_excess_celsius: 2,
      solar_penalty_mean: null,
      solar_penalty_p10: null,
      solar_penalty_p90: null,
    }));

    const r1 = optimizeInterventionBudget({ budget_ha: 10.0, objective: "cooling" }, customCells);
    const r2 = optimizeInterventionBudget({ budget_ha: 10.0, objective: "cooling" }, customCells);
    expect(r1.status).toBe("OK");
    expect(r1.allocated_ha).toBeLessThanOrEqual(10.0);
    expect(r1.selected_cells.map((c) => c.id)).toEqual(r2.selected_cells.map((c) => c.id));

    const greedySyntheticTotal = r1.selected_cells.reduce(
      (sum, c) => sum + (c.cooling_mean ?? 0) * c.greenable_ha,
      0
    );
    expect(ref.knapsackSyntheticOptimal).toBeGreaterThanOrEqual(greedySyntheticTotal - 1e-6);
    const synGapPct =
      ((ref.knapsackSyntheticOptimal - greedySyntheticTotal) / ref.knapsackSyntheticOptimal) * 100;
    expect(synGapPct).toBeGreaterThan(0); // proves ILP beats greedy on tight knapsack boundary

    // 2. Real Pune top-30 cells benchmark at budget_ha = 10.0
    const realGreedy = optimizeInterventionBudget(
      {
        budget_ha: 10.0,
        objective: "cooling",
        candidate_cell_ids: top30Real.map((c) => c.id),
      },
      top30Real
    );
    expect(realGreedy.allocated_ha).toBeLessThanOrEqual(10.0);
    const realGreedyTotal = realGreedy.selected_cells.reduce(
      (sum, c) => sum + (c.cooling_mean ?? 0),
      0
    );
    expect(ref.knapsackRealOptimal).toBeGreaterThanOrEqual(realGreedyTotal - 1e-5);
    const realGapPct =
      ((ref.knapsackRealOptimal - realGreedyTotal) / ref.knapsackRealOptimal) * 100;
    console.info(
      `[Knapsack Benchmark] Pune Top-30 @10ha: ILP=${ref.knapsackRealOptimal.toFixed(4)}°C, Greedy=${realGreedyTotal.toFixed(4)}°C, Gap=${realGapPct.toFixed(3)}%`
    );
    expect(realGapPct).toBeLessThan(10.0);
  });

  it("Solar SPA, shadows, PV yield, temperature derate & LCOE match independent physical math & pvlib", () => {
    const ref = runRef();

    // 1. Solar position vs pvlib SPA
    const t1 = calculateSolarPosition(18.5204, 73.8567, new Date("2026-04-15T06:30:00Z"), 330);
    const t2 = calculateSolarPosition(18.5204, 73.8567, new Date("2026-12-21T04:00:00Z"), 330);
    expect(Math.abs(t1.elevationDeg - ref.solar[0].elevation)).toBeLessThan(0.2);
    expect(Math.abs(t1.azimuthDeg - ref.solar[0].azimuth)).toBeLessThan(0.3);
    expect(Math.abs(t2.elevationDeg - ref.solar[1].elevation)).toBeLessThan(0.2);
    expect(Math.abs(t2.azimuthDeg - ref.solar[1].azimuth)).toBeLessThan(0.3);

    // 2. Shadow length H / tan(el) and duplicate-overlap deduplication
    const bldg = createFootprintPolygon(18.5204, 73.8567, 10, 10, 0);
    const shadow = projectGroundShadow(bldg, 20, 45, 90); // sun East -> shadow West (270 deg), L = 20 / tan(45) = 20m
    expect(shadow).not.toBeNull();
    const minLngShadow = Math.min(...shadow!.geometry.coordinates[0].map((c) => c[0]));
    const minLngBldg = Math.min(...bldg.geometry.coordinates[0].map((c) => c[0]));
    const shadowExtM = calculateDistanceMeters(18.5204, minLngBldg, 18.5204, minLngShadow);
    expect(Math.abs(shadowExtM - 20)).toBeLessThan(1.5);

    const solarRoof = createFootprintPolygon(18.5204, 73.8567, 40, 40, 0);
    const halfShadow = createFootprintPolygon(18.5204, 73.8567, 20, 40, 0);
    const shaded = calculateShadedAreaM2(solarRoof, [halfShadow, halfShadow]);
    expect(shaded.shadedPercentage).toBeCloseTo(50, 0); // Must union rather than double-count 100%!

    // 3. Temperature derate & 25-year LCOE closed-form verification
    const td = calculateTemperatureDerate(38.0);
    const expectedCellTemp = Math.round((38.0 + ((45.0 - 20.0) / 800.0) * 750.0) * 10) / 10; // 61.4
    const expectedFactor = Math.round((1.0 - 0.0038 * (expectedCellTemp - 25.0)) * 1000) / 1000; // 0.862
    expect(td.cellTempC).toBe(expectedCellTemp);
    expect(td.tempDerateFactor).toBe(expectedFactor);

    const mockSolarRes: SolarResult = {
      source: "NASA POWER Mock",
      retrievedAt: new Date().toISOString(),
      datasetTimestamp: "2001-2022",
      license: "Public Domain",
      isStale: false,
      cacheStatus: "miss",
      annualAverageGhiKwhM2Day: 5.5,
      annualMeanTempC: 26.0,
      monthlyGhiKwhM2Day: {
        JAN: 5.1, FEB: 5.8, MAR: 6.4, APR: 6.7, MAY: 6.5, JUN: 4.9,
        JUL: 3.9, AUG: 4.1, SEP: 4.8, OCT: 5.4, NOV: 5.2, DEC: 4.9,
      },
      monthlyMeanTempC: {
        JAN: 21, FEB: 23, MAR: 27, APR: 30, MAY: 31, JUN: 27,
        JUL: 25, AUG: 24, SEP: 25, OCT: 26, NOV: 23, DEC: 21,
      },
    };
    const solarOut = estimateSolarGeneration(
      { lat: 18.5204, lng: 73.8567, capacityKwp: 100, panelTiltDeg: 0 },
      mockSolarRes
    );
    // Independently sum 25-year NPV cost / NPV energy
    const capex = solarOut.economics.capexTotalInr;
    const opex = solarOut.economics.opexAnnualInr;
    const e1 = solarOut.annualGenerationKwh;
    let npvCost = capex;
    let npvE = 0;
    for (let y = 1; y <= 25; y++) {
      const df = Math.pow(1.075, y);
      npvCost += opex / df;
      npvE += (e1 * Math.pow(1.0 - 0.006, y - 1)) / df;
    }
    const expectedLcoe = Math.round((npvCost / npvE) * 100) / 100;
    expect(solarOut.economics.lcoeInrPerKwh).toBe(expectedLcoe);
  });

  it("Manning open-channel hydraulic capacity matches independent closed-form formula", () => {
    const W = 3.0;
    const D = 2.0;
    const S = 1.0; // 1.0% -> 0.01
    const Qdesign = 5000; // L/s

    const waterDepth = 0.75 * D; // 1.5m
    const A = W * waterDepth; // 4.5 m2
    const P = W + 2 * waterDepth; // 6.0 m
    const Rh = A / P; // 0.75 m
    const QcapLps = (1 / 0.015) * A * Math.pow(Rh, 2 / 3) * Math.sqrt(S / 100) * 1000;
    // 66.6667 * 4.5 * (0.75^(2/3)=0.82548) * 0.1 * 1000 ~= 24,764 L/s
    const res = scoreManningHydraulicCapacity(Qdesign, W, D, S);
    const parsedLps = Number(res.formattedValue.split(" L/s")[0].replace(/,/g, ""));
    expect(Math.abs(parsedLps - QcapLps)).toBeLessThanOrEqual(2);
    expect(res.score).toBe(100);
  });
});
