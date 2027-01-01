/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * 
 * UrjaSetu API Client
 * Centralized data fetching layer connecting directly to real Next.js backend routes
 * and data artifacts, with automatic fallback to mock data if offline or unavailable.
 */

import {
  Cell,
  ModelCard,
  SolarModelCard,
  WardSummary,
  Site,
  InterventionOption,
  OptimizeRequest,
  OptimizeResult,
  SelectedZone,
  ENDPOINTS,
} from './contract';

import {
  MOCK_CELLS,
  MOCK_MODEL_CARD,
  MOCK_SOLAR_MODEL_CARD,
  MOCK_WARD_SUMMARIES,
  MOCK_SITES,
  getMockInterventionsForSite,
  runMockOptimizer,
} from './mock/data';

// Demo mode state: tracks if any request fell back to mock data
let hasMockFallbackOccurred = false;

// Optional environment override
const FORCE_MOCK = process.env.NEXT_PUBLIC_USE_MOCK === 'true';

export function isDemoMode(): boolean {
  return FORCE_MOCK || hasMockFallbackOccurred;
}

// In-memory caches to prevent repeated parsing and concurrent duplicate fetches
let cachedCells: Cell[] | null = null;
let cachedCellsPromise: Promise<Cell[]> | null = null;
let cachedModelCardPromise: Promise<ModelCard> | null = null;
let cachedWardSummaryPromise: Promise<WardSummary[]> | null = null;
let cachedSitesPromise: Promise<Site[]> | null = null;

export function clearClientCaches(): void {
  cachedCells = null;
  cachedCellsPromise = null;
  cachedModelCardPromise = null;
  cachedWardSummaryPromise = null;
  cachedSitesPromise = null;
  hasMockFallbackOccurred = false;
}

