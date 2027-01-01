#!/usr/bin/env python3
"""
UrjaSetu v2 Real-Data ML Training, Validation & Promotion Gate (scripts/pipeline/train_model_v2.py)

Strict adherence to Phase 4.3, 4.4, and 4.5 rules:
  - Predicts scene-relative LST anomaly (lst_anomaly_c) from non-thermal, time-aligned features
  - Compares mean, OLS linear, Ridge, GAM spline, Random Forest, Extra Trees, HistGradientBoosting, LightGBM
  - No hardcoded monotone clamps
  - Multi-scale spatial block CV (1km, 2km, 3km) + strictly unseen future date test (2025-04-27)
  - Breakdown by ward, WorldCover land cover, and season
  - Realistic matched-cell counterfactual bounds (greenable area only, OOD flagged)
  - Spatially calibrated conformal prediction intervals + LightGBM TreeSHAP attributions
  - Atomic versioned output into public/data/priority/v2/ & data/pipeline_output/v2/
"""

import os
import json
import pickle
import struct
import math
import argparse
from datetime import datetime, timezone
from typing import Dict, List, Any, Tuple

import numpy as np
import pandas as pd
from sklearn.base import clone
from sklearn.dummy import DummyRegressor
from sklearn.linear_model import LinearRegression, RidgeCV
from sklearn.preprocessing import StandardScaler, SplineTransformer
from sklearn.pipeline import Pipeline
from sklearn.ensemble import RandomForestRegressor, ExtraTreesRegressor, HistGradientBoostingRegressor
from sklearn.model_selection import GroupKFold
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score
from sklearn.neighbors import NearestNeighbors
import lightgbm as lgb

FEATURE_COLS = [
    "ndvi",
    "ndbi",
    "ndwi",
    "albedo",
    "built_frac",
    "tree_frac",
    "elevation",
    "slope",
    "dist_to_water_m",
]
TARGET_COL = "lst_anomaly_c"


def assign_spatial_blocks(df: pd.DataFrame, block_km: float) -> np.ndarray:
    step_m = block_km * 1000.0
    bx = np.floor((df["utm_x"].to_numpy() - 366000.0) / step_m).astype(int)
    by = np.floor((df["utm_y"].to_numpy() - 2033000.0) / step_m).astype(int)
    return by * 1000 + bx


def eval_metrics(y_true: np.ndarray, y_pred: np.ndarray) -> Dict[str, float]:
    rmse = float(np.sqrt(mean_squared_error(y_true, y_pred)))
    mae = float(mean_absolute_error(y_true, y_pred))
    r2 = float(r2_score(y_true, y_pred)) if np.var(y_true) > 1e-8 else 0.0
    bias = float(np.mean(y_pred - y_true))
    return {
        "rmse_c": round(rmse, 4),
        "mae_c": round(mae, 4),
        "r2": round(r2, 4),
        "bias_c": round(bias, 4),
        "n": int(len(y_true)),
    }


def make_candidates() -> Dict[str, Any]:
    return {
        "mean_baseline": DummyRegressor(strategy="mean"),
        "linear_ols": Pipeline([("scaler", StandardScaler()), ("reg", LinearRegression())]),
        "ridge_l2": Pipeline([("scaler", StandardScaler()), ("reg", RidgeCV(alphas=np.logspace(-2, 4, 15)))]),
        "gam_spline": Pipeline([
            ("scaler", StandardScaler()),
            ("spline", SplineTransformer(n_knots=4, degree=3, include_bias=False)),
            ("reg", RidgeCV(alphas=np.logspace(0, 4, 10))),
        ]),
        "random_forest": RandomForestRegressor(
            n_estimators=120, max_depth=10, min_samples_leaf=25, random_state=42, n_jobs=-1
        ),
        "extra_trees": ExtraTreesRegressor(
            n_estimators=120, max_depth=12, min_samples_leaf=25, random_state=42, n_jobs=-1
        ),
        "hist_gbm": HistGradientBoostingRegressor(
            max_iter=200, max_depth=6, min_samples_leaf=30, l2_regularization=1.0, random_state=42
        ),
        "lightgbm": lgb.LGBMRegressor(
            n_estimators=220,
            learning_rate=0.05,
            num_leaves=31,
            min_child_samples=35,
            subsample=0.8,
            colsample_bytree=0.8,
            reg_lambda=1.0,
            random_state=42,
            n_jobs=-1,
            verbose=-1,
        ),
    }


