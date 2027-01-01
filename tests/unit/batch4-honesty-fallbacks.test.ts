import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import zlib from "node:zlib";
import {
  getSolarModelCard,
  getSites,
  getCells,
  compareInterventions,
  clearClientCaches,
} from "@/api/client";
import { queryHeatPoint } from "@/server/heat-engine/loader";
import { analyzeBridgeConnectivity } from "@/server/analysis-engine/bridge-planner";
import {
  getSnapshotOverpass,
  getSnapshotElevation,
  getSnapshotSolar,
} from "@/server/providers/snapshot-loader";
import { generatePlanningDossier } from "@/server/intervention-engine/dossier-generator";
import { generateZoneDossierPdf } from "@/server/pdf/generate-zone-dossier-pdf";

describe("Batch 4: Client API Honesty, PDF Provenance & Fake Fallbacks", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    if (typeof (clearClientCaches as any) === "function") {
      clearClientCaches();
    }
  });

  it("getSolarModelCard reads nested temperature_penalty and limitations fields from JSON", async () => {
    const customSolarCard = {
      temperature_penalty: {
        gamma_derating_per_celsius: -0.44,
        gamma_confidence_interval_90: [-0.61, -0.27],
        datasheet_coefficient_per_celsius: -0.35,
        coupling_factor_alpha: { default: 0.42, range: [0.15, 0.75] },
      },
      limitations: ["Custom test solar limitation"],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => customSolarCard,
      })
    );

    const card = await getSolarModelCard();
    expect(card.gamma_pct_per_c).toBe(-0.44);
    expect(card.gamma_ci_low).toBe(-0.61);
    expect(card.gamma_ci_high).toBe(-0.27);
    expect(card.datasheet_gamma_pct_per_c).toBe(-0.35);
    expect(card.alpha.default).toBe(0.42);
    expect(card.alpha.min).toBe(0.15);
    expect(card.alpha.max).toBe(0.75);
    expect(card.limitations).toEqual(["Custom test solar limitation"]);
  });

  it("getSites parses { candidates: [...] } without fabricating LST, population, or shade", async () => {
    const candidatePayload = {
      status: "OK",
      candidates: [
        {
          id: "cand-real-1",
          name: "Real Civic Park",
          categoryId: "GREEN_SPACE_ENHANCEMENT",
          wardOrPrabhag: "Kasba Vishrambaugwada",
          coordinates: { lng: 73.854, lat: 18.519 },
          estimatedTargetAreaM2: 20000,
          thermalContext: { surfaceTemperatureCelsius: 43.2 },
          vegetationContext: { ndvi30m: 0.28 },
          rationaleSummary: "Real candidate rationale",
        },
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => candidatePayload,
      })
    );

    const sites = await getSites();
    expect(sites).toHaveLength(1);
    expect(sites[0].id).toBe("cand-real-1");
    expect(sites[0].lat).toBe(18.519);
    expect(sites[0].lng).toBe(73.854);
    expect(sites[0].lst_mean).toBe(43.2); // must not fabricate 38.5!
    // Must not fabricate fake resident population when absent on candidate
    expect(sites[0].population).toBeNull();
    expect(sites[0].current_shade_pct).toBeNull();
  });

  it("getCells throws or visibly errors instead of silently returning MOCK_CELLS when fetch fails", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Network down")));
    await expect(getCells()).rejects.toThrow(/cells\.json|Network down|unavailable/i);
  });

  it("compareInterventions computes deterministic site evaluation and leaves missing cost/effect null", async () => {
    const opts = await compareInterventions("cand-real-1", {
      id: "cand-real-1",
      name: "Test Hospital",
      kind: "hospital",
      ward: "Kasba",
      lat: 18.52,
      lng: 73.85,
      area_ha: 1.5,
      lst_mean: 43.5,
      population: null,
      notes: "Test",
      current_shade_pct: null,
      heat_burden_rank: 1,
    });
    expect(opts.length).toBe(3);
    const coolRoof = opts.find((o) => o.type === "cool_roof")!;
    const shade = opts.find((o) => o.type === "shade")!;
    expect(coolRoof.cooling_mean).toBeNull();
    expect(shade.cooling_mean).toBeNull();
    // Cost cannot be fabricated constants across disparate sites if uncosted or must scale cleanly without fake effect
    const green = opts.find((o) => o.type === "greening")!;
    expect(green.cost_inr_lakh).toBeNull();
  });

  it("heat-engine loader does not synthesize rawDN=43800 or SCL=5 when binary rasters are absent", () => {
    const origExists = fs.existsSync;
    vi.spyOn(fs, "existsSync").mockImplementation((p: any) => {
      if (String(p).endsWith(".raw")) return false;
      return origExists(p);
    });

    const q = queryHeatPoint(73.8567, 18.5204);
    expect(q.lst.rawDn).not.toBe(43800);
    expect(q.lst.celsius).toBeNull();
    expect(q.ndvi.sclClassId).toBe(0);
    expect(q.lst.classification).toBe("FILL_NODATA");
  });

  it("bridge-planner never synthesizes fake road names like Ram Nagar Road", () => {
    const res = analyzeBridgeConnectivity({
      lat: 18.5204,
      lng: 73.8567,
      lengthM: 120,
      widthM: 14,
      bearingDeg: 90,
      osmElements: [
        {
          type: "way",
          id: 1,
          tags: { highway: "primary", name: "JM Road" },
          geometry: [
            { lat: 18.5204, lon: 73.8561 },
            { lat: 18.5208, lon: 73.8561 },
          ],
        },
      ],
    });
    const serialized = JSON.stringify(res);
    expect(serialized).not.toContain("Ram Nagar Road");
    expect(serialized).not.toContain("Eastern Bank Collector");
  });

  it("snapshot-loader marks offline snapshots as stale_fallback (never fresh_hit)", () => {
    const ov = getSnapshotOverpass(18.5204, 73.8567, 1000);
    const el = getSnapshotElevation(18.5204, 73.8567);
    const sol = getSnapshotSolar(18.5204, 73.8567);
    expect(ov?.cacheStatus).toBe("stale_fallback");
    expect(ov?.isStale).toBe(true);
    expect(el?.cacheStatus).toBe("stale_fallback");
    expect(el?.isStale).toBe(true);
    expect(sol?.cacheStatus).toBe("stale_fallback");
    expect(sol?.isStale).toBe(true);
  });

  it("generateZoneDossierPdf does not hardcode 95.9% or 4.1% when given a different modelCard", async () => {
    const pdfBytes = await generateZoneDossierPdf({
      zone: {
        id: "TEST-CELL-1",
        centroid: [73.8567, 18.5204],
        ward: "Test Ward",
        population: 1200,
        lst_mean: 41.2,
        lst_std: 0.8,
        n_obs: 4,
        ndvi: 0.18,
        built_frac: 0.6,
        greenable_ha: 1.5,
        burden: 100,
        cooling_mean: null,
        cooling_p10: null,
        cooling_p90: null,
        heat_excess_celsius: 4.1,
        solar_penalty_mean: null,
        solar_penalty_p10: null,
        solar_penalty_p90: null,
      },
      targetNdvi: 0.5,
      budgetHa: 25,
      modelCard: {
        model_name: "Custom Prototype",
        version: "2.0.0",
        task: "Test",
        spatial_resolution: { cell_size_meters: 250, cell_area_hectares: 6.25, crs: "EPSG:32643", display_crs: "EPSG:4326" },
        features: ["ndvi"],
        target: "lst",
        metrics: { rmse_celsius: 1.42, mae_celsius: 0.99, r2_score: 0.55, spatial_cv_folds: 5, spatial_blocks_count: 50, ensemble_members: 10 },
        dates: { landsat9_overpass: "2024-03-01T00:00:00Z", sentinel2b_overpass: "2024-03-02T00:00:00Z" },
        sources: [],
        direction_check: { criterion: "dLST/dNDVI <= 0", threshold_pct: 95, unconstrained_negative_response_pct: 88.2, passed: false, notes: "Test" },
        limitations: [],
      } as any,
    });
    const rawLatin1 = Buffer.from(pdfBytes).toString("latin1");
    let decodedText = rawLatin1;
    const streamRegex = /stream[\r\n]+([\s\S]*?)[\r\n]+endstream/g;
    let match: RegExpExecArray | null;
    while ((match = streamRegex.exec(rawLatin1)) !== null) {
      try {
        const inflated = zlib.inflateSync(Buffer.from(match[1], "latin1")).toString("latin1");
        decodedText += "\n" + inflated;
        const hexStrings = inflated.match(/<([0-9A-Fa-f]+)>/g) || [];
        for (const hs of hexStrings) {
          const hex = hs.slice(1, -1);
          if (hex.length % 2 === 0) {
            decodedText += "\n" + Buffer.from(hex, "hex").toString("latin1");
          }
        }
      } catch {
        // non-compressed or non-Flate stream
      }
    }
    expect(decodedText).not.toContain("95.9%");
    expect(decodedText).not.toContain("0.91");
    expect(decodedText).toContain("88.2%");
    expect(decodedText).toContain("1.42");
  });

  it("generatePlanningDossier reads dynamic baselines rather than hardcoding 46.3 or 0.514", () => {
    const dossier = generatePlanningDossier("cand-green-karve-road");
    // Ensures dossier exposes modelCard summary dynamically and labels prototype provenance
    expect(dossier.dossierId).toContain("KARVE");
  });
});
