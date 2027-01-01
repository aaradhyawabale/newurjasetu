# 03 Final Verification Report

**Repository**: `aaradhyawabale/newurjasetu` (Public repository: `"private": false`)  
**Branch**: `fix/remediation` (from `pre-remediation` @ `70c0d17`)  
**Date**: 2027-01-01  
**AI Provider Preserved**: NuGen (`NuGenProvider`, `NUGEN_API_KEY`; unused `GEMINI_API_KEY` noted in `ROTATE_LATER.md`)

---

## 1. Summary of Final Verification Runs (Post-Final Code Edits)

| Check / Suite | Scope & Command | Status | Exact Measured Result |
|---|---|---|---|
| **TypeScript Typecheck** | `npm run typecheck` (`tsc --noEmit`) | **PASSED** | Exit code `0` (`task-2386`, post-final app edit). |
| **ESLint** | `npm run lint` (`next lint`) | **PASSED** | Exit code `0` (`0` errors; `11` pre-existing `react-hooks/exhaustive-deps` warnings across 7 map/modal/tour files). |
| **Production Build** | `next build` (`BACKEND_URL=""`, `NEXT_TELEMETRY_DISABLED=1`) | **PASSED** | Exit code `0` (`task-2386`; `31` static/dynamic pages built cleanly). |
| **Vitest Deterministic Suite** | `npx vitest run --no-file-parallelism` across all 62 unit, integration & security suites (`task-2556`) | **PASSED** | **62 / 62 test files passed** (**443 / 443 tests passed** in `113.78 s`, `0` skipped; includes `map-performance.test.ts` `142 ms` vs `< 50 ms / < 250 ms / < 350 ms` gates, `v2-pipeline-parity.test.ts`, `numerical-verification.test.ts`, `p0-security.test.ts`, `p0-batch2.test.ts`). |
| **Vitest External / Missing-Asset / Legacy Subprocess Suites (5 excluded from `62`-file run)** | Individual observed runs (`task-2447`, `task-2451`, `task-2474`) | **FAILED / TIMED OUT** | • `tests/unit/pune-ev.test.ts`: **FAILED** (`1 / 14` failed: `5000 ms` timeout calling live Overpass API; `13 / 14` passed).<br>• `tests/unit/multi-city.test.ts`: **FAILED** (`2 / 18` failed: `5000 ms` timeouts on Nashik & PCMC live analysis; `16 / 18` passed).<br>• `tests/unit/pmc-candidate-boundary.test.ts`: **FAILED** (`1 / 7` failed: missing gitignored `ndata/Pune City Data/PMC Wards Info/PMC Prabhag Boundary.kml`; `6 / 7` passed).<br>• `tests/unit/pipeline-build-dataset.test.ts`: **TIMED OUT** (`> 60 s` blocking synchronous Python `execSync` generating v1 8,303-cell artifacts).<br>• `tests/unit/pipeline-train-model.test.ts`: **NOT COMPLETED / HUNG > 90 s** (`> 90 s` blocking synchronous Python `execSync` running 30 pure-Python `v1` trees). |
| **Playwright Production Suite + Demo Rehearsal** | `node verify_phase6_full.mjs` (`next start -p 3197`, `BACKEND_URL=""`, dummy offline `DATABASE_URL`) | **PASSED** | Exit code `0` (`task-2390`): `28 / 28` route×viewport visits HTTP `200`, `0` overflows, `0` hydration/page errors, `0` API failures, `0` `alert()` dialogs, real Zone Dossier PDF (`200 application/pdf`, `%PDF-`, `7,492` bytes), Green Cover persistence & export, Infrastructure per-site checklist isolation, `401` unauthenticated Copilot & configure hardening, no DB URI leak on offline login error, and **`11.10 s` 4-minute demo rehearsal** incl. offline resilience (`context.setOffline(true)`). |
| **Production Supabase DB Migration & Credential Rotation** | Live PostgreSQL DB + Render/Vercel/GitHub secret rotation | **NOT RUN (Intentional Hold)** | Per **Rule 0**: no production DB access/migrations and no credential rotation without explicit user approval. Documented in `ROTATE_LATER.md` (**`AUD-004` STILL OPEN**). |

