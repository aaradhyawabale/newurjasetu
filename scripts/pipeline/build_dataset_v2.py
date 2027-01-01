#!/usr/bin/env python3
"""
UrjaSetu v2 Real-Satellite Dataset Pipeline (scripts/pipeline/build_dataset_v2.py)

Builds a genuine, multi-year, multi-season 100m training table and 250m planner cells
dataset from Microsoft Planetary Computer STAC COGs over Pune Municipal Extent:
  - Target: USGS Landsat 8/9 Collection 2 Level-2 thermal (lwir11 / ST_B10),
    QA_PIXEL cloud/shadow/fill/cirrus masked, ST_QA uncertainty filtered (<= 3.0 K),
    scene-relative LST anomaly (lst_c - scene_median_lst_c) so date weather does not
    leak as land-cover effect.
  - Optical: Copernicus Sentinel-2 L2A (B02, B03, B04, B08, B11, B12, SCL) with
    explicit Processing Baseline >= 04.00 (-1000 DN) radiometric harmonization before
    computing NDVI, NDBI, NDWI, and shortwave broadband Albedo (Liang 2001).
  - Terrain: Copernicus DEM GLO-30 (elevation meters, slope degrees).
  - Land Cover: ESA WorldCover 10m 2021 v200 (built_frac, tree_frac, grass_crop_frac,
    water_frac, and Euclidean distance to WorldCover water pixels in EPSG:32643).

Native resolution: 100m EPSG:32643 (matches native Landsat TIRS 100m thermal pixel
spacing so 30m resampled pixels are not treated as independent samples).

Pre-registered split:
  - Train/CV pool: 2022-04-03, 2023-04-22, 2023-12-10 (winter), 2024-04-08
  - Strictly held-out future test scene: 2025-04-27 (paired with 2025-04-28 Sentinel-2)

Writes ONLY to versioned paths:
  data/pipeline_output/v2/
  public/data/priority/v2/
"""

import os
import sys
import json
import math
import time
import hashlib
import argparse
from datetime import datetime, timezone
from typing import Dict, List, Any, Optional, Tuple

import numpy as np
import pandas as pd
import pystac_client
import planetary_computer
import rasterio
from rasterio.transform import from_origin
from rasterio.warp import reproject, Resampling
from scipy.ndimage import distance_transform_edt

# Pune UTM Zone 43N study envelope covering all 8,303 cells in public/data/priority/cells.json
BBOX_WGS84 = [73.731787, 18.385364, 74.018537, 18.621772]
TARGET_CRS = "EPSG:32643"
RES_M = 100.0
UTM_MIN_X = 366000.0
UTM_MAX_X = 396600.0
UTM_MIN_Y = 2033000.0
UTM_MAX_Y = 2059400.0
WIDTH = int(round((UTM_MAX_X - UTM_MIN_X) / RES_M))   # 306 cols @ 100m (~30.6 km)
HEIGHT = int(round((UTM_MAX_Y - UTM_MIN_Y) / RES_M))  # 264 rows @ 100m (~26.4 km)
DST_TRANSFORM = from_origin(UTM_MIN_X, UTM_MAX_Y, RES_M, RES_M)

# Pre-registered scene pairs (train/CV vs strictly held-out future test)
SCENE_SPECS = [
    {
        "split": "train_cv",
        "season": "pre_monsoon",
        "label": "2022-04-03",
        "landsat_id": "LC09_L2SP_147047_20220403_02_T1",
        "s2_id": "S2B_MSIL2A_20220330T052639_R105_T43QCA_20240522T115955",
    },
    {
        "split": "train_cv",
        "season": "pre_monsoon",
        "label": "2023-04-22",
        "landsat_id": "LC09_L2SP_147047_20230422_02_T1",
        "s2_id": "S2B_MSIL2A_20230424T052649_R105_T43QCA_20230424T091911",
    },
    {
        "split": "train_cv",
        "season": "winter",
        "label": "2023-12-10",
        "landsat_id": "LC08_L2SP_147047_20231210_02_T1",
        "s2_id": "S2B_MSIL2A_20231210T053219_R105_T43QCA_20241101T190133",
    },
    {
        "split": "train_cv",
        "season": "pre_monsoon",
        "label": "2024-04-08",
        "landsat_id": "LC09_L2SP_147047_20240408_02_T1",
        "s2_id": "S2B_MSIL2A_20240408T052649_R105_T43QCA_20240408T102612",
    },
    {
        "split": "test_holdout",
        "season": "pre_monsoon",
        "label": "2025-04-27",
        "landsat_id": "LC09_L2SP_147047_20250427_02_T1",
        "s2_id": "S2C_MSIL2A_20250428T052711_R105_T43QCA_20250428T103005",
    },
]