export async function getCells(): Promise<Cell[]> {
  if (FORCE_MOCK) {
    hasMockFallbackOccurred = true;
    return [...MOCK_CELLS];
  }

  if (cachedCells) {
    return cachedCells;
  }

  if (cachedCellsPromise) {
    return cachedCellsPromise;
  }

  cachedCellsPromise = (async (): Promise<Cell[]> => {
    try {
    const [cellsRes, lossRes] = await Promise.all([
      fetch('/data/priority/cells.json'),
      fetch('/data/priority/green_loss.json').catch(() => null),
    ]);

    if (!cellsRes.ok) {
      throw new Error(`Failed to load cells.json: ${cellsRes.statusText}`);
    }

    const rawCells = await cellsRes.json();
    let lossMap = new Map<string, any>();

    if (lossRes && lossRes.ok) {
      try {
        const lossData = await lossRes.json();
        if (Array.isArray(lossData.cells)) {
          lossData.cells.forEach((lc: any) => {
            lossMap.set(lc.id, lc);
          });
        }
      } catch {
        // ignore loss parsing error
      }
    }

    let isGateFailed = false;
    try {
      const mcRes = await fetch('/api/model-card');
      if (mcRes.ok) {
        const mcJson = await mcRes.json();
        const mc = mcJson.model_card || mcJson;
        if (mc.gate?.status === 'FAILED' || mc.direction_check?.passed === false) {
          isGateFailed = true;
        }
      }
    } catch {
      // ignore
    }

    const cells: Cell[] = rawCells.map((c: any): Cell => {
      const loss = lossMap.get(c.id);
      const heatExcess = c.heat_excess_celsius ?? 0;

      return {
        id: c.id,
        centroid: c.centroid,
        ward: c.ward || 'Unknown Ward',
        locality: c.locality || c.ward || 'Unknown Locality',
        population: c.population ?? 0,
        lst_mean: c.lst_mean ?? 0,
        lst_std: c.lst_std ?? 0,
        n_obs: c.n_obs ?? 0,
        ndvi: c.ndvi ?? 0,
        built_frac: c.built_frac ?? 0,
        greenable_ha: c.greenable_ha ?? 0,
        burden: c.burden ?? 0,
        heat_excess_celsius: heatExcess,
        cooling_mean: isGateFailed ? null : (c.cooling_mean ?? null),
        cooling_p10: isGateFailed ? null : (c.cooling_p10 ?? null),
        cooling_p90: isGateFailed ? null : (c.cooling_p90 ?? null),
        solar_penalty_low: c.solar_penalty_low ?? (c.solar_penalty_p10 ?? (heatExcess > 0 ? Number((-0.533 * 0.2 * heatExcess).toFixed(2)) : 0)),
        solar_penalty_mid: c.solar_penalty_mid ?? (c.solar_penalty_mean ?? (heatExcess > 0 ? Number((-0.533 * 0.5 * heatExcess).toFixed(2)) : 0)),
        solar_penalty_high: c.solar_penalty_high ?? (c.solar_penalty_p90 ?? (heatExcess > 0 ? Number((-0.533 * 0.8 * heatExcess).toFixed(2)) : 0)),
        loss_fraction: loss?.is_loss && (loss.ndvi_2019 || loss.baseline_ndvi) ? Number(Math.abs((loss.delta_ndvi ?? 0) / (loss.ndvi_2019 || loss.baseline_ndvi)).toFixed(3)) : null,
        loss_ha: loss?.is_loss ? Number((loss.loss_area_ha ?? loss.loss_ha ?? 0).toFixed(2)) : 0,
        baseline_ndvi: loss?.ndvi_2019 ?? loss?.baseline_ndvi ?? null,
        current_ndvi: loss?.ndvi_2026 ?? loss?.current_ndvi ?? null,
        heat_penalty_mean: isGateFailed ? null : (loss?.extra_heat_mean ?? loss?.heat_penalty_mean ?? null),
        heat_penalty_p10: isGateFailed ? null : (loss?.extra_heat_p10 ?? loss?.heat_penalty_p10 ?? null),
        heat_penalty_p90: isGateFailed ? null : (loss?.extra_heat_p90 ?? loss?.heat_penalty_p90 ?? null),
      };
    });

    cachedCells = cells;
    return cells;
  } catch (err) {
    cachedCellsPromise = null;
    throw new Error(
      `Unable to load grid telemetry (/data/priority/cells.json): ${err instanceof Error ? err.message : String(err)}`
    );
  }
  })();

  return cachedCellsPromise;
}

