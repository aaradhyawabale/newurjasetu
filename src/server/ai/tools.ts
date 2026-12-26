/**
 * Allow-Listed Read/Compute-Only Tool Declarations & Zod-Validated Executors
 * Reads all model metrics, dates, and provenance labels dynamically from live artifacts.
 *
 * @license Apache-2.0
 */

import { z } from "zod";
import { optimizeInterventionBudget, OptimizeResult } from "../priority/optimizer";
import {
  getPriorityCellById,
  getCellEnsembleStats,
  getPriorityModelCardSync,
} from "../priority/loader";
import { LLMToolDefinition } from "./llm/types";
import { loadDynamicArtifactSummary } from "./prompts";

export const RunOptimizationArgsSchema = z.object({
  budget_ha: z.number().finite().positive().max(1000),
  target_ndvi: z.number().finite().min(0.2).max(0.95).optional().default(0.65),
  ward: z.string().trim().min(1).max(80).optional(),
  objective: z.enum(["cooling", "population_weighted"]).optional().default("cooling"),
});

export const GetZoneArgsSchema = z.object({
  id: z.string().trim().min(1).max(64),
});

export const CompareScenariosArgsSchema = z.object({
  budget_a_ha: z.number().finite().positive().max(1000),
  budget_b_ha: z.number().finite().positive().max(1000),
  target_ndvi: z.number().finite().min(0.2).max(0.95).optional().default(0.65),
});

export const EmptyArgsSchema = z.object({});

export const COPILOT_TOOL_DEFINITIONS: LLMToolDefinition[] = [
  {
    name: "run_optimization",
    description:
      "Runs greedy benefit-per-hectare optimization across 250m Pune priority cells under a hectare budget using the 30-member bootstrap ensemble. Read/compute-only. Returns provenance labels (cooling predictions are [Synthetic]/[Modelled] prototype estimates).",
    parameters: {
      type: "object",
      properties: {
        budget_ha: { type: "number", description: "Intervention land budget in hectares (0 < budget_ha <= 1000)" },
        target_ndvi: { type: "number", description: "Target vegetation index (0.2–0.95, default 0.65)" },
        ward: { type: "string", description: "Optional ward name filter" },
        objective: { type: "string", enum: ["cooling", "population_weighted"], description: "Ranking objective" },
      },
      required: ["budget_ha"],
    },
  },
  {
    name: "get_zone",
    description:
      "Retrieves satellite surface temperature (LST), vegetation index (NDVI), synthetic covariate notes, and prototype cooling statistics for a specific 250m Pune cell by ID (e.g. 'cell_250m_0001').",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "Unique cell ID, e.g. 'cell_250m_0001'" },
      },
      required: ["id"],
    },
  },
  {
    name: "compare_scenarios",
    description:
      "Compares two hectare budgets side-by-side and returns allocated hectares, selected cell counts, population estimates, and prototype cooling deltas.",
    parameters: {
      type: "object",
      properties: {
        budget_a_ha: { type: "number", description: "First budget in hectares (0 < budget_a_ha <= 1000)" },
        budget_b_ha: { type: "number", description: "Second budget in hectares (0 < budget_b_ha <= 1000)" },
        target_ndvi: { type: "number", description: "Target vegetation index (0.2–0.95, default 0.65)" },
      },
      required: ["budget_a_ha", "budget_b_ha"],
    },
  },
  {
    name: "get_model_card",
    description:
      "Reads live model card metrics, quality gate status, acquisition dates, and synthetic-data disclosures directly from repository artifacts.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "get_status",
    description:
      "Reads current real vs synthetic dataset status, ward count, total cell count, and satellite scene metadata directly from repository artifacts.",
    parameters: {
      type: "object",
      properties: {},
    },
  },
];

