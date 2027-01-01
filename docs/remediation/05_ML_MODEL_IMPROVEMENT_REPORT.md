# 05 ML Model Improvement Report

**Date**: 2027-01-01  
**Branch**: `fix/remediation`  

---

## 1. Audit Findings on v1 Heat & Solar Models
1. **Heat Model (`v1`)**:
   - `public/data/priority/model_card.json` claimed a LightGBM-style 30-member spatial-block bootstrap ensemble with `RMSE = 0.91 °C`, `R² = 0.70`, and held-out `RMSE = 0.96 °C`.
   - Direct code inspection confirmed `scripts/pipeline/train_model.py` fell back to pure-Python `StandaloneGradientBoostingRegressor` trained on **350 synthetic rows** from `build_dataset.py` formulas (`building_density * 9.2 - ndvi * 6.5 - lapse_rate`).
   - `held_out_scene_rmse_celsius = 0.96` was hardcoded as `round(cv_results['rmse_celsius'] * 1.05, 2)` (line 697) without loading any unseen scene.
   - `data/models/manifest.json` recorded `FAILED_THERMODYNAMIC_DIRECTION` with `p10_p90_width_distribution = 0.0`, contradicting `public/data/priority/model_card.json` (`PASSED_WITH_EXCLUSIONS`, `95.9%`, `mean_cooling_celsius = 5.79 °C`).
   - Counterfactual cooling forced `NDVI` up by at least `0.15` (and invented `NDBI`/`NDWI` shifts + `-1.5 * (cf - base + 0.8)` scaling), producing `mean = 5.06 °C`, `max = 16.7 °C` in `v1/cells.json`.
2. **Solar Derating (`v1`)**:
   - `scripts/pipeline/solar_temp_model.py` synthesized CSVs in code with Gaussian noise (`ambient_temp + irradiance * wind_heating_coeff`) and claimed `R² = 0.9954` on "Gandikota Solar Plant SCADA", while `SolarSimulatorPage.tsx` added hardcoded `±15%` intervals (`mid * 0.85` / `mid * 1.15`).

---

## 2. Immediate Remediation (Commit `4952e3c`)
- Removed fabricated `0.96 °C` / `0.63 °C` holdout metrics from `public/data/priority/model_card.json`, `MOCK_MODEL_CARD`, `advisor.ts`, `heat-responder.ts`, and `walkthrough/resolver.ts`.
- Nulled fake SCADA `R²` and `rmse_kw` in `public/data/priority/solar_model_card.json`.
- Labelled `v1` heat, green-loss, and solar artifacts explicitly as `"synthetic_prototype_unvalidated"` (`is_validated: false`) across model cards, UI (`HeatPriorityScreen`, `HeatPlannerPage`, `MethodPage`, `GreenLossPage`, `SolarSimulatorPage`), PDF (`generate-zone-dossier-pdf.ts`), and AI responders.
- Switched `SolarSimulatorPage.tsx` to use documented IEC 61215 crystalline-Si datasheet temperature coefficient (`-0.380 %/°C`) with coupling factor sensitivity range `[0.2, 0.8]` instead of hardcoded `±15%` error bars.

---

## 3. Versioned v2 Real-Data Model (`scripts/pipeline/train_model_v2.py`)
- **Feature Flag & Rollback**: `URJASETU_HEAT_MODEL_VERSION` in `src/server/priority/loader.ts` switches atomically between `public/data/priority/v2/` (`v2`) and `public/data/priority/` (`v1`).
- **Training Sample & Target**: `350,287` clear terrestrial `100 m` pixels (matching Landsat TIRS native thermal spacing; avoiding 30 m pseudo-replication) across **5 real dates & 2 seasons**:
  - **Train/CV Pool (`275,174` rows)**: `2022-04-03` (pre-monsoon), `2023-04-22` (pre-monsoon), `2023-12-10` (winter), `2024-04-08` (pre-monsoon).
  - **Strictly Unseen Future Test (`75,113` rows)**: `2025-04-27` (`LC09_L2SP_147047_20250427_02_T1` paired with next-day `2025-04-28` Sentinel-2C).
  - **Target**: Scene-relative LST anomaly (`lst_anomaly_c = lst_c - scene_median_lst_c`), preventing date weather from masquerading as land-cover effect.