export async function getModelCard(): Promise<ModelCard> {
  if (FORCE_MOCK) {
    hasMockFallbackOccurred = true;
    return { ...MOCK_MODEL_CARD };
  }

  if (cachedModelCardPromise) {
    return cachedModelCardPromise;
  }

  cachedModelCardPromise = (async () => {
    try {
      const res = await fetch('/api/model-card');
      if (!res.ok) throw new Error(`API error: ${res.status} ${res.statusText}`);
      const json = await res.json();
      const data = json.model_card || json;

      const rmseRaw = data.metrics?.rmse_celsius ?? data.metrics?.rmse ?? null;
      const r2Raw = data.metrics?.r2_score ?? data.metrics?.r2 ?? null;
      const heldOutRaw = data.metrics?.held_out_scene_rmse_celsius ?? null;
      const ensembleCount = Number(data.metrics?.ensemble_members ?? data.ensemble_members ?? 0);

      const gateData = data.gate || {};
      const dirCheck = data.direction_check || {};
      const dirPctRaw = gateData.value ?? dirCheck.unconstrained_negative_response_pct ?? null;
      const thresholdRaw = gateData.threshold ?? dirCheck.threshold_pct ?? null;
      const gateStatus: 'PASSED' | 'PASSED_WITH_EXCLUSIONS' | 'FAILED' =
        gateData.status || (dirCheck.passed === false ? 'FAILED' : 'PASSED_WITH_EXCLUSIONS');
      const isPassed = gateStatus === 'PASSED' || gateStatus === 'PASSED_WITH_EXCLUSIONS';
      const criterion = gateData.criterion || dirCheck.criterion || 'Unconstrained Diagnostic Direction Gate';
      const excludedShare = gateData.excluded_share !== undefined ? Number(gateData.excluded_share) : undefined;
      const suppressedShare = gateData.suppressed_share !== undefined ? Number(gateData.suppressed_share) : undefined;
      const thresholdOrigin = gateData.threshold_origin || undefined;

      let gateText = '';
      if (gateStatus === 'FAILED') {
        gateText = 'Quality Gate FAILED: Unconstrained diagnostic direction check did not meet required threshold. Cooling estimates suppressed.';
      } else if (gateStatus === 'PASSED_WITH_EXCLUSIONS') {
        gateText = `Unconstrained Diagnostic Direction Gate: ${dirPctRaw !== null ? `${dirPctRaw}%` : 'N/A'} negative response rate (threshold ≥ ${thresholdRaw ?? 'N/A'}%).${excludedShare !== undefined ? ` ${excludedShare}% saturated vegetation cells excluded.` : ''}`;
      } else {
        gateText = `Verified unconstrained diagnostic direction gate: ${dirPctRaw !== null ? `${dirPctRaw}%` : 'N/A'} negative response rate.`;
      }

      const scenes: Array<{ sensor: string; date: string }> = [];
      if (Array.isArray(data.dates?.landsat_train_scenes)) {
        for (const dt of data.dates.landsat_train_scenes) {
          scenes.push({ sensor: 'Landsat 8/9 C2 L2 + Sentinel-2 L2A', date: String(dt) });
        }
      }
      if (data.dates?.landsat9_overpass) {
        scenes.push({
          sensor: 'Landsat 9 TIRS-2 ST_B10',
          date: new Date(data.dates.landsat9_overpass).toISOString().split('T')[0],
        });
      }
      if (data.dates?.sentinel2b_overpass) {
        scenes.push({
          sensor: 'Sentinel-2B MSI BOA',
          date: new Date(data.dates.sentinel2b_overpass).toISOString().split('T')[0],
        });
      }
      if (data.dates?.held_out_scene_date) {
        scenes.push({
          sensor: 'Held-Out Validation Scene (Landsat 9)',
          date: new Date(data.dates.held_out_scene_date).toISOString().split('T')[0],
        });
      }

      return {
        model_name: data.model_name,
        version: data.version,
        prototype_status: data.prototype_status,
        is_validated: data.is_validated,
        framework: data.framework,
        cv_rmse_c: typeof rmseRaw === 'number' ? Number(rmseRaw.toFixed(2)) : null,
        cv_r2: typeof r2Raw === 'number' ? Number(r2Raw.toFixed(2)) : null,
        held_out_rmse_c: typeof heldOutRaw === 'number' ? Number(heldOutRaw.toFixed(2)) : null,
        ensemble_members: ensembleCount,
        gate: {
          passed: isPassed,
          status: gateStatus,
          criterion,
          threshold: typeof thresholdRaw === 'number' ? thresholdRaw : null,
          value: typeof dirPctRaw === 'number' ? dirPctRaw : null,
          domain_description: gateData.domain_description,
          excluded_share: excludedShare,
          suppressed_share: suppressedShare,
          threshold_origin: thresholdOrigin,
          computed_at: gateData.computed_at || data.updated_at,
          model_version: gateData.model_version || data.version,
          text: gateText,
        },
        scenes,
        assumptions: Array.isArray(data.assumptions) ? data.assumptions : [],
        limitations: Array.isArray(data.limitations) ? data.limitations : [],
      };
    } catch (err) {
      cachedModelCardPromise = null;
      throw new Error(
        `Unable to load model card (/api/model-card): ${err instanceof Error ? err.message : String(err)}`
      );
    }
  })();

  return cachedModelCardPromise;
}

