# 15 Four-Minute Live Demo Script (Heat + EV, Including Offline Fallback)

**Team**: Equinox  
**Target Duration**: 4 minutes (`240 s`; automated route+action execution verified at `< 25 s`, leaving ~3m 35s for clear narration)  
**Pre-Demo Check**: Start production server (`BACKEND_URL=""` when serving local Next `/api/*` directly; have network ready and snapshot mode verified as backup).

---

## 0:00 – 0:30 · Opening & Provenance Contract (`/`)
- Open Home (`/`) and point to three core design rules:
  1. Direct navigation to **Heat Planner** (`/heat-planner`), **EV Siting Planner** (`/ev`), **Green Loss**, **Solar**, and **Method Card** (`/method`) with zero login wall.
  2. Every metric carries explicit **Measured / Modelled / Assumed** provenance badges (`TruthChips`).
  3. Built today as a multi-city civic decision-support prototype (`Pune` full satellite + EV; `PCMC` and `Nashik` EV/infrastructure snapshots with explicit *"not available yet"* notice for Heat rasters).

---

## 0:30 – 1:45 · Heat Intelligence & Cooling-Budget Planner (`/heat-planner`)
1. Show the `250 m` Pune thermal grid (`8,300 / 8,303` valid Landsat C2 L2 daytime surface skin temperature cells; state clearly: *skin temperature, not air temperature*).
2. Filter to **`Kasba Vishrambaugwada`** (`14` canonical grid wards reconciled across UI & backend) and adjust the **Greening Budget Slider** (`25 ha`) — show sub-second vectorized greedy knapsack + 30-run uncertainty update (`optimizer.ts`, `0.000%` ILP gap on Top-30 benchmark).
3. Click a top-ranked cell to open the **Evidence Drawer**, note `v2` real-satellite holdout performance (`RMSE = 2.104 °C`, `R² = 0.672` on unseen `2025-04-27` Landsat-9 scene, beating OLS and mean baselines), and click **Download Dossier (.pdf)** (`200 application/pdf`).

---

## 1:45 – 3:15 · Dedicated EV Charging Siting Planner (`/ev`)
1. Navigate to **`/ev`** from the top navbar (no login required). Point out the **`Pune` / `PCMC` / `Nashik`** city selector, study boundary polygon, **`500 m` & `2 km` search rings**, mapped roads, power nodes, parking/commercial hosts, and the **`13` OSM-recorded Pune EV chargers** (click one charger to show `"OpenStreetMap (ODbL 1.0)"` & extraction date `2026-10-18`).
2. Click **Shivajinagar Multimodal Hub** benchmark (or any map point) and show:
   - What happens when a pin hits a mapped street centerline: **Mandatory Cap Banner (`Capped at 24/100`)** listing exact `road_collision` conflict.
   - Click a nearby off-carriageway **OSM Host Candidate** (`parking` / `fuel` / `commercial`) from the suggested list to evaluate an unobstructed host parcel.
   - Walk through the **6 EV criteria**, **Nearest Charger Gap** (*"based on OSM-recorded chargers only; real coverage may be higher"*), and **500 m Grid Proximity** (*"verify with MSEDCL"*).
3. Click **Add to Compare** on `2–3` sites (e.g., an OSM parking host, **FC Road**, and **Pune Railway Station**), then toggle between **Balanced**, **Transit / Retail**, **Highway Corridor**, and **Equity** (pointing out the explicit note that Equity uses OSM charger separation only). Show ranks update live (`#1`, `#2`, `#3`).
4. Click **Save Locally** (`localStorage`, no login needed) → **Reopen** → click **Export PDF** (`UrjaSetu-EV-...pdf` matching screen).
5. Briefly switch Study Area to **`PCMC`** or **`Nashik`** to demonstrate multi-city EV snapshot support paired with explicit notice that 250 m heat layers are *"not available yet"* outside Pune.

---

## 3:15 – 4:00 · Offline Fallback Verification & Honest Roadmap Close
1. **Live Offline Fallback Check**: Toggle Chromium offline (or check **"Use Dated Snapshot Only (2026-10-18)"** on `/ev`) and re-evaluate a Pune or PCMC location:
   - Basemap switches cleanly to fallback canvas without crashing (`offlineHandledGracefully: true`).
   - Provider badge switches explicitly to **`Cached Snapshot (2026-10-18)`** (`stale_fallback`) rather than hiding offline state or inventing live API hits.
2. Close on [Method & Model Card](/method) / **Roadmap Boundaries**: live OCPP status, MSEDCL feeder headroom, PMC DP land-use, 7/12 parcels, and municipal clearance remain **Planned** pending external agency access.