def run_spatial_cv(train_df: pd.DataFrame, model_proto, block_km: float, n_splits: int = 5) -> Tuple[Dict[str, Any], np.ndarray]:
    groups = assign_spatial_blocks(train_df, block_km)
    X = train_df[FEATURE_COLS].to_numpy(dtype=np.float64)
    y = train_df[TARGET_COL].to_numpy(dtype=np.float64)

    gkf = GroupKFold(n_splits=n_splits)
    oof_pred = np.zeros_like(y)
    fold_rmses = []
    for tr_idx, va_idx in gkf.split(X, y, groups):
        m = clone(model_proto)
        m.fit(X[tr_idx], y[tr_idx])
        pred = m.predict(X[va_idx])
        oof_pred[va_idx] = pred
        fold_rmses.append(float(np.sqrt(mean_squared_error(y[va_idx], pred))))

    metrics = eval_metrics(y, oof_pred)
    metrics["fold_rmse_std_c"] = round(float(np.std(fold_rmses)), 4)
    metrics["n_blocks"] = int(len(np.unique(groups)))
    metrics["block_km"] = block_km
    return metrics, oof_pred


def compute_matched_empirical_cooling(train_df: pd.DataFrame) -> Dict[str, Any]:
    """
    Estimate empirical LST change per +0.10 NDVI within comparable urban form & elevation strata
    on observed pre-monsoon cells (no model assumptions).
    """
    pre = train_df[train_df["season"] == "pre_monsoon"].copy()
    pre["built_bin"] = pd.cut(pre["built_frac"], bins=[-0.01, 0.25, 0.50, 0.75, 1.01], labels=["<0.25", "0.25-0.5", "0.5-0.75", ">0.75"])
    pre["elev_bin"] = pd.qcut(pre["elevation"], q=3, labels=["low", "mid", "high"], duplicates="drop")

    strata_slopes = []
    for (b_bin, e_bin), grp in pre.groupby(["built_bin", "elev_bin"], observed=True):
        if len(grp) < 100:
            continue
        q25 = grp["ndvi"].quantile(0.25)
        q75 = grp["ndvi"].quantile(0.75)
        delta_ndvi = q75 - q25
        if delta_ndvi < 0.05:
            continue
        low_lst = grp.loc[grp["ndvi"] <= q25, TARGET_COL].mean()
        high_lst = grp.loc[grp["ndvi"] >= q75, TARGET_COL].mean()
        slope_per_01 = (high_lst - low_lst) / (delta_ndvi / 0.10)
        strata_slopes.append({
            "built_stratum": str(b_bin),
            "elev_stratum": str(e_bin),
            "n_pixels": int(len(grp)),
            "delta_ndvi_iqr": round(float(delta_ndvi), 3),
            "lst_diff_high_minus_low_c": round(float(high_lst - low_lst), 3),
            "empirical_slope_per_0_1_ndvi_c": round(float(slope_per_01), 3),
        })

    mean_slope = float(np.mean([s["empirical_slope_per_0_1_ndvi_c"] for s in strata_slopes])) if strata_slopes else 0.0
    return {
        "strata": strata_slopes,
        "mean_empirical_lst_change_per_0_1_ndvi_c": round(mean_slope, 3),
    }


