#!/usr/bin/env python3
"""
UrjaSetu v2 Real Sentinel-2 Vegetation Change Pipeline (scripts/pipeline/green_loss_v2.py)

Compares season-matched pre-monsoon Sentinel-2 L2A composites across Pune:
  - Baseline: Apr 2019 (Processing Baseline 02.12, zero DN offset)
  - Current:  Apr 2025 (Processing Baseline 05.11, -1000 DN BOA offset harmonized!)

Applies common SCL cloud/shadow/water mask across both periods (valid land classes 4, 5, 7),
flags persistent NDVI drop + NDBI rise as "vegetation change flagged for review" (NEVER
permanent loss without field/human validation), and exports a 40-cell stratified
human-review CSV (data/pipeline_output/v2/green_loss_review_sample.csv).

Precision/recall are NOT computed until human labels are supplied.
"""

import os
import csv
import json
import argparse
from datetime import datetime, timezone
from typing import Dict, List, Any

import numpy as np
import pystac_client
import planetary_computer
from rasterio.warp import Resampling

from scripts.pipeline.build_dataset_v2 import (
    PC_STAC_URL,
    HEIGHT,
    WIDTH,
    reproject_cog_to_grid,
    find_item_exact_or_window,
    s2_baseline_offset,
    lnglat_to_utm_rowcol,
)

BASELINE_ITEMS = [
    "S2A_MSIL2A_20190420T052651_R105_T43QCA_20201105T115402",
    "S2B_MSIL2A_20190425T052649_R105_T43QCA_20201105T181919",
]

CURRENT_ITEMS = [
    "S2C_MSIL2A_20250428T052711_R105_T43QCA_20250428T103005",
    "S2A_MSIL2A_20250420T052651_R105_T43QCA_20250420T084438",
]


def load_harmonized_composite(cat, item_ids: List[str], fallback_dt: str):
    ndvi_list, ndbi_list, meta_list = [], [], []
    for iid in item_ids:
        item = find_item_exact_or_window(cat, "sentinel-2-l2a", iid, fallback_dt=fallback_dt)
        offset = s2_baseline_offset(item)

        def read_ref(band: str) -> np.ndarray:
            dn = reproject_cog_to_grid(item.assets[band].href, Resampling.average, np.float32, np.nan)
            r = np.clip((dn + offset) / 10000.0, 0.0, 1.0)
            r[~np.isfinite(dn) | (dn <= 0)] = np.nan
            return r

        b04 = read_ref("B04")
        b08 = read_ref("B08")
        b11 = read_ref("B11")
        scl = reproject_cog_to_grid(item.assets["SCL"].href, Resampling.nearest, np.float32, 0.0).astype(np.uint8)
        valid = np.isin(scl, [4, 5, 7])  # clear terrestrial land only (excludes cloud/shadow/water)

        ndvi = np.where(valid & ((b08 + b04) > 1e-4), (b08 - b04) / np.maximum(1e-4, b08 + b04), np.nan)
        ndbi = np.where(valid & ((b11 + b08) > 1e-4), (b11 - b08) / np.maximum(1e-4, b11 + b08), np.nan)
        ndvi_list.append(ndvi)
        ndbi_list.append(ndbi)
        meta_list.append({
            "id": item.id,
            "datetime": item.properties.get("datetime"),
            "processing_baseline": item.properties.get("s2:processing_baseline"),
            "dn_offset_applied": offset,
            "cloud_cover_pct": item.properties.get("eo:cloud_cover"),
        })

    ndvi_med = np.nanmedian(np.stack(ndvi_list, axis=0), axis=0)
    ndbi_med = np.nanmedian(np.stack(ndbi_list, axis=0), axis=0)
    return ndvi_med, ndbi_med, meta_list