export async function getSolarModelCard(): Promise<SolarModelCard> {
  if (FORCE_MOCK) {
    hasMockFallbackOccurred = true;
    return { ...MOCK_SOLAR_MODEL_CARD };
  }

  let res = await fetch('/api/model-card?type=solar');
  if (!res.ok) {
    res = await fetch('/data/priority/solar_model_card.json');
  }
  if (!res.ok) throw new Error(`Solar model card artifact not found: ${res.status} ${res.statusText}`);
  const data = await res.json();
  const tp = data.temperature_penalty || {};
  const ci = Array.isArray(tp.gamma_confidence_interval_90) ? tp.gamma_confidence_interval_90 : data.ci_90;
  const alphaCfg = tp.coupling_factor_alpha || data.alpha_coupling || {};
  const gamma = tp.gamma_derating_per_celsius ?? tp.penalty_per_celsius_mean ?? data.gamma_empirical_pct_per_c;
  const datasheetGamma = tp.datasheet_coefficient_per_celsius ?? data.gamma_datasheet_pct_per_c;

  if (typeof gamma !== 'number' || typeof datasheetGamma !== 'number') {
    throw new Error('Solar model card JSON missing required temperature_penalty coefficients.');
  }

  return {
    prototype_status: data.prototype_status,
    is_validated: data.is_validated,
    gamma_pct_per_c: gamma,
    gamma_ci_low: Array.isArray(ci) && typeof ci[0] === 'number' ? ci[0] : gamma,
    gamma_ci_high: Array.isArray(ci) && typeof ci[1] === 'number' ? ci[1] : gamma,
    datasheet_gamma_pct_per_c: datasheetGamma,
    alpha: {
      default: typeof alphaCfg.default === 'number' ? alphaCfg.default : 0.5,
      min: Array.isArray(alphaCfg.range) && typeof alphaCfg.range[0] === 'number' ? alphaCfg.range[0] : 0.2,
      max: Array.isArray(alphaCfg.range) && typeof alphaCfg.range[1] === 'number' ? alphaCfg.range[1] : 0.8,
      status: 'Assumed',
    },
    limitations: Array.isArray(data.limitations)
      ? data.limitations
      : Array.isArray(data.caveats)
      ? data.caveats
      : [],
  };
}

export async function optimize(req: OptimizeRequest): Promise<OptimizeResult> {
  if (FORCE_MOCK) {
    hasMockFallbackOccurred = true;
    return runMockOptimizer(req);
  }

  try {
    const res = await fetch('/api/optimize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        budget_ha: req.budget_ha,
        objective: 'cooling',
        ward: req.ward,
        target_ndvi: req.target_ndvi,
      }),
    });

    if (!res.ok) {
      throw new Error(`Optimization API failed: ${res.statusText}`);
    }

    const raw = await res.json();
    const real = raw.data || raw;

    if (real.status === 'OK' && Array.isArray(real.selected_cells)) {
      const selected: SelectedZone[] = real.selected_cells.map((sc: any) => ({
        id: sc.id,
        rank: sc.rank,
        area_ha: sc.greenable_ha,
        benefit_mean: sc.cooling_mean ?? 0,
        selection_frequency: sc.selection_frequency ?? 0,
      }));

      const totalPop = real.selected_cells.reduce((sum: number, c: any) => sum + (c.population || 0), 0);
      const coolingVals = real.selected_cells.map((c: any) => c.cooling_mean).filter((v: any) => typeof v === 'number');
      const avgCooling = coolingVals.length ? (coolingVals.reduce((a: number, b: number) => a + b, 0) / coolingVals.length) : 0;
      const p10Vals = real.selected_cells.map((c: any) => c.cooling_p10).filter((v: any) => typeof v === 'number');
      const avgP10 = p10Vals.length ? (p10Vals.reduce((a: number, b: number) => a + b, 0) / p10Vals.length) : avgCooling * 0.7;
      const p90Vals = real.selected_cells.map((c: any) => c.cooling_p90).filter((v: any) => typeof v === 'number');
      const avgP90 = p90Vals.length ? (p90Vals.reduce((a: number, b: number) => a + b, 0) / p90Vals.length) : avgCooling * 1.3;
      const avgRob = real.selected_cells.length
        ? Math.round((real.selected_cells.reduce((sum: number, c: any) => sum + (c.selection_frequency || 0), 0) / real.selected_cells.length) * 100)
        : 85;

      return {
        selected,
        totals: {
          zones: selected.length,
          area_ha: Number(real.allocated_ha.toFixed(1)),
          people_covered: totalPop,
          cooling_low: Number(avgP10.toFixed(2)),
          cooling_mid: Number(avgCooling.toFixed(2)),
          cooling_high: Number(avgP90.toFixed(2)),
          robustness: avgRob,
        },
      };
    }

    throw new Error(real.message || 'Optimization returned non-OK status');
  } catch (err) {
    throw new Error(
      `Optimization service unavailable: ${err instanceof Error ? err.message : String(err)}`
    );
  }
}