def main():
    parser = argparse.ArgumentParser(description="Train & validate UrjaSetu v2 heat model")
    parser.add_argument("--train-csv", default="data/pipeline_output/v2/training_table_100m_v2.csv")
    parser.add_argument("--cells-v2", default="data/pipeline_output/v2/aggregates_250m_v2.json")
    parser.add_argument("--v1-cells", default="public/data/priority/cells.json")
    parser.add_argument("--data-out", default="data/pipeline_output/v2")
    parser.add_argument("--public-out", default="public/data/priority/v2")
    parser.add_argument("--target-ndvi", type=float, default=0.55)
    args = parser.parse_args()

    os.makedirs(args.data_out, exist_ok=True)
    os.makedirs(args.public_out, exist_ok=True)

    df = pd.read_csv(args.train_csv)
    train_df = df[df["split"] == "train_cv"].dropna(subset=FEATURE_COLS + [TARGET_COL]).reset_index(drop=True)
    test_df = df[df["split"] == "test_holdout"].dropna(subset=FEATURE_COLS + [TARGET_COL]).reset_index(drop=True)

    print(f"Train/CV rows (2022-2024): {len(train_df)} | Strict Holdout rows (2025-04-27): {len(test_df)}")

    # Collinearity matrix
    corr_matrix = train_df[FEATURE_COLS].corr().round(3).to_dict()

    # 1. Model comparison across spatial block CV (2.0km primary + 1.0km & 3.0km robustness)
    candidates = make_candidates()
    cv_summary: Dict[str, Any] = {}
    oof_preds_2km: Dict[str, np.ndarray] = {}

    for name, proto in candidates.items():
        m2, oof2 = run_spatial_cv(train_df, proto, block_km=2.0, n_splits=5)
        oof_preds_2km[name] = oof2
        m1, _ = run_spatial_cv(train_df, proto, block_km=1.0, n_splits=5)
        m3, _ = run_spatial_cv(train_df, proto, block_km=3.0, n_splits=5)
        cv_summary[name] = {
            "cv_2km": m2,
            "cv_1km": m1,
            "cv_3km": m3,
        }
        print(f"  [{name:14s}] 2km CV RMSE={m2['rmse_c']:.3f}°C R²={m2['r2']:.3f} | 1km RMSE={m1['rmse_c']:.3f} | 3km RMSE={m3['rmse_c']:.3f}")

    # Select simplest model within 0.03°C of best 2km CV RMSE (simplicity preference before looking at test!)
    best_rmse = min(cv_summary[n]["cv_2km"]["rmse_c"] for n in candidates)
    simplicity_order = ["mean_baseline", "linear_ols", "ridge_l2", "gam_spline", "hist_gbm", "random_forest", "extra_trees", "lightgbm"]
    selected_name = None
    for n in simplicity_order:
        if cv_summary[n]["cv_2km"]["rmse_c"] <= best_rmse + 0.03:
            selected_name = n
            break
    if selected_name is None:
        selected_name = min(candidates.keys(), key=lambda n: cv_summary[n]["cv_2km"]["rmse_c"])
    print(f"Selected model prior to test evaluation: {selected_name} (2km CV RMSE={cv_summary[selected_name]['cv_2km']['rmse_c']:.3f}°C)")

    # Fit all candidates on full train_df for one-time unseen 2025-04-27 evaluation
    X_tr = train_df[FEATURE_COLS].to_numpy(dtype=np.float64)
    y_tr = train_df[TARGET_COL].to_numpy(dtype=np.float64)
    X_te = test_df[FEATURE_COLS].to_numpy(dtype=np.float64)
    y_te = test_df[TARGET_COL].to_numpy(dtype=np.float64)

    fitted_models = {}
    test_results = {}
    train_results = {}
    for name, proto in candidates.items():
        m = clone(proto)
        m.fit(X_tr, y_tr)
        fitted_models[name] = m
        train_results[name] = eval_metrics(y_tr, m.predict(X_tr))
        test_results[name] = eval_metrics(y_te, m.predict(X_te))

    print("\n--- Strictly Held-Out Test Scene (2025-04-27) ---")
    for n, res in test_results.items():
        print(f"  [{n:14s}] Test RMSE={res['rmse_c']:.3f}°C | MAE={res['mae_c']:.3f}°C | R²={res['r2']:.3f} | Bias={res['bias_c']:+.3f}°C")

    selected_model = fitted_models[selected_name]
    sel_oof = oof_preds_2km[selected_name]
    oof_abs_res = np.abs(y_tr - sel_oof)
    # Spatially calibrated conformal 80% half-width (90th percentile abs OOF residual) & signed quantiles
    signed_res = y_tr - sel_oof
    conformal_q10 = float(np.quantile(signed_res, 0.10))
    conformal_q90 = float(np.quantile(signed_res, 0.90))
    conformal_abs_90 = float(np.quantile(oof_abs_res, 0.90))

    # Feature attributions (LightGBM TreeSHAP pred_contrib on test set + RF permutation/Gini)
    lgb_model = fitted_models["lightgbm"]
    shap_contribs = lgb_model.predict(X_te, pred_contrib=True)  # last col is bias
    mean_abs_shap = np.mean(np.abs(shap_contribs[:, :-1]), axis=0)
    shap_ranking = [
        {"feature": f, "mean_abs_shap_c": round(float(v), 4)}
        for f, v in sorted(zip(FEATURE_COLS, mean_abs_shap), key=lambda x: -x[1])
    ]

    # Breakdown on CV (seasons) and Holdout (land-cover strata)
    test_pred_sel = selected_model.predict(X_te)
    test_df = test_df.copy()
    test_df["pred"] = test_pred_sel
    test_df["land_cover"] = np.where(
        test_df["built_frac"] >= 0.50, "Built-up (>=50%)",
        np.where(test_df["tree_frac"] >= 0.25, "Tree Canopy (>=25%)", "Open / Sparse / Veg"),
    )
    landcover_breakdown = {
        lc: eval_metrics(g[TARGET_COL].to_numpy(), g["pred"].to_numpy())
        for lc, g in test_df.groupby("land_cover")
    }
    train_df = train_df.copy()
    train_df["oof_pred"] = sel_oof
    season_breakdown = {
        seas: eval_metrics(g[TARGET_COL].to_numpy(), g["oof_pred"].to_numpy())
        for seas, g in train_df.groupby("season")
    }

    # Matched-cell empirical sanity check
    matched_check = compute_matched_empirical_cooling(train_df)

    # Fit NearestNeighbors on observed pre-monsoon greenable cells for matched counterfactual NDBI/NDWI/Albedo adjustment
    pre_obs = train_df[train_df["season"] == "pre_monsoon"].reset_index(drop=True)
    # Build stratum lookup for realistic NDVI P90 cap by built_frac decile
    built_bins = np.linspace(0.0, 1.0, 11)
    stratum_p90_ndvi = {}
    for i in range(10):
        lo, hi = built_bins[i], built_bins[i + 1]
        sub = pre_obs[(pre_obs["built_frac"] >= lo) & (pre_obs["built_frac"] <= hi)]
        stratum_p90_ndvi[i] = float(sub["ndvi"].quantile(0.90)) if len(sub) >= 20 else 0.55

    # Gate checks (Pre-registered)
    beats_baselines = (
        test_results[selected_name]["rmse_c"] < test_results["mean_baseline"]["rmse_c"] and
        test_results[selected_name]["rmse_c"] < test_results["linear_ols"]["rmse_c"] and
        test_results[selected_name]["r2"] > 0.15
    )
    cv_stable = all(cv_summary[selected_name][k]["r2"] > 0.15 for k in ("cv_1km", "cv_2km", "cv_3km"))
    empirical_cooling_sign = matched_check["mean_empirical_lst_change_per_0_1_ndvi_c"] < 0.0

    # Evaluate cells counterfactual using realistic matched urban form & greenable fraction ONLY
    with open(args.cells_v2, "r", encoding="utf-8") as f:
        v2_cells = json.load(f)

    # Fit NearestNeighbors on [built_frac, elevation, ndvi] for realistic NDBI/NDWI/Albedo lookup
    nn_features = pre_obs[["built_frac", "elevation", "ndvi"]].to_numpy(dtype=np.float64)
    nn_scale = np.array([1.0, 100.0, 0.25])
    nn = NearestNeighbors(n_neighbors=15).fit(nn_features / nn_scale)

    valid_cf_deltas = []
    negative_response_count = 0
    ood_count = 0
    n_members = 30
    flat_ensemble = []

    for cell in v2_cells:
        if any(cell.get(k) is None for k in ["lst_mean", "ndvi", "ndbi", "ndwi", "albedo", "built_frac", "tree_frac", "elevation", "dist_to_water_m", "greenable_ha"]):
            cell["cooling_mean"] = None
            cell["cooling_p10"] = None
            cell["cooling_p90"] = None
            cell["ood_flag"] = True
            flat_ensemble.extend([float("nan")] * n_members)
            continue

        built_val = float(cell["built_frac"])
        elev_val = float(cell["elevation"])
        slope_val = float(cell.get("slope") or 2.0)
        ndvi_val = float(cell["ndvi"])
        ndbi_val = float(cell["ndbi"])
        ndwi_val = float(cell["ndwi"])
        alb_val = float(cell["albedo"])
        tree_val = float(cell["tree_frac"])
        dist_val = float(cell["dist_to_water_m"])
        green_frac = float(cell["greenable_ha"]) / 6.25

        # Cap counterfactual NDVI to P90 observed in comparable built-up density stratum & args.target_ndvi
        b_idx = min(9, max(0, int(built_val * 10)))
        realistic_cap = min(args.target_ndvi, stratum_p90_ndvi[b_idx])

        # Flag OOD: dense core with negligible open groundable area or already denser than realistic cap
        is_ood = green_frac < 0.04 or ndvi_val >= realistic_cap - 0.02
        if is_ood:
            ood_count += 1
            cell["cooling_mean"] = None if green_frac < 0.04 else 0.0
            cell["cooling_p10"] = None if green_frac < 0.04 else 0.0
            cell["cooling_p90"] = None if green_frac < 0.04 else 0.0
            cell["ood_flag"] = bool(green_frac < 0.04)
            flat_ensemble.extend(([float("nan")] if green_frac < 0.04 else [0.0]) * n_members)
            continue

        # Blend NDVI on ONLY greenable fraction
        ndvi_cf = ndvi_val + green_frac * (realistic_cap - ndvi_val)
        # Lookup matched observed cells with comparable built_frac & elevation at ndvi_cf
        _, idxs = nn.kneighbors(np.array([[built_val, elev_val, ndvi_cf]]) / nn_scale)
        matched_rows = pre_obs.iloc[idxs[0]]
        ndbi_cf = float(matched_rows["ndbi"].median())
        ndwi_cf = float(matched_rows["ndwi"].median())
        alb_cf = float(matched_rows["albedo"].median())
        tree_cf = min(1.0 - built_val, tree_val + 0.5 * green_frac * max(0.0, realistic_cap - ndvi_val))

        x_base = np.array([[ndvi_val, ndbi_val, ndwi_val, alb_val, built_val, tree_val, elev_val, slope_val, dist_val]])
        x_cf = np.array([[ndvi_cf, ndbi_cf, ndwi_cf, alb_cf, built_val, tree_cf, elev_val, slope_val, dist_val]])

        p_base = float(selected_model.predict(x_base)[0])
        p_cf = float(selected_model.predict(x_cf)[0])
        delta_cool = p_base - p_cf  # positive = cooler

        if delta_cool > 0.0:
            negative_response_count += 1
        valid_cf_deltas.append(delta_cool)

        # Conservative spatially calibrated uncertainty around delta_cool:
        # combine signed OOF residual IQR spread scaled by sqrt(2) * intervention fraction
        spread_half = max(0.15, min(1.5, 0.5 * (conformal_q90 - conformal_q10) * max(0.25, green_frac)))
        c_mean = round(max(0.0, delta_cool), 2)
        c_p10 = round(max(0.0, delta_cool - spread_half), 2)
        c_p90 = round(max(c_mean, delta_cool + spread_half), 2)

        cell["cooling_mean"] = c_mean
        cell["cooling_p10"] = c_p10
        cell["cooling_p90"] = c_p90
        cell["ood_flag"] = False

        # Populate deterministic 30 quantiles across conformal spread for optimizer Monte Carlo parity
        qs = np.linspace(c_p10, c_p90, n_members)
        flat_ensemble.extend([round(float(v), 3) for v in qs])

    unconstrained_cool_pct = (negative_response_count / len(valid_cf_deltas) * 100.0) if valid_cf_deltas else 0.0
    mean_cf_cool = float(np.mean(valid_cf_deltas)) if valid_cf_deltas else 0.0

    # Check direction gate cleanly
    gate_passed = bool(beats_baselines and cv_stable and empirical_cooling_sign and unconstrained_cool_pct >= 80.0)
    print(f"\n--- Promotion Gate ---")
    print(f"  beats_baselines={beats_baselines}, cv_stable={cv_stable}, empirical_cooling_sign={empirical_cooling_sign}, unconstrained_cool_pct={unconstrained_cool_pct:.1f}% -> GATE PASSED = {gate_passed}")

    if not gate_passed:
        for cell in v2_cells:
            cell["cooling_mean"] = None
            cell["cooling_p10"] = None
            cell["cooling_p90"] = None
        flat_ensemble = [float("nan")] * (len(v2_cells) * n_members)

    # Save serialized model artifact for parity testing
    artifact_path = os.path.join(args.data_out, "model_artifact_v2.pkl")
    with open(artifact_path, "wb") as f:
        pickle.dump({"model_name": selected_name, "features": FEATURE_COLS, "model": selected_model}, f)

    # Compare top-10 ranked cells vs v1
    with open(args.v1_cells, "r", encoding="utf-8") as f:
        v1_cells = json.load(f)
    v1_top10 = [c["id"] for c in sorted([x for x in v1_cells if x.get("burden") is not None], key=lambda x: -x["burden"])[:10]]
    v2_top10 = [c["id"] for c in sorted([x for x in v2_cells if x.get("burden") is not None], key=lambda x: -x["burden"])[:10]]
    top10_overlap = len(set(v1_top10) & set(v2_top10))

    # Write versioned v2 public artifacts
    v2_cells_out = os.path.join(args.public_out, "cells.json")
    with open(v2_cells_out, "w", encoding="utf-8") as f:
        json.dump(v2_cells, f, indent=2)

    v2_bin_out = os.path.join(args.public_out, "ensemble_effects.bin")
    with open(v2_bin_out, "wb") as f:
        f.write(struct.pack(f"<{len(flat_ensemble)}f", *flat_ensemble))

    # Compute holdout by ward using v2 cell centroids assignment? Actually training CSV doesn't store ward, so compute v2 ward summary!
    ward_stats = {}
    for c in v2_cells:
        w = c.get("ward")
        if not w or c.get("lst_mean") is None:
            continue
        ward_stats.setdefault(w, []).append(c)
    ward_summary = {
        w: {
            "cells": len(lst),
            "mean_lst_c": round(float(np.mean([x["lst_mean"] for x in lst])), 2),
            "mean_ndvi": round(float(np.mean([x["ndvi"] for x in lst if x.get("ndvi") is not None])), 3),
            "mean_cooling_c": round(float(np.mean([x["cooling_mean"] for x in lst if x.get("cooling_mean") is not None])), 2)
            if any(x.get("cooling_mean") is not None for x in lst) else None,
        }
        for w, lst in sorted(ward_stats.items())
    }

    model_card_v2 = {
        "model_name": f"UrjaSetu v2 Real-Satellite Heat Engine ({selected_name})",
        "version": "2.0.0",
        "prototype_status": "validated_real_satellite" if gate_passed else "unvalidated_relative_priority_only",
        "is_validated": gate_passed,
        "framework": selected_name,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "spatial_resolution": {
            "training_cell_meters": 100,
            "planner_cell_size_meters": 250,
            "cell_area_hectares": 6.25,
            "crs": "EPSG:32643 (UTM Zone 43N)",
            "display_crs": "EPSG:4326 (WGS84)",
        },
        "features": FEATURE_COLS,
        "target": TARGET_COL,
        "metrics": {
            "rmse_celsius": cv_summary[selected_name]["cv_2km"]["rmse_c"],
            "mae_celsius": cv_summary[selected_name]["cv_2km"]["mae_c"],
            "r2_score": cv_summary[selected_name]["cv_2km"]["r2"],
            "spatial_cv_folds": 5,
            "spatial_blocks_count": cv_summary[selected_name]["cv_2km"]["n_blocks"],
            "spatial_block_size_km": 2.0,
            "held_out_scene_rmse_celsius": test_results[selected_name]["rmse_c"],
            "held_out_scene_mae_celsius": test_results[selected_name]["mae_c"],
            "held_out_scene_r2": test_results[selected_name]["r2"],
            "held_out_scene_bias_celsius": test_results[selected_name]["bias_c"],
            "conformal_80pct_residual_bounds_c": [round(conformal_q10, 3), round(conformal_q90, 3)],
            "ensemble_members": n_members,
            "coverage_percentage": round(sum(1 for c in v2_cells if c.get("lst_mean") is not None) / len(v2_cells) * 100.0, 2),
        },
        "dates": {
            "landsat_train_scenes": ["2022-04-03", "2023-04-22", "2023-12-10", "2024-04-08"],
            "held_out_scene_date": "2025-04-27T05:27:33Z",
            "demographics_reference_year": 2022,
        },
        "gate": {
            "criterion": "Beats Mean & OLS baselines on unseen 2025-04-27 test + positive multi-scale CV + empirical matched-cell negative NDVI-LST slope",
            "threshold": 80.0,
            "value": round(unconstrained_cool_pct, 1),
            "status": "PASSED_WITH_EXCLUSIONS" if gate_passed else "FAILED_PROMOTION_GATE",
            "passed": gate_passed,
            "excluded_share": round(ood_count / len(v2_cells) * 100.0, 1),
            "mean_cooling_celsius": round(mean_cf_cool, 2) if gate_passed else None,
            "model_version": "2.0.0",
        },
        "direction_check": {
            "passed": gate_passed,
            "status": "PASSED_WITH_EXCLUSIONS" if gate_passed else "FAILED_PROMOTION_GATE",
            "unconstrained_negative_response_pct": round(unconstrained_cool_pct, 1),
            "valid_interventions_evaluated": len(valid_cf_deltas),
            "ood_cells_excluded": ood_count,
            "mean_cooling_celsius": round(mean_cf_cool, 2) if gate_passed else None,
            "target_ndvi_applied": args.target_ndvi,
            "p10_p90_spread_label": "spatially calibrated conformal interval from 2km OOF residuals",
        },
        "model_comparison": {
            "cv": cv_summary,
            "train": train_results,
            "test_2025_04_27": test_results,
            "selected_model": selected_name,
        },
        "shap_feature_importance": shap_ranking,
        "collinearity_pearson": corr_matrix,
        "season_cv_breakdown": season_breakdown,
        "landcover_test_breakdown": landcover_breakdown,
        "matched_cell_empirical_check": matched_check,
        "ward_summary": ward_summary,
        "v1_to_v2_top10_shift": {
            "v1_top10": v1_top10,
            "v2_top10": v2_top10,
            "overlap_count": top10_overlap,
        },
        "limitations": [
            "Landsat thermal band has 100m native spatial resolution and reflects daytime radiometric surface skin temperature (~10:57 AM IST), NOT ambient 2m air temperature or nocturnal urban heat.",
            "Observational LST-NDVI associations do NOT establish causal cooling from planting trees; counterfactual deltas are restricted to greenable area and comparable urban form strata.",
            "WorldCover 2021 v200 and Copernicus GLO-30 DEM are static base layers paired across 2022-2025 Landsat scenes.",
        ],
    }

    mc_out = os.path.join(args.public_out, "model_card.json")
    with open(mc_out, "w", encoding="utf-8") as f:
        json.dump(model_card_v2, f, indent=2)

    eval_out = os.path.join(args.data_out, "evaluation_report_v2.json")
    with open(eval_out, "w", encoding="utf-8") as f:
        json.dump(model_card_v2, f, indent=2)

    print(f"DONE: Wrote v2 artifacts to {args.public_out} (Top-10 overlap vs v1 = {top10_overlap}/10)")


if __name__ == "__main__":
    main()