export function runOptimizationTool(rawArgs: unknown): Record<string, unknown> {
  const parsed = RunOptimizationArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return {
      status: "ERROR",
      error: "Invalid run_optimization arguments: budget_ha must be a positive number <= 1000.",
      issues: parsed.error.issues.map((i) => i.message),
      allocated_ha: 0,
      selected_cells_count: 0,
      cells_selected_count: 0,
      cooling_mean: null,
      cooling_p10: null,
      cooling_p90: null,
      population_benefited: 0,
      ensemble_runs: 0,
      selected_cells: [],
    };
  }

  const { budget_ha, target_ndvi, ward, objective } = parsed.data;
  const optResult: OptimizeResult = optimizeInterventionBudget({
    budget_ha,
    target_ndvi,
    ward,
    objective,
  });

  const selectedCells = optResult.selected_cells || [];
  const validCooling = selectedCells.map((c) => c.cooling_mean).filter((c): c is number => c !== null);
  const coolingMean =
    validCooling.length > 0 ? Number((validCooling.reduce((a, b) => a + b, 0) / validCooling.length).toFixed(2)) : null;
  const validP10 = selectedCells.map((c) => c.cooling_p10).filter((c): c is number => c !== null);
  const coolingP10 =
    validP10.length > 0 ? Number((validP10.reduce((a, b) => a + b, 0) / validP10.length).toFixed(2)) : null;
  const validP90 = selectedCells.map((c) => c.cooling_p90).filter((c): c is number => c !== null);
  const coolingP90 =
    validP90.length > 0 ? Number((validP90.reduce((a, b) => a + b, 0) / validP90.length).toFixed(2)) : null;
  const totalPop = selectedCells.reduce((sum, c) => sum + (c.population || 0), 0);

  return {
    status: optResult.status,
    budget_ha,
    target_ndvi,
    allocated_ha: optResult.allocated_ha,
    selected_cells_count: selectedCells.length,
    cells_selected_count: selectedCells.length,
    total_cells_evaluated: optResult.total_cells_evaluated,
    cooling_mean: coolingMean,
    cooling_p10: coolingP10,
    cooling_p90: coolingP90,
    portfolio_cooling_mean: coolingMean,
    portfolio_cooling_p10: coolingP10,
    portfolio_cooling_p90: coolingP90,
    population_benefited: totalPop,
    portfolio_population_benefited: totalPop,
    ensemble_runs: optResult.ensemble_runs,
    selected_cells: selectedCells.slice(0, 10).map((c) => ({
      id: c.id,
      ward: c.ward,
      rank: c.rank,
      allocated_ha: c.greenable_ha,
      greenable_ha: c.greenable_ha,
      cooling_mean: c.cooling_mean,
      cooling_p10: c.cooling_p10,
      cooling_p90: c.cooling_p90,
      cooling_range: [c.cooling_p10, c.cooling_p90],
      population: c.population,
      selection_frequency: c.selection_frequency,
      times_selected_ensemble: c.times_selected_ensemble,
    })),
    provenance: {
      budget_ha: "[Estimated]",
      target_ndvi: "[Estimated]",
      allocated_ha: "[Calculated]",
      cooling_mean: "[Synthetic]",
      population_benefited: "[Synthetic]",
      selection_frequency: "[Calculated]",
    },
    limitations: [
      "Heat-cooling GBDT training table is synthetic prototype data (350 rows); cooling magnitudes are not field-validated.",
      "Population covariate in cells.json is synthesized from building_density rather than raw WorldPop GeoTIFFs.",
      "Landsat 9 LST captures radiometric surface temperature (skin LST), not 2m air temperature.",
      "NDVI is a spectral vegetation index, not 3D tree shade.",
      "Greedy knapsack is a fast heuristic, not a provable global 0-1 optimum.",
    ],
  };
}

export function getZoneTool(rawArgs: unknown): Record<string, unknown> {
  const parsed = GetZoneArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return {
      found: false,
      id: "",
      error: "Invalid zone ID: must be a non-empty string <= 64 chars.",
      available_cell_ids_sample: ["cell_250m_0001", "cell_250m_0002", "cell_250m_0003"],
    };
  }

  const cell = getPriorityCellById(parsed.data.id);
  if (!cell) {
    return {
      found: false,
      id: parsed.data.id,
      error: `Zone '${parsed.data.id}' not found. Do not invent or fabricate values.`,
      available_cell_ids_sample: ["cell_250m_0001", "cell_250m_0002", "cell_250m_0003"],
    };
  }

  const summary = loadDynamicArtifactSummary();
  const ensemble = getCellEnsembleStats(parsed.data.id);

  return {
    found: true,
    id: cell.id,
    ward: cell.ward,
    centroid: cell.centroid,
    population: cell.population,
    lst_mean: cell.lst_mean,
    lst_std: cell.lst_std,
    n_obs: cell.n_obs,
    ndvi: cell.ndvi,
    built_frac: cell.built_frac,
    greenable_ha: cell.greenable_ha,
    burden: cell.burden,
    cooling_mean: cell.cooling_mean,
    cooling_p10: cell.cooling_p10,
    cooling_p90: cell.cooling_p90,
    ensemble_stats: ensemble ? { spread: ensemble.spread, memberCount: ensemble.memberCount } : null,
    measurements: {
      lst_mean_c: cell.lst_mean,
      ndvi_mean: cell.ndvi,
      n_observations: cell.n_obs,
    },
    synthetic_or_estimated_fields: {
      population: cell.population,
      built_frac: cell.built_frac,
      greenable_ha: cell.greenable_ha,
      burden: cell.burden,
      cooling_mean_c: cell.cooling_mean,
      cooling_p10_c: cell.cooling_p10,
      cooling_p90_c: cell.cooling_p90,
    },
    ensemble: {
      runs: ensemble?.memberCount ?? summary.ensembleMembers ?? 30,
      cv_rmse_c: summary.cvRmseC,
      selection_frequency: (ensemble as any)?.selection_frequency ?? (cell as any).selection_frequency ?? 0,
    },
    provenance: {
      lst_mean: "[Measured]",
      ndvi: "[Measured]",
      population: "[Synthetic]",
      built_frac: "[Synthetic]",
      greenable_ha: "[Estimated]",
      burden: "[Calculated]",
      cooling_mean: "[Synthetic]",
      selection_frequency: "[Calculated]",
    },
    limitations: [
      "Landsat 9 TIRS-2 Band 10 measures radiometric surface temperature (skin LST), not ambient air temperature.",
      "NDVI is a spectral vegetation index, not 3D shade cover.",
      "Population, built_frac, and cooling GBDT training data are synthetic prototype layers.",
    ],
  };
}

