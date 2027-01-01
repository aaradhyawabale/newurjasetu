# 10 Remaining Limitations & Open Blockers

**Date**: 2027-01-01  
**Branch**: `fix/remediation`

---

## 1. Open Blockers Requiring Repository Owner Action

1. **Deferred Credential Rotation (`ROTATE_LATER.md` — `AUD-004` STILL OPEN)**:
   - Public GitHub repository `aaradhyawabale/newurjasetu` (`private: false`) exposed Supabase `DATABASE_URL` password, demo user password, `NUGEN_API_KEY`, and `GEMINI_API_KEY` (on `origin/feat/migrate-gemini`) in prior Git commits.
   - Code and `DEPLOYMENT.md` / `prisma/seed.ts` now read from environment variables and placeholders, but old secrets remain valid until rotated by the owner (`ROTATE_LATER.md`).
2. **Pre-Deployment Host Environment & Schema Requirements**:
   - **`SESSION_SECRET`**: Must be set (≥ 32 random chars) on Render/Vercel/local before deploying; the app now fails fast rather than falling back to a hardcoded secret.
   - **Production PostgreSQL Migration**: `Plan.userId` additive nullable column (`prisma/schema.prisma`) has been verified up/down on isolated SQLite (`prisma/test.db`), but was deliberately **not** run against production Supabase (`Rule 0`). Must be migrated before deploying `/api/plans*`.
   - **Build-Time `BACKEND_URL` Rewrite**: `next.config.mjs` evaluates `BACKEND_URL` during `next build`. Hosting builds intended to use local Next.js `/api/*` handlers directly must unset `BACKEND_URL` (`BACKEND_URL=""`) at build time.
3. **Green Loss 40-Cell Human Review Pending (`data/pipeline_output/v2/green_loss_review_sample.csv`)**:
   - Satellite-derived `2019` vs `2025` Sentinel-2 harmonized composites flagged `40` cells (`130.21 ha`) for review (`public/data/priority/v2/green_loss.json`). Precision and recall are intentionally omitted (`null`) until a human analyst labels the 40 sampled polygons (`visual_label`: confirmed loss vs agricultural/seasonal/shadow false positive).
4. **Missing Gitignored Boundary File (`pmc-candidate-boundary.test.ts` #7)**:
   - Raw source `ndata/Pune City Data/PMC Wards Info/PMC Prabhag Boundary.kml` is gitignored and not present locally, causing test #7 of `tests/unit/pmc-candidate-boundary.test.ts` to fail (`Source KML not found`).

---

## 2. Scientific, Geospatial & Data Scope Limitations

1. **Radiometric Skin Temperature vs Human Heat Exposure**:
   - Landsat 8/9 C2 L2 `ST_B10` measures daytime (~10:57 AM IST) radiometric **Land Surface Temperature** at native 100 m thermal resolution, **not** 2 m ambient air temperature, humidity heat index, or nocturnal heat retention.
2. **Observational Association vs Causal Planting Effect**:
   - While `v2` HistGradientBoosting predicts unseen `2025-04-27` surface LST anomaly cleanly (`RMSE = 2.104 °C`, `R² = 0.672`, unconstrained negative response `91.8%` with matched-cell empirical slope `-3.467 °C` per `+0.10 NDVI`), counterfactual greening scenarios (`mean 1.76 °C` over non-OOD cells) remain observational stratum-bounded model projections — not causal randomized trial measurements.
3. **Solar Thermal Penalty Without Rooftop SCADA Telemetry**:
   - `v2/solar_model_card.json` uses the physical IEC 61215 c-Si coefficient (`-0.380 %/°C`) and an assumed surface-to-cell microclimate coupling factor `alpha in [0.2, 0.8]` (`[Assumed]`). No real Pune rooftop PV telemetry exists in the repo, and absolute kWh requires site-specific tilt/azimuth/inverter sizing.
4. **Infrastructure / EV Grid & Registry Coverage Gaps (Deferred for Prompt 2)**:
   - **Utility Grid Feasibility**: Proximity (`500 m` / `800 m`) to OpenStreetMap `tags.power` nodes is **not** MSEDCL feeder capacity, transformer headroom, or sanctioned load feasibility.
   - **OSM EV Station Completeness**: Snapshot contains `13` OSM EV charging nodes across Pune, carrying severe omission bias relative to actual commercial/private networks.
   - **External Network Tests (`pune-ev.test.ts`, `multi-city.test.ts`)**: Live Overpass HTTP calls inside end-to-end site scoring exceed Vitest's `5000 ms` test timeout when external Overpass endpoints are slow/offline.
   - **Demographics Provenance**: Cell population totals (`10.99M` across grid extent — vs Census/PMC municipal figures) remain `[Assumed]` downscaled WorldPop inputs and require ward-census reconciliation in Prompt 2.
5. **Legacy `v1` Python Subprocess Test Runtime**:
   - `tests/unit/pipeline-build-dataset.test.ts` and `tests/unit/pipeline-train-model.test.ts` execute pure-Python `v1` legacy scripts (`--n-ensemble 30` synchronous `execSync`), exceeding 60s–180s on Windows and blocking Node's Vitest timeout loop.
6. **Non-Blocking ESLint Warnings**:
   - `npm run lint` exits `0` with 11 pre-existing `react-hooks/exhaustive-deps` warnings across `LegacyMapView.tsx`, `MapView.tsx`, `HeatPriorityScreen.tsx`, `ScenarioComparisonModal.tsx`, `ShadowSimulatorModal.tsx`, `SolarRealityModal.tsx`, and `TourProvider.tsx` (left intentionally untouched where adding unstable callback/init refs would re-trigger MapLibre setup or modal fetches).