def main():
    parser = argparse.ArgumentParser(description="Build v2 real Sentinel-2 vegetation change dataset")
    parser.add_argument("--cells-v2", default="public/data/priority/v2/cells.json")
    parser.add_argument("--public-out", default="public/data/priority/v2/green_loss.json")
    parser.add_argument("--review-csv", default="data/pipeline_output/v2/green_loss_review_sample.csv")
    parser.add_argument("--ndvi-drop", type=float, default=0.15)
    parser.add_argument("--ndbi-rise", type=float, default=0.05)
    args = parser.parse_args()

    os.makedirs(os.path.dirname(args.public_out), exist_ok=True)
    os.makedirs(os.path.dirname(args.review_csv), exist_ok=True)

    cat = pystac_client.Client.open(PC_STAC_URL, modifier=planetary_computer.sign_inplace)
    print("[Green Loss v2] Extracting harmonized 2019 pre-monsoon Sentinel-2 composite...")
    ndvi_2019, ndbi_2019, meta_2019 = load_harmonized_composite(cat, BASELINE_ITEMS, "2019-04-15/2019-05-05")
    print("[Green Loss v2] Extracting harmonized 2025 pre-monsoon Sentinel-2 composite...")
    ndvi_2025, ndbi_2025, meta_2025 = load_harmonized_composite(cat, CURRENT_ITEMS, "2025-04-15/2025-05-05")

    with open(args.cells_v2, "r", encoding="utf-8") as f:
        cells = json.load(f)

    out_cells = []
    ward_agg: Dict[str, Dict[str, Any]] = {}
    flagged_count = 0
    flagged_area_ha = 0.0
    evaluated_count = 0

    for cell in cells:
        cid = cell["id"]
        lng, lat = cell["centroid"]
        ward = cell.get("ward") or "Unknown"
        r0, c0 = lnglat_to_utm_rowcol(lng, lat)
        r_lo, r_hi = max(0, r0 - 1), min(HEIGHT, r0 + 2)
        c_lo, c_hi = max(0, c0 - 1), min(WIDTH, c0 + 2)

        sub_n19 = ndvi_2019[r_lo:r_hi, c_lo:c_hi]
        sub_n25 = ndvi_2025[r_lo:r_hi, c_lo:c_hi]
        sub_b19 = ndbi_2019[r_lo:r_hi, c_lo:c_hi]
        sub_b25 = ndbi_2025[r_lo:r_hi, c_lo:c_hi]

        common_valid = np.isfinite(sub_n19) & np.isfinite(sub_n25) & np.isfinite(sub_b19) & np.isfinite(sub_b25)
        n_valid = int(np.sum(common_valid))

        if n_valid == 0:
            out_cells.append({
                "id": cid,
                "centroid": [lng, lat],
                "ward": ward,
                "ndvi_2019": None,
                "ndvi_2026": None,
                "delta_ndvi": None,
                "ndbi_2019": None,
                "ndbi_2026": None,
                "delta_ndbi": None,
                "is_loss": False,
                "loss_area_ha": 0.0,
                "extra_heat_mean": None,
                "extra_heat_p10": None,
                "extra_heat_p90": None,
                "population": cell.get("population"),
                "burden": cell.get("burden"),
            })
            continue

        evaluated_count += 1
        v_n19 = float(np.mean(sub_n19[common_valid]))
        v_n25 = float(np.mean(sub_n25[common_valid]))
        v_b19 = float(np.mean(sub_b19[common_valid]))
        v_b25 = float(np.mean(sub_b25[common_valid]))
        d_ndvi = v_n25 - v_n19
        d_ndbi = v_b25 - v_b19

        # Pixel-level count inside 3x3 common valid window that satisfy drop criteria
        px_flag = (sub_n19[common_valid] >= 0.25) & ((sub_n25[common_valid] - sub_n19[common_valid]) <= -args.ndvi_drop) & ((sub_b25[common_valid] - sub_b19[common_valid]) >= args.ndbi_rise)
        frac_flagged = float(np.mean(px_flag))
        is_flagged = bool(frac_flagged >= 0.35 or (v_n19 >= 0.25 and d_ndvi <= -args.ndvi_drop and d_ndbi >= args.ndbi_rise))
        change_area_ha = round(6.25 * frac_flagged, 2) if is_flagged else 0.0

        if is_flagged:
            flagged_count += 1
            flagged_area_ha += change_area_ha

        w_entry = ward_agg.setdefault(ward, {
            "ward": ward,
            "total_cells": 0,
            "loss_cells_count": 0,
            "loss_area_ha": 0.0,
            "affected_population": 0,
        })
        w_entry["total_cells"] += 1
        if is_flagged:
            w_entry["loss_cells_count"] += 1
            w_entry["loss_area_ha"] = round(w_entry["loss_area_ha"] + change_area_ha, 2)
            w_entry["affected_population"] += int(cell.get("population") or 0)

        out_cells.append({
            "id": cid,
            "centroid": [lng, lat],
            "ward": ward,
            "ndvi_2019": round(v_n19, 3),
            "ndvi_2026": round(v_n25, 3),  # schema key kept for API backward compatibility; actual comparison year is 2025
            "delta_ndvi": round(d_ndvi, 3),
            "ndbi_2019": round(v_b19, 3),
            "ndbi_2026": round(v_b25, 3),
            "delta_ndbi": round(d_ndbi, 3),
            "is_loss": is_flagged,
            "loss_area_ha": change_area_ha,
            "extra_heat_mean": None,
            "extra_heat_p10": None,
            "extra_heat_p90": None,
            "population": cell.get("population"),
            "burden": cell.get("burden"),
        })

    # Export stratified 40-cell sample for human validation review (NO self-labelling!)
    flagged_sorted = sorted([c for c in out_cells if c["is_loss"]], key=lambda x: x["delta_ndvi"])
    stable_pool = [c for c in out_cells if not c["is_loss"] and c["delta_ndvi"] is not None]
    review_sample = (flagged_sorted[:25] + stable_pool[:: max(1, len(stable_pool) // 15)][:15])[:40]
    with open(args.review_csv, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=[
            "cell_id", "ward", "lng", "lat", "ndvi_2019", "ndvi_2025", "delta_ndvi", "delta_ndbi",
            "algorithm_flag_vegetation_change", "human_label_pending"
        ])
        writer.writeheader()
        for r in review_sample:
            writer.writerow({
                "cell_id": r["id"],
                "ward": r["ward"],
                "lng": r["centroid"][0],
                "lat": r["centroid"][1],
                "ndvi_2019": r["ndvi_2019"],
                "ndvi_2025": r["ndvi_2026"],
                "delta_ndvi": r["delta_ndvi"],
                "delta_ndbi": r["delta_ndbi"],
                "algorithm_flag_vegetation_change": r["is_loss"],
                "human_label_pending": "",
            })

    dataset = {
        "metadata": {
            "title": "UrjaSetu v2 Real Sentinel-2 Vegetation Change (Flagged for Review)",
            "version": "2.0.0",
            "prototype_status": "real_imagery_pending_human_labels",
            "is_validated": False,
            "seasons": {
                "baseline_season": "Apr 2019 (Sentinel-2 L2A, Processing Baseline 02.12, offset 0)",
                "current_season": "Apr 2025 (Sentinel-2 L2A, Processing Baseline 05.11, -1000 DN offset harmonized)",
            },
            "thresholds": {
                "ndvi_drop_threshold": args.ndvi_drop,
                "ndbi_rise_required": args.ndbi_rise,
                "baseline_ndvi_min": 0.25,
            },
            "total_loss_area_ha": round(flagged_area_ha, 2),
            "total_loss_cells": flagged_count,
            "total_cells_evaluated": evaluated_count,
            "precision_recall_status": "Pending human review on 40 sampled cells in green_loss_review_sample.csv",
            "created_at": datetime.now(timezone.utc).isoformat(),
        },
        "scene_manifest": {
            "baseline_2019": meta_2019,
            "current_2025": meta_2025,
        },
        "cells": out_cells,
        "ward_aggregates": sorted(ward_agg.values(), key=lambda x: -x["loss_area_ha"]),
    }

    with open(args.public_out, "w", encoding="utf-8") as f:
        json.dump(dataset, f, indent=2)
    print(f"DONE: Green Loss v2 flagged {flagged_count} cells ({round(flagged_area_ha, 2)} ha) -> {args.public_out}")
    print(f"DONE: Review sample exported to {args.review_csv}")


if __name__ == "__main__":
    main()