export async function getZone(id: string): Promise<Cell | null> {
  // Use in-memory or full cells dataset
  const cells = await getCells();
  const found = cells.find((c) => c.id === id);
  if (found) return found;

  try {
    const res = await fetch(`/api/zone/${encodeURIComponent(id)}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`API error: ${res.statusText}`);
    const data = await res.json();
    return data.cell ?? null;
  } catch {
    return null;
  }
}

export async function getWardSummary(): Promise<WardSummary[]> {
  if (FORCE_MOCK) {
    hasMockFallbackOccurred = true;
    return [...MOCK_WARD_SUMMARIES];
  }

  if (cachedWardSummaryPromise) {
    return cachedWardSummaryPromise;
  }

  cachedWardSummaryPromise = (async (): Promise<WardSummary[]> => {
    try {
      const res = await fetch('/data/priority/ward_summary.json');
      if (!res.ok) throw new Error(`Ward summary artifact error: ${res.statusText}`);
      const items = await res.json();
      if (!Array.isArray(items)) {
        throw new Error('Invalid ward_summary.json format');
      }

      return items.map((w: any): WardSummary => ({
        ward: w.ward,
        loss_ha: Number(w.total_loss_area_ha.toFixed(2)),
        loss_pct_of_baseline_green: w.mean_ndvi_drop ? Number((w.mean_ndvi_drop * 100).toFixed(1)) : 0,
        people_in_loss_cells: w.affected_population ?? null,
      }));
    } catch (err) {
      cachedWardSummaryPromise = null;
      throw new Error(
        `Unable to load ward summary: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  })();

  return cachedWardSummaryPromise;
}