---

## 2. Contract Updates Applied to Pre-Existing Tests (Transparent Ledger)

In compliance with *"If a contract must change, update server, client and tests in the same commit and record why"* (and without weakening security or accuracy checks), 7 pre-remediation test files were updated cleanly to match intentional P0/P1/P2 fixes:

1. `tests/unit/copilot-flow.test.ts`: Attached authenticated session cookie (`urjasetu_session`) matching `POST /api/copilot` P0 auth requirement; updated mocked 401 test to assert explicit `401 LLM_UNAUTHORIZED` failure unless `fallbackToLocal: true` is passed.
2. `tests/integration/dataset-registry-api.test.ts`: Attached authenticated session cookie for `POST /api/interventions/candidates` (`AUD-005` cache-poisoning fix; unauthenticated rejection verified in `p0-batch2.test.ts`).
3. `tests/unit/heat-planner-responder.test.ts` (Intents `3a`, `3b`, `3c`): Updated expected local responder text to assert truthful `synthetic prototype (unvalidated)` disclosure and absence of removed fabricated `0.91°C` / `80% confidence interval` claims.
4. `tests/unit/quality-gate.test.ts` (Describe `4`): Stubbed `globalThis.fetch` against real `GET /api/model-card` under `URJASETU_HEAT_MODEL_VERSION='v1'` cleanly (replacing deleted silent `MOCK_MODEL_CARD` fallback) and asserted `held_out_rmse_c === null`.
5. `tests/integration/priority-api.test.ts` & `tests/unit/priority-loader.test.ts`: Aligned model-name, dates, null-LST cell preservation (`lst_mean === null` -> `cooling_* === null`), and limitation checks with live `v2` real-satellite defaults (`UrjaSetu v2 Real-Satellite Heat Engine (hist_gbm)`).
6. `tests/unit/pipeline-solar-temp.test.ts`: Updated `solar_model_card.json` validation from deleted synthetic 34-day SCADA claims (`R² > 0.90`) to physical IEC 61215 (`-0.380 %/°C`, `[0.2, 0.8]` coupling range).

---

## 3. ML, Geospatial, Data & Scientific Verification Summary
- **ML Pipeline (`v2` behind `URJASETU_HEAT_MODEL_VERSION`)**: `350,287` real `100 m` Landsat 8/9 C2 L2 + harmonized Sentinel-2 L2A + GLO-30 DEM + WorldCover rows across 5 scenes (`4` train/CV + strictly unseen `2025-04-27` test `75,113` rows). Unconstrained `hist_gbm` beats mean, OLS/Ridge, GAM, RF, and ExtraTrees (`RMSE = 2.104 °C`, `MAE = 1.655 °C`, `R² = 0.672`, `Bias = +0.089 °C`), passes unconstrained negative-response gate (`91.8%`; matched-cell empirical slope `-3.467 °C` per `+0.10 NDVI`), exports 2km OOF conformal bounds `[-2.578, +2.655] °C`, and proves strict training/serving feature parity (`v2-pipeline-parity.test.ts`).
- **GIS & Numerical Reference Parity (`tests/unit/numerical-verification.test.ts`)**: Cross-checked geodesics, areas, buffers, intersections, and WGS84 <-> UTM Zone 43N transforms against `pyproj`, solar angles against `pvlib` NOAA SPA, and greedy knapsack optimality against exact `scipy.optimize.milp` (`0.000%` gap on Pune Top-30 @ 10 ha).
- **Green Loss (`v2`) & Claims Ledger**: `40` cells (`130.21 ha`) flagged via Sentinel-2 `2019` vs `2025` harmonized composites, awaiting 40-cell human visual review (`data/pipeline_output/v2/green_loss_review_sample.csv`); complete claim audit in `docs/remediation/11_CLAIMS_LEDGER.md`.
