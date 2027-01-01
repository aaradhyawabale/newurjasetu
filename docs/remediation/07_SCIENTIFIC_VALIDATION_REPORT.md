# 07 Scientific Validation Report

**Date**: 2027-01-01  
**Branch**: `fix/remediation`  

---

## 1. Collinearity & Predictor Audit
From the observed 100 m training table (`275,174` observations across 2022–2024):
- Strong collinearity exists between **`ndvi` and `ndwi`** (`r = -0.934`, because Gao/McFeeters NDWI uses `B03 - B08` vs NDVI `B08 - B04`) and between **`ndvi` and `ndbi`** (`r = -0.681`).
- Tree-based SHAP attributions reflect joint spectral + WorldCover attribution rather than isolated causal effects (`tree_frac` SHAP `0.980 °C`, `ndbi` `0.900 °C`, `built_frac` `0.604 °C`, `ndvi` `0.583 °C`).
- `v2` excludes all thermal-derived predictors and predicts scene-relative LST anomaly (`lst_c - scene_median_lst_c`), ensuring meteorological day temperatures do not leak into land-cover weights.

---

## 2. Season, Land Cover & Spatial-Block Stratification
- **By Season (2 km Spatial Block CV)**:
  - Pre-monsoon (`n = 235,715`): `RMSE = 2.185 °C`, `MAE = 1.715 °C`, `R² = 0.643`, Bias `+0.051 °C`.
  - Winter (`n = 39,459`, `2023-12-10`): `RMSE = 1.534 °C`, `MAE = 1.202 °C`, `R² = 0.682`, Bias `-0.376 °C`.
- **By WorldCover Stratum (Unseen 2025-04-27 Test)**:
  - Built-up (`>= 50%`, `n = 23,054`): `RMSE = 1.750 °C`, `MAE = 1.385 °C`, `R² = 0.519`, Bias `+0.494 °C`.
  - Tree Canopy (`>= 25%`, `n = 14,934`): `RMSE = 2.038 °C`, `MAE = 1.606 °C`, `R² = 0.599`, Bias `-0.046 °C`.
  - Open / Sparse / Veg (`n = 37,125`): `RMSE = 2.320 °C`, `MAE = 1.842 °C`, `R² = 0.461`, Bias `-0.109 °C`.

---

## 3. Matched-Cell Empirical Check & Causal Limits
- Comparing high-NDVI (`>= Q75`) vs low-NDVI (`<= Q25`) observed `100 m` pixels within the **same WorldCover built-up density (`built_frac`) and elevation (`elevation`) strata** across 12 strata confirms consistently negative surface skin temperature slopes averaging **`-3.47 °C` per `+0.10` NDVI IQR** (spanning `-2.35 °C` in dense `>0.75` built-up cores to `-4.57 °C` in `<0.25` open-land strata).
- Consistent with the USGS Landsat Collection 2 Level-2 Surface Temperature product specification (`ST_B10` / `lwir11` native 100 m resolution, multiplicative scale `0.00341802`, additive offset `149.0` K, ~10:57 AM IST clear-sky radiometric skin temperature) and Copernicus Sentinel-2 Processing Baseline 04.00 BOA reflectance specification (`(DN - 1000) / 10000` harmonization post-Jan 25, 2022).
- **Mandatory Scientific Distinctions Preserved**:
  1. **Observational vs Causal**: Adjusting NDVI in a statistical model does NOT prove planting trees causes exact counterfactual °C drops on the ground; irrigation, species, soil moisture, building height/canyon aspect, and anthropogenic heat confound cross-sectional greenness.
  2. **Skin LST vs 2m Air Temperature**: Landsat `lwir11` measures ~10:57 AM IST clear-sky radiometric skin temperature, not nocturnal heat stress or shaded pedestrian air temperature.
  3. **Vegetation Change (`green_loss_v2.py`)**: Spectral NDVI/NDBI change flags (`40` cells, `130.21 ha`) indicate vegetation change flagged for review; precision/recall are withheld until human review of `data/pipeline_output/v2/green_loss_review_sample.csv` is completed.
  4. **Physical Solar Derating (`v2/solar_model_card.json`)**: Replaces synthetic SCADA `R²` claims with documented IEC 61215 c-Si datasheet nominal coefficient (`-0.380 %/°C`) and coupling range `alpha in [0.2, 0.8]`.