export async function getSites(kind?: 'garden' | 'hospital' | 'corridor'): Promise<Site[]> {
  if (FORCE_MOCK) {
    hasMockFallbackOccurred = true;
    if (!kind) return [...MOCK_SITES];
    return MOCK_SITES.filter((s) => s.kind === kind);
  }

  if (!cachedSitesPromise) {
    cachedSitesPromise = (async (): Promise<Site[]> => {
      try {
        const res = await fetch('/api/interventions/candidates');
        if (!res.ok) throw new Error(`Candidates API error: ${res.statusText}`);
        const payload = await res.json();
        const candidates = Array.isArray(payload) ? payload : payload?.candidates;

        if (Array.isArray(candidates) && candidates.length > 0) {
          const sites: Site[] = candidates
            .map((c: any, idx: number): Site | null => {
              const coords = c.geometry?.coordinates;
              const lat =
                typeof c.coordinates?.lat === 'number'
                  ? c.coordinates.lat
                  : Array.isArray(coords) && coords.length >= 2
                  ? coords[1]
                  : null;
              const lng =
                typeof c.coordinates?.lng === 'number'
                  ? c.coordinates.lng
                  : Array.isArray(coords) && coords.length >= 2
                  ? coords[0]
                  : null;

              if (lat === null || lng === null || !Number.isFinite(lat) || !Number.isFinite(lng)) {
                return null;
              }

              let siteKind: 'garden' | 'hospital' | 'corridor' = 'garden';
              if (
                c.categoryId === 'PUBLIC_TRANSIT' ||
                c.categoryId === 'ROAD_CORRIDOR' ||
                c.categoryId === 'URBAN_GREENING_CORRIDOR' ||
                c.categoryId === 'SOLAR_CANOPY_EV_COLOCATION'
              ) {
                siteKind = 'corridor';
              } else if (
                c.categoryId === 'CRITICAL_FACILITY' ||
                c.categoryId === 'CIVIC_INFRASTRUCTURE' ||
                c.categoryId === 'COOL_ROOF_FEASIBILITY' ||
                c.categoryId === 'INTEGRATED_FACILITY_UPGRADE'
              ) {
                siteKind = 'hospital';
              }

              const areaHa =
                typeof c.estimatedTargetAreaM2 === 'number' && Number.isFinite(c.estimatedTargetAreaM2)
                  ? Number((c.estimatedTargetAreaM2 / 10000).toFixed(2))
                  : typeof c.estimatedFootprintM2 === 'number' && Number.isFinite(c.estimatedFootprintM2)
                  ? Number((c.estimatedFootprintM2 / 10000).toFixed(2))
                  : null;

              const lstMean =
                typeof c.thermalContext?.surfaceTemperatureCelsius === 'number' &&
                Number.isFinite(c.thermalContext.surfaceTemperatureCelsius)
                  ? Number(c.thermalContext.surfaceTemperatureCelsius.toFixed(1))
                  : null;

              return {
                id: c.id || `SITE-${idx + 1}`,
                name: c.name || `Civic Opportunity ${idx + 1}`,
                kind: siteKind,
                ward: c.wardOrPrabhag || 'Unknown Ward',
                lat,
                lng,
                area_ha: areaHa,
                lst_mean: lstMean,
                population:
                  typeof c.population === 'number' && Number.isFinite(c.population)
                    ? Math.round(c.population)
                    : null,
                notes:
                  c.statusRationale ||
                  c.rationaleSummary ||
                  c.locationSummary ||
                  'Civic infrastructure candidate screened from spatial registry.',
                current_shade_pct:
                  typeof c.current_shade_pct === 'number' && Number.isFinite(c.current_shade_pct)
                    ? c.current_shade_pct
                    : null,
                heat_burden_rank: idx + 1,
              };
            })
            .filter((s): s is Site => s !== null);

          // Rank deterministically by observed LST descending when available
          sites.sort((a, b) => (b.lst_mean ?? -Infinity) - (a.lst_mean ?? -Infinity));
          sites.forEach((s, i) => {
            s.heat_burden_rank = i + 1;
          });

          return sites;
        }

        return [];
      } catch (err) {
        cachedSitesPromise = null;
        throw new Error(
          `Unable to load intervention candidate sites: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    })();
  }

  const allSites = await cachedSitesPromise;
  if (kind) {
    return allSites.filter((s) => s.kind === kind);
  }
  return allSites;
}

export async function compareInterventions(
  siteId: string,
  siteContext?: Site
): Promise<InterventionOption[]> {
  if (FORCE_MOCK) {
    hasMockFallbackOccurred = true;
    return getMockInterventionsForSite(siteId);
  }

  // Resolve site telemetry from argument or cached/fetched candidates/cells (no hardcoded mock numbers)
  let site = siteContext || null;
  let candidateDetail: any = null;
  try {
    const res = await fetch(`/api/interventions/candidates/${encodeURIComponent(siteId)}`);
    if (res.ok) {
      const json = await res.json();
      candidateDetail = json;
      const cand = json.candidate;
      if (!site && cand && typeof cand.coordinates?.lat === 'number' && typeof cand.coordinates?.lng === 'number') {
        site = {
          id: cand.id,
          name: cand.name,
          kind: cand.categoryId === 'URBAN_GREENING_CORRIDOR' ? 'corridor' : cand.categoryId === 'GREEN_SPACE_ENHANCEMENT' ? 'garden' : 'hospital',
          ward: cand.wardOrPrabhag || 'Unknown Ward',
          lat: cand.coordinates.lat,
          lng: cand.coordinates.lng,
          area_ha: cand.estimatedTargetAreaM2 ? Number((cand.estimatedTargetAreaM2 / 10000).toFixed(2)) : null,
          lst_mean: cand.thermalContext?.surfaceTemperatureCelsius ?? null,
          population: null,
          notes: cand.statusRationale || cand.locationSummary || '',
          current_shade_pct: null,
          heat_burden_rank: 1,
        };
      }
    }
  } catch {
    // Proceed with siteContext if candidate endpoint unavailable
  }

  // Match nearest 250m grid cell within ~250m for modelled greening counterfactual range (never invent values if suppressed/absent)
  let matchedCell: Cell | null = null;
  if (site) {
    try {
      const cells = await getCells();
      let bestDistSq = Infinity;
      for (const cell of cells) {
        const dLng = cell.centroid[0] - site.lng;
        const dLat = cell.centroid[1] - site.lat;
        const dSq = dLng * dLng + dLat * dLat;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          matchedCell = cell;
        }
      }
      // ~0.0035 deg (~350m) cutoff
      if (bestDistSq > 0.0035 * 0.0035) {
        matchedCell = null;
      }
    } catch {
      matchedCell = null;
    }
  }

  const greenMean = matchedCell?.cooling_mean ?? null;
  const greenP10 = matchedCell?.cooling_p10 ?? null;
  const greenP90 = matchedCell?.cooling_p90 ?? null;
  const ndviVal = candidateDetail?.candidate?.vegetationContext?.ndvi30m ?? matchedCell?.ndvi ?? null;
  const lstVal = site?.lst_mean ?? matchedCell?.lst_mean ?? null;
  const substationDist = candidateDetail?.candidate?.infrastructureContext?.nearestSubstationDistanceM;

  const isGreeningRecommended = site?.kind === 'garden' || (ndviVal !== null && ndviVal < 0.25);
  const isSolarRecommended = !isGreeningRecommended && typeof substationDist === 'number' && substationDist <= 500;
  const isCoolRoofRecommended = !isGreeningRecommended && !isSolarRecommended;

  return [
    {
      id: `${siteId}-GREENING`,
      name: 'Urban Canopy & Permeable Vegetative Greening',
      type: 'greening',
      cost_inr_lakh: null,
      cost_status: 'Unavailable',
      cooling_mean: greenMean,
      cooling_p10: greenP10,
      cooling_p90: greenP90,
      feasibility_note: matchedCell
        ? `Matched to 250m grid cell ${matchedCell.id} (greenable area ${matchedCell.greenable_ha} ha${ndviVal !== null ? `, NDVI ${ndviVal.toFixed(2)}` : ''}). Site-level capital cost requires municipal BoQ survey.`
        : 'Requires municipal right-of-way/soil audit and utility trench clearance. Site-level cost telemetry not available.',
      is_recommended: isGreeningRecommended,
      recommendation_reason: isGreeningRecommended
        ? `Site shows low baseline vegetation${ndviVal !== null ? ` (NDVI ${ndviVal.toFixed(2)})` : ''}${lstVal !== null ? ` with ${lstVal}°C LST` : ''}; permeable vegetative greening aligns with site profile.`
        : 'Viable where unpaved setback or open soil area is available; check utility clearances.',
    },
    {
      id: `${siteId}-COOL-ROOF`,
      name: 'High-Albedo Reflective Cool Roof Envelope',
      type: 'cool_roof',
      cost_inr_lakh: null,
      cost_status: 'Unavailable',
      cooling_mean: null,
      cooling_p10: null,
      cooling_p90: null,
      feasibility_note: `Evaluated for structural roof envelope${site?.area_ha !== null && site?.area_ha !== undefined ? ` (~${Math.round(site.area_ha * 10000).toLocaleString()} m² footprint)` : ''}. Capital cost and outdoor 250m LST cooling are not modelled in this dataset.`,
      is_recommended: isCoolRoofRecommended,
      recommendation_reason: isCoolRoofRecommended
        ? 'Primary built-structure adaptation when vegetative land is constrained and substation interconnection is distant.'
        : 'Indoor thermal gain reduction only; does not supply ground-level pedestrian shade.',
    },
    {
      id: `${siteId}-SOLAR-SHADE`,
      name: 'Solar-PV Integrated Shading Canopy',
      type: 'shade',
      cost_inr_lakh: null,
      cost_status: 'Unavailable',
      cooling_mean: null,
      cooling_p10: null,
      cooling_p90: null,
      feasibility_note: typeof substationDist === 'number'
        ? `Nearest mapped substation node is ${Math.round(substationDist)}m away (headroom unverified). Capital cost and ambient °C reduction are not available without structural engineering BoQ.`
        : 'Requires structural foundation and MSEDCL interconnection check. Cost and ambient cooling effect are not available.',
      is_recommended: isSolarRecommended,
      recommendation_reason: isSolarRecommended
        ? `Mapped electrical node within ${Math.round(substationDist)}m supports canopy PV feasibility verification.`
        : 'Evaluate via Solar & Shadow Simulator for irradiance and shading geometry.',
    },
  ];
}

export function getDossierUrl(id: string): string {
  return `/api/zone/${encodeURIComponent(id)}/dossier-pdf`;
}

export async function askCopilot(
  message: string,
  context?: { result?: OptimizeResult; selectedCell?: Cell | null }
): Promise<string> {
  try {
    const res = await fetch('/api/copilot', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message,
        context: {
          currentPlan: context?.result ? {
            allocatedHa: context.result.totals.area_ha,
            selectedCount: context.result.totals.zones,
            meanCooling: context.result.totals.cooling_mid,
            totalPopulation: context.result.totals.people_covered,
          } : undefined,
          selectedZone: context?.selectedCell ? {
            id: context.selectedCell.id,
            ward: context.selectedCell.ward,
            lst: context.selectedCell.lst_mean,
            ndvi: context.selectedCell.ndvi,
            heatExcess: context.selectedCell.heat_excess_celsius,
          } : undefined,
        },
        fallbackToLocal: true,
      }),
    });

    if (res.ok) {
      const data = await res.json();
      if (data.data?.reply) return data.data.reply;
      if (data.reply) return data.reply;
    }
  } catch (err) {
    console.warn('Copilot API call failed, falling back to deterministic advice:', err);
  }

  // Structured fallback
  const totals = context?.result?.totals;
  const cell = context?.selectedCell;

  if (cell) {
    return `The AI service is temporarily unavailable. Here is the static scenario summary: Zone ${cell.id} (${cell.ward}): Measured radiometric surface temperature is ${cell.lst_mean}°C with a heat excess of +${cell.heat_excess_celsius}°C above the rural baseline. Greening the ${cell.greenable_ha} ha available unbuilt ground is modelled to achieve an expected cooling effect of ${cell.cooling_mean !== null ? `+${cell.cooling_mean}°C` : 'Not available'} (model variance P10: ${cell.cooling_p10 ?? 'N/A'}°C to P90: ${cell.cooling_p90 ?? 'N/A'}°C; synthetic prototype model — experimental validation pending).`;
  }

  if (totals) {
    return `The AI service is temporarily unavailable. Here is the static scenario summary: Current optimization scenario: Allocates ${totals.area_ha} ha across ${totals.zones} parcels, directly shielding an estimated ${totals.people_covered.toLocaleString()} residents [Assumed]. Expected surface cooling relief is ${totals.cooling_mid}°C (P10: ${totals.cooling_low}°C to P90: ${totals.cooling_high}°C), with a 30-member Monte Carlo robustness score of ${totals.robustness}%.`;
  }

  return `The AI service is temporarily unavailable. Here is the static scenario summary: UrjaSetu pairs satellite radiometric land surface temperature (Landsat 9) and vegetation indices (Sentinel-2) with a 30-member spatial-block bootstrap ensemble to prioritize cooling and greening interventions under municipal budget constraints. Select a zone on the map or adjust the budget slider to analyze specific outcomes.`;
}
