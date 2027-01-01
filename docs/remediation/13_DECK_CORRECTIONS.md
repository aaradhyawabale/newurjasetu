# 13 Deck Corrections (Slide-by-Slide Replacement Text)

**Team**: Equinox  
**Scope**: Replacement slide copy audited strictly against the live `feat/ev-deck-generalize` codebase (`docs/reference/deck.pdf` was absent in the workspace, so every topic below maps directly to the audited deck claims in `12_DECK_GAP_MATRIX.md`).  
**Compliance**: Contains **no** unverified PMC endorsement/usage claims, **no** event/competition branding, and **no** `[FILL]` team-member attribution placeholders.

---

## Slide 1 — Title & Problem Framing
**Replacement Copy**:
- **UrjaSetu** — Open Urban Heat Intelligence, EV Charging Siting & Infrastructure Screening Prototype *(Team Equinox)*
- Combines satellite thermal & spectral monitoring (`250 m` urban grid in Pune) with explainable `6`-criteria EV charging and civic infrastructure screening (`Pune`, `PCMC`, `Nashik`).
- **Scope Notice**: Indicative screening and budget-prioritisation tool only; never substitutes for geotechnical surveys, MSEDCL electrical load sanction, or statutory municipal clearance.

---

## Slide 2 — Urban Heat Intelligence (`v2` Model & Budget Optimizer)
**What to Remove**: Any claim of `"Monotone LightGBM"` trained on real data with `0.91 °C` CV RMSE, `0.96 °C` held-out RMSE, `5.79 °C` / `13.28 °C` real causal cooling, `98.4%` coverage, or `10.99M` Census population.

**Replacement Copy**:
- **Target & Dataset**: Predicts Landsat 8/9 Collection 2 Level-2 daytime (~10:57 AM IST) radiometric **Land Surface Temperature anomaly** (`lst_anomaly_c`, `100 m` native thermal grid) from `350,287` clear terrestrial pixels (`2022–2024` train/CV + strictly unseen `2025-04-27` holdout of `75,113` pixels), paired with Sentinel-2 L2A (Baseline `>=04.00` harmonized), Copernicus GLO-30 DEM, and ESA WorldCover 2021. *(Legacy `v1` 350-row synthetic model is deprecated and visibly tagged `Synthetic Prototype — Unvalidated`.)*
- **Validation**: Unconstrained `HistGradientBoostingRegressor` achieves `RMSE = 2.104 °C`, `MAE = 1.655 °C`, `R² = 0.672`, Bias `+0.089 °C` on the unseen `2025-04-27` scene (outperforming `Mean` `3.672 °C` and `Linear OLS` `2.295 °C`) with `2 km` out-of-fold conformal uncertainty bounds `[-2.578, +2.655] °C` and `91.8%` unconstrained negative NDVI–LST response (`-3.467 °C` matched-cell slope per `+0.10 NDVI`).
- **Honest Framing**:
  - Landsat measures **daytime ground skin temperature**, not 2 m ambient air temperature or night heat.
  - Observational greening projections (`1.76 °C` average LST shift across `6,687` greenable cells) are stratum-bounded **associations**, not causal tree-planting RCTs.
  - Grid completeness is **`8,300 / 8,303` (`99.96%`)**; cell population values remain `[Assumed]` downscaled proxies.

---

## Slide 3 — Green Loss Watch & Solar Derating
**What to Remove**: `2,426.22 ha` / `632` cells presented as confirmed deforestation (`v1` random/sine script), and `"Gandikota SCADA R² = 0.995"` (`-0.533%/°C`).

**Replacement Copy**:
- **Green Loss Watch (`/green-loss`)**: Multi-year April `2019` vs April `2025` Sentinel-2 L2A baseline-harmonized composites flag **`40` cells (`130.21 ha`)** of spectral vegetation decline paired with built-up rise (`ΔNDVI <= -0.15`, `ΔNDBI >= +0.05`) for human visual review. Precision and recall are pending manual labelling of `40` sampled cells (`green_loss_review_sample.csv`).
- **Solar & Shadow Simulator (`/solar`)**: Uses NOAA Solar Position Algorithm, 3D ray-cast shading (incl. hypothetical buildings), 25-year LCOE, and documented **IEC 61215 c-Si thermal derating (`-0.380 %/°C`)** across an assumed thermal coupling factor `alpha in [0.2, 0.8]` (no rooftop SCADA telemetry is claimed).

---

## Slide 4 — Dedicated EV Charging Siting (`/ev`) & Criteria Architecture
**What to Fix**: Add `/ev` page to product overview; correct `"800 m"` power benchmark to **`500 m` optimal (`<= 1,500 m` acceptable)** matching `engine.ts` & `infra-types.ts`.