- **9 Non-Thermal Features**: `ndvi`, `ndbi`, `ndwi`, `albedo`, `built_frac`, `tree_frac`, `elevation`, `slope`, `dist_to_water_m`. Zero monotone clamps were enforced during training.

### Model Comparison Results (`public/data/priority/v2/model_card.json`)

| Model | 1km Spatial CV RMSE / R² | 2km Spatial CV RMSE / R² | 3km Spatial CV RMSE / R² | Unseen 2025-04-27 Test RMSE | Unseen Test MAE | Unseen Test R² | Unseen Test Bias |
|---|---|---|---|---|---|---|---|
| `mean_baseline` | 3.539 °C / -0.001 | 3.544 °C / -0.004 | 3.553 °C / -0.009 | 3.672 °C | 3.007 °C | -0.000 | +0.077 °C |
| `linear_ols` | 2.373 °C / 0.550 | 2.375 °C / 0.549 | 2.392 °C / 0.543 | 2.295 °C | 1.808 °C | 0.609 | +0.083 °C |
| `ridge_l2` | 2.373 °C / 0.550 | 2.375 °C / 0.549 | 2.392 °C / 0.543 | 2.295 °C | 1.808 °C | 0.609 | +0.083 °C |
| `gam_spline` | 2.261 °C / 0.592 | 2.267 °C / 0.589 | 2.286 °C / 0.583 | 2.171 °C | 1.694 °C | 0.650 | +0.152 °C |
| `random_forest` | 2.155 °C / 0.629 | 2.183 °C / 0.619 | 2.216 °C / 0.608 | 2.159 °C | 1.691 °C | 0.654 | +0.076 °C |
| `extra_trees` | 2.164 °C / 0.626 | 2.183 °C / 0.619 | 2.208 °C / 0.611 | 2.136 °C | 1.672 °C | 0.661 | +0.078 °C |
| **`hist_gbm` (Selected)** | **2.068 °C / 0.658** | **2.104 °C / 0.646** | **2.151 °C / 0.630** | **2.104 °C** | **1.655 °C** | **0.672** | **+0.089 °C** |
| `lightgbm` | 2.083 °C / 0.653 | 2.112 °C / 0.643 | 2.149 °C / 0.631 | 2.101 °C | 1.653 °C | 0.672 | +0.069 °C |

- **Simplicity Selection**: Pre-registered rule picked the simplest candidate within `0.03 °C` of best 2km CV RMSE (`hist_gbm`, practically tied with `lightgbm` within `0.008 °C` CV and `0.003 °C` Test RMSE).
- **SHAP Feature Attributions (LightGBM `pred_contrib=True` on unseen test)**:
  1. `tree_frac`: `0.980 °C`
  2. `ndbi`: `0.900 °C`
  3. `built_frac`: `0.604 °C`
  4. `ndvi`: `0.583 °C`
  5. `slope`: `0.409 °C`
  6. `elevation`: `0.262 °C`
  7. `albedo`: `0.206 °C`
  8. `ndwi`: `0.200 °C`
  9. `dist_to_water_m`: `0.120 °C`
- **Conformal Uncertainty & Counterfactual Bounds**:
  - 2km OOF 80% conformal residual bounds: `[-2.578, +2.655] °C`.
  - Counterfactual evaluation adjusts ONLY WorldCover greenable area (`greenable_ha`), caps `ndvi_cf` at the P90 NDVI observed within the same `built_frac` stratum (`max 0.55`), adjusts `ndbi`/`ndwi`/`albedo` via 15-NN matched cells, and excludes `1,587` OOD dense/non-greenable cells (`19.1%`). Mean observational LST delta across `6,687` evaluated cells = `1.76 °C` (down from v1's impossible `16.7 °C` max / `5.79 °C` claim), with `91.8%` negative unconstrained response.
  - **Top-10 Priority Ranking Shift (v1 -> v2)**: Only `3 / 10` of v1's top-10 highest-burden cells remain in v2's top-10 (`7` changed when replacing synthetic built-density formulas with real ESA WorldCover & multi-year Landsat thermal medians).
  - **Parity Verified**: `tests/unit/v2-pipeline-parity.test.ts` proves exact training/serving parity (`75,113` rows, `0` NaNs, `RMSE = 2.1038 °C`).