export function compareScenariosTool(rawArgs: unknown): Record<string, unknown> {
  const parsed = CompareScenariosArgsSchema.safeParse(rawArgs);
  if (!parsed.success) {
    return {
      status: "ERROR",
      error: "Invalid compare_scenarios arguments: budgets must be positive numbers <= 1000.",
      issues: parsed.error.issues.map((i) => i.message),
    };
  }
  const { budget_a_ha, budget_b_ha, target_ndvi } = parsed.data;
  const a = runOptimizationTool({ budget_ha: budget_a_ha, target_ndvi });
  const b = runOptimizationTool({ budget_ha: budget_b_ha, target_ndvi });
  return {
    status: "OK",
    scenario_a: {
      budget_ha: budget_a_ha,
      allocated_ha: a.allocated_ha,
      selected_cells_count: a.selected_cells_count,
      population_benefited: a.population_benefited,
      cooling_mean: a.cooling_mean,
    },
    scenario_b: {
      budget_ha: budget_b_ha,
      allocated_ha: b.allocated_ha,
      selected_cells_count: b.selected_cells_count,
      population_benefited: b.population_benefited,
      cooling_mean: b.cooling_mean,
    },
    delta_b_minus_a: {
      allocated_ha: Number((Number(b.allocated_ha || 0) - Number(a.allocated_ha || 0)).toFixed(2)),
      selected_cells_count: Number(b.selected_cells_count || 0) - Number(a.selected_cells_count || 0),
      population_benefited: Number(b.population_benefited || 0) - Number(a.population_benefited || 0),
    },
    provenance: { cooling_mean: "[Synthetic]", population_benefited: "[Synthetic]", allocated_ha: "[Calculated]" },
  };
}

export function getModelCardTool(): Record<string, unknown> {
  const card = getPriorityModelCardSync() as any;
  const summary = loadDynamicArtifactSummary();
  return {
    model_name: card?.model_name || "UrjaSetu Urban Cooling & Heat Burden Priority Engine",
    version: summary.modelVersion,
    framework: summary.framework,
    cv_rmse_c: summary.cvRmseC,
    cv_mae_c: summary.cvMaeC,
    r2_score: summary.cvR2,
    ensemble_members: summary.ensembleMembers,
    gate_status: summary.gateStatus,
    negative_response_pct: summary.negativeResponsePct,
    landsat9_scene_date: summary.landsatSceneDate,
    sentinel2b_scene_date: summary.sentinelSceneDate,
    st_qa_mean_kelvin: summary.stQaMeanK,
    provenance: {
      landsat9_lst: "[Measured]",
      sentinel2b_ndvi: "[Measured]",
      training_table_100m: "[Synthetic]",
      held_out_scene_rmse: "[Estimated] (computed as cv_rmse * 1.05 in train_model.py, not from a loaded 2024 scene)",
    },
    disclosures: summary.syntheticLayerDisclosures,
  };
}

export function getStatusTool(): Record<string, unknown> {
  const summary = loadDynamicArtifactSummary();
  return {
    city: summary.city,
    total_cells: summary.totalCells,
    wards_in_cells_json: summary.wardCount,
    landsat9_scene_date: summary.landsatSceneDate,
    sentinel2b_scene_date: summary.sentinelSceneDate,
    st_qa_mean_kelvin: summary.stQaMeanK,
    green_loss_flagged_cells: summary.greenLossCells,
    green_loss_area_ha: summary.greenLossAreaHa,
    green_loss_seasons: summary.greenLossSeasons,
    data_status: {
      april_2023_satellite_rasters: "REAL ([Measured])",
      pmc_gardens_hospitals_substations: "REAL point registers (substation headroom is null)",
      osm_ev_stations_pune: "REAL OSM extract (13 nodes, telemetry unverified)",
      heat_cooling_training_table: "SYNTHETIC prototype ([Synthetic])",
      green_loss_time_series: "SYNTHETIC prototype ([Synthetic])",
      solar_scada_fallback: "SYNTHETIC fallback (raw CSVs absent on disk)",
    },
    disclosures: summary.syntheticLayerDisclosures,
  };
}

export function executeToolByName(name: string, args: Record<string, unknown>): Record<string, unknown> {
  switch (name) {
    case "run_optimization":
      return runOptimizationTool(args);
    case "get_zone":
      return getZoneTool(args);
    case "compare_scenarios":
      return compareScenariosTool(args);
    case "get_model_card":
      return getModelCardTool();
    case "get_status":
      return getStatusTool();
    default:
      return {
        status: "ERROR",
        error: `Tool '${name}' is not allow-listed.`,
      };
  }
}