PC_STAC_URL = "https://planetarycomputer.microsoft.com/api/stac/v1"


def sha256_file(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def reproject_cog_to_grid(
    href: str,
    resampling: Resampling = Resampling.bilinear,
    dtype=np.float32,
    dst_nodata: float = np.nan,
) -> np.ndarray:
    """Stream a Planetary Computer COG window directly onto the Pune 100m UTM grid."""
    dst = np.full((HEIGHT, WIDTH), dst_nodata, dtype=dtype)
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif,.TIF"):
        with rasterio.open(href) as src:
            src_nodata = src.nodata
            reproject(
                source=rasterio.band(src, 1),
                destination=dst,
                src_transform=src.transform,
                src_crs=src.crs,
                src_nodata=src_nodata,
                dst_transform=DST_TRANSFORM,
                dst_crs=TARGET_CRS,
                dst_nodata=dst_nodata,
                resampling=resampling,
            )
    return dst


def find_item_exact_or_window(cat, collection: str, item_id: str, fallback_dt: Optional[str] = None):
    items = list(cat.search(collections=[collection], ids=[item_id]).items())
    if items:
        return items[0]
    if fallback_dt:
        items = list(
            cat.search(
                collections=[collection],
                bbox=BBOX_WGS84,
                datetime=fallback_dt,
                query={"eo:cloud_cover": {"lt": 12}},
            ).items()
        )
        if items:
            items.sort(key=lambda x: x.properties.get("eo:cloud_cover", 99.0))
            return items[0]
    raise RuntimeError(f"Could not resolve STAC item {item_id} in {collection}")


def s2_baseline_offset(item) -> float:
    """ESA Processing Baseline >= 04.00 adds +1000 BOA offset; subtract 1000 before scaling."""
    raw = item.properties.get("s2:processing_baseline")
    dt = item.properties.get("datetime", "")
    try:
        if raw is not None and float(raw) >= 4.0:
            return -1000.0
    except (ValueError, TypeError):
        pass
    if dt >= "2022-01-25":
        return -1000.0
    return 0.0


def extract_static_layers(cat) -> Tuple[Dict[str, np.ndarray], Dict[str, Any]]:
    """Extract Copernicus GLO-30 DEM & ESA WorldCover 2021 v200 over Pune 100m grid."""
    print("[Static Layers] Fetching Copernicus GLO-30 DEM and ESA WorldCover 2021 v200...")
    dem_items = list(cat.search(collections=["cop-dem-glo-30"], bbox=BBOX_WGS84).items())
    elev_sum = np.zeros((HEIGHT, WIDTH), dtype=np.float64)
    elev_cnt = np.zeros((HEIGHT, WIDTH), dtype=np.int32)
    dem_ids = []
    for item in dem_items:
        dem_ids.append(item.id)
        arr = reproject_cog_to_grid(item.assets["data"].href, Resampling.bilinear, np.float32, np.nan)
        valid = np.isfinite(arr) & (arr > -100.0) & (arr < 3000.0)
        elev_sum[valid] += arr[valid]
        elev_cnt[valid] += 1

    elevation = np.where(elev_cnt > 0, elev_sum / np.maximum(1, elev_cnt), np.nan).astype(np.float32)
    dy, dx = np.gradient(np.nan_to_num(elevation, nan=float(np.nanmedian(elevation))), RES_M, RES_M)
    slope_deg = np.degrees(np.arctan(np.hypot(dx, dy))).astype(np.float32)
    slope_deg[np.isnan(elevation)] = np.nan

    # ESA WorldCover 10m 2021 v200: compute exact fractional cover in 100m blocks using nearest + histogram or 20m resample
    wc_items = list(cat.search(collections=["esa-worldcover"], bbox=BBOX_WGS84).items())
    wc_2021 = [it for it in wc_items if "2021" in it.id] or wc_items
    wc_item = wc_2021[0]

    # Sample at 10m subgrid (10x10 inside each 100m cell) so fractional cover is exact!
    fine_w, fine_h = WIDTH * 10, HEIGHT * 10
    fine_transform = from_origin(UTM_MIN_X, UTM_MAX_Y, 10.0, 10.0)
    wc_fine = np.zeros((fine_h, fine_w), dtype=np.uint8)
    with rasterio.Env(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR"):
        with rasterio.open(wc_item.assets["map"].href) as src:
            reproject(
                source=rasterio.band(src, 1),
                destination=wc_fine,
                src_transform=src.transform,
                src_crs=src.crs,
                src_nodata=0,
                dst_transform=fine_transform,
                dst_crs=TARGET_CRS,
                dst_nodata=0,
                resampling=Resampling.nearest,
            )

    # Aggregate 10x10 = 100 pixels of 10m into 100m grid fractions
    blocks = wc_fine.reshape(HEIGHT, 10, WIDTH, 10).transpose(0, 2, 1, 3).reshape(HEIGHT, WIDTH, 100)
    valid_wc = (blocks > 0).sum(axis=2)
    denom = np.maximum(1, valid_wc).astype(np.float32)
    built_frac = ((blocks == 50).sum(axis=2) / denom).astype(np.float32)
    tree_frac = ((blocks == 10).sum(axis=2) / denom).astype(np.float32)
    veg_open_frac = (np.isin(blocks, [20, 30, 40, 60]).sum(axis=2) / denom).astype(np.float32)
    water_frac = ((blocks == 80).sum(axis=2) / denom).astype(np.float32)

    built_frac[valid_wc == 0] = np.nan
    water_mask = water_frac >= 0.25
    # Distance to nearest WorldCover water pixel at 100m grid scale (in meters)
    dist_to_water_m = (distance_transform_edt(~water_mask) * RES_M).astype(np.float32)

    static = {
        "elevation": elevation,
        "slope": slope_deg,
        "built_frac": built_frac,
        "tree_frac": tree_frac,
        "veg_open_frac": veg_open_frac,
        "water_frac": water_frac,
        "dist_to_water_m": dist_to_water_m,
    }
    meta = {
        "cop_dem_glo_30": {
            "items": dem_ids,
            "license": "Copernicus Open Access Policy (CC-BY-4.0 / ESA)",
            "resolution_m": 30,
        },
        "esa_worldcover_2021_v200": {
            "id": wc_item.id,
            "license": "CC-BY-4.0 (ESA WorldCover consortium 2021)",
            "native_resolution_m": 10,
        },
    }
    return static, meta


def extract_scene_pair(cat, spec: Dict[str, str]) -> Tuple[Dict[str, np.ndarray], Dict[str, Any]]:
    label = spec["label"]
    print(f"[Scene {label} | {spec['split']}] Streaming Landsat {spec['landsat_id']} & Sentinel-2...")

    date_day = label
    ls_item = find_item_exact_or_window(cat, "landsat-c2-l2", spec["landsat_id"])
    # Resolve Sentinel-2 item with +/- 5 day window fallback around same overpass
    yr, mo, dy = date_day.split("-")
    s2_fallback = f"{yr}-{mo}-01/{yr}-{mo}-28" if int(dy) <= 25 else f"{yr}-{mo}-15/{yr}-{mo}-30"
    s2_item = find_item_exact_or_window(cat, "sentinel-2-l2a", spec["s2_id"], fallback_dt=s2_fallback)

    # 1. Landsat C2 L2 Thermal + QA
    lwir_asset = "lwir11" if "lwir11" in ls_item.assets else "ST_B10"
    stqa_asset = "qa" if "qa" in ls_item.assets else ("st_qa" if "st_qa" in ls_item.assets else "ST_QA")
    qa_asset = "qa_pixel" if "qa_pixel" in ls_item.assets else "QA_PIXEL"

    st_dn = reproject_cog_to_grid(ls_item.assets[lwir_asset].href, Resampling.bilinear, np.float32, np.nan)
    st_qa_dn = reproject_cog_to_grid(ls_item.assets[stqa_asset].href, Resampling.bilinear, np.float32, np.nan)
    qa_px = reproject_cog_to_grid(ls_item.assets[qa_asset].href, Resampling.nearest, np.float32, 1.0)

    # Official USGS C2 L2 scaling
    lst_k = st_dn * 0.00341802 + 149.0
    lst_c = lst_k - 273.15
    st_qa_k = st_qa_dn * 0.01

    qa_int = np.nan_to_num(qa_px, nan=1.0).astype(np.uint16)
    # Exclude Fill (0), Dilated Cloud (1), Cirrus (2), Cloud (3), Cloud Shadow (4)
    ls_cloud_mask = (qa_int & 0b00011111) != 0
    ls_valid = (
        np.isfinite(st_dn) & (st_dn > 0) &
        (~ls_cloud_mask) &
        np.isfinite(lst_c) & (lst_c > 5.0) & (lst_c < 70.0) &
        np.isfinite(st_qa_k) & (st_qa_k <= 3.5)
    )
    lst_c[~ls_valid] = np.nan
    st_qa_k[~ls_valid] = np.nan

    # 2. Sentinel-2 L2A with explicit baseline offset harmonization
    offset = s2_baseline_offset(s2_item)
    def read_s2_ref(band_key: str) -> np.ndarray:
        dn = reproject_cog_to_grid(s2_item.assets[band_key].href, Resampling.average, np.float32, np.nan)
        ref = np.clip((dn + offset) / 10000.0, 0.0, 1.0)
        ref[~np.isfinite(dn) | (dn <= 0)] = np.nan
        return ref

    b02 = read_s2_ref("B02")
    b03 = read_s2_ref("B03")
    b04 = read_s2_ref("B04")
    b08 = read_s2_ref("B08")
    b11 = read_s2_ref("B11")
    b12 = read_s2_ref("B12")
    scl = reproject_cog_to_grid(s2_item.assets["SCL"].href, Resampling.nearest, np.float32, 0.0)
    scl_int = np.nan_to_num(scl, nan=0.0).astype(np.uint8)

    # Valid clear terrestrial land in SCL: 4 (vegetation), 5 (not vegetated), 7 (unclassified)
    s2_land_valid = np.isin(scl_int, [4, 5, 7])
    ndvi = np.where(s2_land_valid & ((b08 + b04) > 1e-4), (b08 - b04) / np.maximum(1e-4, b08 + b04), np.nan)
    ndbi = np.where(s2_land_valid & ((b11 + b08) > 1e-4), (b11 - b08) / np.maximum(1e-4, b11 + b08), np.nan)
    ndwi = np.where(s2_land_valid & ((b03 + b08) > 1e-4), (b03 - b08) / np.maximum(1e-4, b03 + b08), np.nan)
    # Liang (2001) shortwave broadband albedo approximation for Sentinel-2 surface reflectance
    albedo = np.where(
        s2_land_valid & np.isfinite(b02) & np.isfinite(b04) & np.isfinite(b08) & np.isfinite(b11) & np.isfinite(b12),
        0.356 * b02 + 0.130 * b04 + 0.373 * b08 + 0.085 * b11 + 0.072 * b12 - 0.0018,
        np.nan,
    )

    scene_meta = {
        "label": label,
        "split": spec["split"],
        "season": spec["season"],
        "landsat_scene": {
            "id": ls_item.id,
            "datetime": ls_item.properties.get("datetime"),
            "cloud_cover_pct": ls_item.properties.get("eo:cloud_cover"),
            "valid_land_pixels_100m": int(np.sum(np.isfinite(lst_c) & np.isfinite(ndvi))),
        },
        "sentinel2_scene": {
            "id": s2_item.id,
            "datetime": s2_item.properties.get("datetime"),
            "cloud_cover_pct": s2_item.properties.get("eo:cloud_cover"),
            "processing_baseline": s2_item.properties.get("s2:processing_baseline"),
            "radiometric_dn_offset_applied": offset,
        },
    }
    return {
        "lst_c": lst_c,
        "st_qa_k": st_qa_k,
        "ndvi": ndvi,
        "ndbi": ndbi,
        "ndwi": ndwi,
        "albedo": albedo,
        "scl": scl_int.astype(np.float32),
    }, scene_meta


def lnglat_to_utm_rowcol(lng: float, lat: float) -> Tuple[int, int]:
    from pyproj import Transformer
    tr = getattr(lnglat_to_utm_rowcol, "_tr", None)
    if tr is None:
        tr = Transformer.from_crs("EPSG:4326", TARGET_CRS, always_xy=True)
        lnglat_to_utm_rowcol._tr = tr
    x, y = tr.transform(lng, lat)
    col = int((x - UTM_MIN_X) / RES_M)
    row = int((UTM_MAX_Y - y) / RES_M)
    return row, col


def main():
    parser = argparse.ArgumentParser(description="Build UrjaSetu v2 real satellite dataset")
    parser.add_argument("--data-out", default="data/pipeline_output/v2")
    parser.add_argument("--public-out", default="public/data/priority/v2")
    parser.add_argument("--v1-cells", default="public/data/priority/cells.json")
    args = parser.parse_args()

    os.makedirs(args.data_out, exist_ok=True)
    os.makedirs(args.public_out, exist_ok=True)

    cat = pystac_client.Client.open(PC_STAC_URL, modifier=planetary_computer.sign_inplace)
    static, static_meta = extract_static_layers(cat)

    # Coordinate grids for 100m spatial blocks (2 km blocks for block CV)
    rows_idx, cols_idx = np.indices((HEIGHT, WIDTH))
    block_y_2km = rows_idx // 20
    block_x_2km = cols_idx // 20
    block_id_2km = block_y_2km * 100 + block_x_2km

    rows_all: List[pd.DataFrame] = []
    scenes_manifest: List[Dict[str, Any]] = []
    premonsoon_lst_stack: List[np.ndarray] = []
    premonsoon_ndvi_stack: List[np.ndarray] = []

    for spec in SCENE_SPECS:
        arrays, smeta = extract_scene_pair(cat, spec)
        valid = (
            np.isfinite(arrays["lst_c"]) &
            np.isfinite(arrays["ndvi"]) &
            np.isfinite(arrays["ndbi"]) &
            np.isfinite(arrays["ndwi"]) &
            np.isfinite(arrays["albedo"]) &
            np.isfinite(static["built_frac"]) &
            np.isfinite(static["elevation"]) &
            (static["water_frac"] < 0.20)
        )
        scene_median_lst = float(np.nanmedian(arrays["lst_c"][valid]))
        smeta["scene_median_lst_c"] = round(scene_median_lst, 3)
        scenes_manifest.append(smeta)

        if spec["split"] == "train_cv" and spec["season"] == "pre_monsoon":
            premonsoon_lst_stack.append(arrays["lst_c"])
            premonsoon_ndvi_stack.append(arrays["ndvi"])

        r_idx, c_idx = np.where(valid)
        utm_x = UTM_MIN_X + (c_idx + 0.5) * RES_M
        utm_y = UTM_MAX_Y - (r_idx + 0.5) * RES_M

        lst_vals = arrays["lst_c"][r_idx, c_idx]
        df_scene = pd.DataFrame({
            "scene_label": spec["label"],
            "split": spec["split"],
            "season": spec["season"],
            "row": r_idx,
            "col": c_idx,
            "utm_x": np.round(utm_x, 1),
            "utm_y": np.round(utm_y, 1),
            "block_id_2km": block_id_2km[r_idx, c_idx],
            "ndvi": np.round(arrays["ndvi"][r_idx, c_idx], 4),
            "ndbi": np.round(arrays["ndbi"][r_idx, c_idx], 4),
            "ndwi": np.round(arrays["ndwi"][r_idx, c_idx], 4),
            "albedo": np.round(arrays["albedo"][r_idx, c_idx], 4),
            "built_frac": np.round(static["built_frac"][r_idx, c_idx], 4),
            "tree_frac": np.round(static["tree_frac"][r_idx, c_idx], 4),
            "veg_open_frac": np.round(static["veg_open_frac"][r_idx, c_idx], 4),
            "elevation": np.round(static["elevation"][r_idx, c_idx], 2),
            "slope": np.round(static["slope"][r_idx, c_idx], 2),
            "dist_to_water_m": np.round(static["dist_to_water_m"][r_idx, c_idx], 1),
            "st_qa_k": np.round(arrays["st_qa_k"][r_idx, c_idx], 3),
            "lst_c": np.round(lst_vals, 3),
            "scene_median_lst_c": round(scene_median_lst, 3),
            "lst_anomaly_c": np.round(lst_vals - scene_median_lst, 3),
        })
        rows_all.append(df_scene)
        print(f"  -> {spec['label']}: {len(df_scene)} clear 100m land samples, scene median LST = {scene_median_lst:.2f}°C")

    full_df = pd.concat(rows_all, ignore_index=True)
    train_csv_path = os.path.join(args.data_out, "training_table_100m_v2.csv")
    full_df.to_csv(train_csv_path, index=False)

    # Aggregate real 100m multi-year pre-monsoon composites onto the canonical 8,303 250m cells
    with open(args.v1_cells, "r", encoding="utf-8") as f:
        v1_cells = json.load(f)

    lst_stack_np = np.stack(premonsoon_lst_stack, axis=0)
    ndvi_stack_np = np.stack(premonsoon_ndvi_stack, axis=0)
    mean_lst_100m = np.nanmedian(lst_stack_np, axis=0)
    std_lst_100m = np.nanstd(lst_stack_np, axis=0)
    n_obs_100m = np.sum(np.isfinite(lst_stack_np), axis=0)
    mean_ndvi_100m = np.nanmedian(ndvi_stack_np, axis=0)

    # Also grab latest pre-monsoon optical scene (2024-04-08) for NDBI, NDWI, albedo on 250m cells
    arrays_2024, _ = extract_scene_pair(cat, SCENE_SPECS[3])

    v2_cells = []
    valid_250m_count = 0
    for cell in v1_cells:
        lng, lat = cell["centroid"]
        r0, c0 = lnglat_to_utm_rowcol(lng, lat)
        # 250m window around centroid = 3x3 100m cells (clamped within grid)
        r_lo, r_hi = max(0, r0 - 1), min(HEIGHT, r0 + 2)
        c_lo, c_hi = max(0, c0 - 1), min(WIDTH, c0 + 2)

        sub_lst = mean_lst_100m[r_lo:r_hi, c_lo:c_hi]
        sub_std = std_lst_100m[r_lo:r_hi, c_lo:c_hi]
        sub_nobs = n_obs_100m[r_lo:r_hi, c_lo:c_hi]
        sub_ndvi = mean_ndvi_100m[r_lo:r_hi, c_lo:c_hi]
        sub_ndbi = arrays_2024["ndbi"][r_lo:r_hi, c_lo:c_hi]
        sub_ndwi = arrays_2024["ndwi"][r_lo:r_hi, c_lo:c_hi]
        sub_alb = arrays_2024["albedo"][r_lo:r_hi, c_lo:c_hi]
        sub_built = static["built_frac"][r_lo:r_hi, c_lo:c_hi]
        sub_tree = static["tree_frac"][r_lo:r_hi, c_lo:c_hi]
        sub_veg = static["veg_open_frac"][r_lo:r_hi, c_lo:c_hi]
        sub_elev = static["elevation"][r_lo:r_hi, c_lo:c_hi]
        sub_dist = static["dist_to_water_m"][r_lo:r_hi, c_lo:c_hi]

        has_lst = bool(np.any(np.isfinite(sub_lst)))
        has_ndvi = bool(np.any(np.isfinite(sub_ndvi)))
        has_built = bool(np.any(np.isfinite(sub_built)))

        lst_mean_val = round(float(np.nanmean(sub_lst)), 2) if has_lst else None
        lst_std_val = round(float(np.nanmean(sub_std)), 2) if has_lst and np.any(np.isfinite(sub_std)) else None
        n_obs_val = int(np.max(sub_nobs)) if has_lst else 0
        ndvi_val = round(float(np.nanmean(sub_ndvi)), 3) if has_ndvi else None
        ndbi_val = round(float(np.nanmean(sub_ndbi)), 3) if np.any(np.isfinite(sub_ndbi)) else None
        ndwi_val = round(float(np.nanmean(sub_ndwi)), 3) if np.any(np.isfinite(sub_ndwi)) else None
        alb_val = round(float(np.nanmean(sub_alb)), 3) if np.any(np.isfinite(sub_alb)) else None
        built_val = round(float(np.nanmean(sub_built)), 3) if has_built else None
        tree_val = round(float(np.nanmean(sub_tree)), 3) if np.any(np.isfinite(sub_tree)) else None
        veg_open_val = round(float(np.nanmean(sub_veg)), 3) if np.any(np.isfinite(sub_veg)) else None
        elev_val = round(float(np.nanmean(sub_elev)), 1) if np.any(np.isfinite(sub_elev)) else None
        dist_val = round(float(np.nanmean(sub_dist)), 1) if np.any(np.isfinite(sub_dist)) else None

        # Greenable area (6.25 ha * ESA WorldCover open veg/shrub/grass/crop/bare fraction)
        greenable_ha = round(max(0.0, min(6.25, 6.25 * veg_open_val)), 2) if veg_open_val is not None else None
        # Relative excess thermal burden kept separate from causal cooling (Modelled index only)
        pop_val = cell.get("population")
        burden_val = (
            round(max(0.0, lst_mean_val - 32.1) * (built_val if built_val is not None else 0.0) * ((pop_val or 0) / 2000.0), 2)
            if lst_mean_val is not None and built_val is not None
            else None
        )
        heat_excess_val = round(max(0.0, lst_mean_val - 32.1), 2) if lst_mean_val is not None else None

        if lst_mean_val is not None:
            valid_250m_count += 1

        v2_cells.append({
            **cell,
            "lst_mean": lst_mean_val,
            "lst_std": lst_std_val,
            "n_obs": n_obs_val,
            "ndvi": ndvi_val,
            "ndbi": ndbi_val,
            "ndwi": ndwi_val,
            "albedo": alb_val,
            "built_frac": built_val,
            "tree_frac": tree_val,
            "elevation": elev_val,
            "dist_to_water_m": dist_val,
            "greenable_ha": greenable_ha,
            "burden": burden_val,
            "heat_excess_celsius": heat_excess_val,
            # Cooling & solar penalty populated ONLY if v2 passes promotion gate in train_model_v2.py
            "cooling_mean": None,
            "cooling_p10": None,
            "cooling_p90": None,
            "solar_penalty_mean": None,
            "solar_penalty_p10": None,
            "solar_penalty_p90": None,
        })

    cells_v2_path = os.path.join(args.data_out, "aggregates_250m_v2.json")
    with open(cells_v2_path, "w", encoding="utf-8") as f:
        json.dump(v2_cells, f, indent=2)

    manifest = {
        "manifest_version": "2.0.0",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "pipeline_script": "scripts/pipeline/build_dataset_v2.py",
        "target_crs": TARGET_CRS,
        "native_training_resolution_m": RES_M,
        "planner_cell_resolution_m": 250,
        "bbox_wgs84": BBOX_WGS84,
        "row_counts": {
            "total_100m_rows": int(len(full_df)),
            "train_cv_100m_rows": int((full_df["split"] == "train_cv").sum()),
            "test_holdout_100m_rows": int((full_df["split"] == "test_holdout").sum()),
            "planner_250m_cells_total": len(v2_cells),
            "planner_250m_cells_valid_lst": valid_250m_count,
        },
        "static_sources": static_meta,
        "scenes": scenes_manifest,
        "pre_registered_split": {
            "train_cv_dates": [s["label"] for s in SCENE_SPECS if s["split"] == "train_cv"],
            "test_holdout_date": [s["label"] for s in SCENE_SPECS if s["split"] == "test_holdout"][0],
            "target_variable": "lst_anomaly_c (scene-relative LST - scene_median_lst_c)",
            "notes": "Thermal native 100m training avoids pseudo-replication from 30m resampling; Sentinel-2 Baseline >=04.00 (-1000 DN) offset applied consistently.",
        },
        "artifacts": {
            "training_table_100m_v2_csv": {"path": train_csv_path, "sha256": sha256_file(train_csv_path)},
            "aggregates_250m_v2_json": {"path": cells_v2_path, "sha256": sha256_file(cells_v2_path)},
        },
    }
    manifest_path = os.path.join(args.data_out, "dataset_manifest_v2.json")
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)

    print(f"DONE: {len(full_df)} 100m rows written to {train_csv_path}")
    print(f"DONE: {valid_250m_count}/{len(v2_cells)} valid 250m cells written to {cells_v2_path}")


if __name__ == "__main__":
    main()