**Replacement Copy**:
- **Dedicated `/ev` Route (No Forced Login)**: Evaluates candidate locations across **`6` criteria** (`ev_gap_separation` `0.25`, `arterial_access` `0.20`, `parking_commercial_host` `0.20`, `power_grid_proximity` `0.15`, `terrain_slope` `0.10`, `osm_coverage` `0.10`) using `500 m` (`R1`) and `2 km` (`R2`) Turf search rings, Horn's `3×3` DEM slope, and OSM features across `Pune`, `PCMC`, and `Nashik`.
- **4 Policy Weighting Profiles**: `Balanced`, `Transit / Retail`, `Highway Corridor`, and `Equity` (explicitly disclosed: `Equity` weights OSM charger spacing `0.40` only and includes no Census socioeconomic or vehicle-registration data).
- **Mandatory Constraint Caps (`24` / `65`)**: Critical spatial conflicts (carriageway road overlap, building intersection, railway/waterway setback) cap score at **`24/100`** (`fail`); warning conflicts cap score at **`65/100`** (`warn`), overriding raw criterion weights.
- **Disclaimers**: Nearest charger distance (`13` OSM nodes in Pune snapshot) is **based on OSM-recorded chargers only; real coverage may be higher**. Power proximity (`<= 500 m` optimal) does **not** prove feeder capacity — **verify with MSEDCL**.

---

## Slide 5 — Example Pune EV Sites (Live Overpass vs Snapshot Truth)
**What to Replace**: Replace illustrative unconstrained scores with verified `runAnalysisEngine` outputs for the 4 example coordinates (`25 m × 15 m` station footprint):

| Example Site Coordinate | Live Overpass (`overpass-api.de`) Distance & Score | Offline Dated Snapshot (`2026-10-18`) Score | Diagnostic Reason for Difference |
|---|---|---|---|
| **Pune Railway Station North Forecourt** `(18.5284, 73.8738)` | Charger gap `2,500 m`, arterial `4 m`, parking `96 m`, power `114 m`, slope `1.9%` → **Capped at `24/100`** (`fail`: `road_collision`) | **`95/100`** (`pass`; Transit `94`, Highway `97`, Equity `96`) | Raw coordinate sits `4 m` from arterial centerline; a `25×15 m` pad centered directly on the road polyline hits mapped road geometry. Relocating pin off-carriageway onto railway parking resolves collision. |
| **Shivajinagar Multimodal Hub** `(18.5314, 73.8446)` | Charger gap `1,025 m`, arterial `3 m`, parking `109 m`, power `1,196 m` (score `72`), slope `3.4%` → **Capped at `24/100`** (`fail`: `road_collision`) | **`93/100`** (`pass`; Transit `92`, Highway `95`, Equity `91`) | Live OSM shows mapped power node `1,196 m` away (not snapshot `180 m`) and road centerline overlap at exact hub coordinate. |
| **FC Road / Deccan Gymkhana Retail Hub** `(18.5186, 73.8415)` | Charger gap `471 m`, arterial `9 m`, parking `181 m`, power `1,036 m`, slope `4.5%` → **Capped at `24/100`** (`fail`: `building`, `road_collision`, `separation_buffer`) | **`84/100`** (`pass`; Highway `90`, Equity `81`) | Dense commercial block causes building + road + spacing conflict on exact pin; real power distance (`1,036 m`) exceeds `500 m` optimal band. |
| **Kothrud Karve Road Commercial Strip** `(18.5074, 73.8077)` | Charger gap `415 m`, arterial `1 m`, parking `316 m`, power `402 m`, slope `2.7%` → **Capped at `24/100`** (`fail`: `road_collision`, `railway`) | **`81/100`** (`pass`; Highway `84`, Equity `78`) | Exact coordinate lies `1 m` from Karve Road centerline; real OSM parking is `316 m` away (`score 45` vs snapshot `70`). |

---

## Slide 6 — System Engineering, Provenance & Roadmap (One Status Per Feature)
**Replacement Copy**:
- **Architecture Verified**: `16` App Router pages (including `/ev`), `47` API route handlers (`44` core + `3` `/api/ev/*`), `8` Prisma database models (`User`, `Scenario`, `Placement`, `Analysis`, `ProviderCache`, `Plan`, `PlanVersion`, `PlanEvent`), strict `userId` ownership on cloud persistence, anonymous `localStorage` workflows, NuGen Copilot (`NUGEN_API_KEY`) with explicit local GIS fallback, and `Measured / Modelled / Assumed` provenance badges across UI and PDFs.
- **Built Today**: Heat `v2` (`Pune`), Green Loss review flagging (`Pune`), `/ev` multi-city siting (`Pune`, `PCMC`, `Nashik`), Solar & 3D Shadow simulator, Interventions & Plans comparison, PDF dossiers.
- **Not Available Yet (Multi-City Scope)**: `250 m` Heat & Green-Loss rasters for `PCMC` and `Nashik`.
- **Planned (Requires External Agency / Operator Access — Not Simulated)**:
  1. Live OCPP / OCPI charger occupancy & fault feeds *(requires CPO/operator API integration)*
  2. MSEDCL feeder & distribution transformer headroom *(requires MSEDCL SCADA/GIS feed)*
  3. Statutory PMC Development Plan (DP) reservations & MahaBhulekh 7/12 cadastral parcels *(requires municipal/revenue GIS API access)*
  4. Formal municipal/environmental/grid clearance sign-off *(human statutory workflow only)*
