# 02 Implementation Roadmap & Acceptance Criteria

**Branch**: `fix/remediation` (from `pre-remediation` @ `70c0d17`)  
**Rule**: Work in small logical batches; run `typecheck`, tests, `next build` (`NEXT_TELEMETRY_DISABLED=1`, `BACKEND_URL=""`), and Playwright smoke checks after each batch. No pushing, deploying, credential rotation, or production DB access.

---

## Phase 1 & Env Setup (Immediate Pre-Code Batch)
- **Batch 0 — Environment & Baseline**:
  - [x] Tag `pre-remediation` @ `70c0d17`, branch `fix/remediation`.
  - [x] Baseline `typecheck`, `lint`, `build`, `vitest`, and Playwright desktop+mobile screenshots captured.
  - [x] `ROTATE_LATER.md`, `01_COMPLETE_TECHNICAL_AUDIT.md`, `02_IMPLEMENTATION_ROADMAP.md`, `04_BUG_FIX_REGISTER.md` authored.
  - [ ] Add `prisma/schema.sqlite-test.prisma` + Vitest `@prisma/client` test-client alias so all DB integration tests run on isolated `prisma/test.db` without touching production Postgres schema.
  - [ ] Set up local Python (via `uv` + `.venv`) and pinned `requirements.txt`, fixing Windows executable-bit / interpreter detection in Python unit tests.
  - **Acceptance**: `vitest run` executes all DB integration tests cleanly against `prisma/test.db` and `python --version` works for pipeline & GIS verification tests.

---

## Phase 3A — P0 Security & Data Integrity
- **Batch 1 — Session Secret, Error Sanitization & Diagnostic Hardening**:
  - Failing security tests first (`tests/security/auth-hardening.test.ts`).
  - Remove `SESSION_SECRET` hardcoded fallback; fail fast if missing or `< 32` chars (`src/server/auth/session.ts`).
  - Disable `.env.local` write & runtime `process.env` mutation on `/api/copilot/configure`; strip masked API keys & DNS IPs from `src/server/ai/diagnostic.ts`.
  - Fix CORS wildcard + credentials in `next.config.mjs`.
  - Scrub plaintext Supabase credentials & demo secrets in `DEPLOYMENT.md` (`<DATABASE_PASSWORD>`) and ensure `prisma/seed.ts` uses env vars/safe non-prod defaults; fix `JWT_SECRET` -> `SESSION_SECRET`.
- **Batch 2 — Plans Auth/Ownership, Mutation Auth, Rate Limiting & Headers**:
  - Design additive migration: nullable `userId` on `Plan` + `ownerTokenHash` (or anonymous client token / authenticated claim on login) without adding any login wall.
  - Wait/check user decision if needed on existing production `Plan` rows vs safe nullable ownership rule (`userId == null` legacy rows inaccessible via unauthenticated ID enumeration, only claimable by authenticated admin/matching session or isolated).
  - Add login/register rate limiting, auth/isolation on `/api/interventions/candidates` POST & `/api/heat` POST, request size bounds, RFC-safe `Content-Disposition` headers across all PDF routes, and sanitize 500 error leakage in `handleRouteError` / catch blocks.
  - **Acceptance**: Cross-user access returns 403/404; anonymous civic planner saves locally and syncs after login; unauthenticated `.env.local` write impossible; secret scanner clean on current tree.

---

## Phase 3B — P1 Correctness, State, Spatial & Numerical Verification
- **Batch 3 — Analysis Engine & EV/GIS Numerical Fixes (`engine.ts`, `geometry.ts`, `spatial-validation.ts`)**:
  - Write characterization + independently derived numerical verification tests FIRST (`tests/unit/numerical-verification.test.ts`, cross-checked against `pyproj`, `pvlib`, and exact ILP).
  - Fix `utility_power_proximity` switch fallthrough, residential/commercial building double-count, `1000m` vs `500m` 4× impervious-radius error, `800m` vs `500m` power benchmark & grid-feasibility disclaimer, EV omission bias warning.
  - Fix `spatial-validation.ts` full-vertex & `MultiPolygon` handling, `geometry.ts` multi-geometry distance/alignment & silent catches.
- **Batch 4 — Client API Honesty, Dossier PDF, Fallbacks & Ward Reconciliation**:
  - Fix `client.ts` (`getSolarModelCard` nested keys, deterministic `compareInterventions`, remove fabricated `getSites()` metrics, label/surface fallbacks instead of silent `MOCK_*`).
  - Fix `zone/[id]/dossier-pdf/route.ts` Next 14 `params`, `NaN` guards, ensemble lookup, dynamic `model_card.json` reads, `.pdf` button label.
  - Remove fake fallbacks in `heat-engine/loader.ts`, `bridge-planner.ts`, `snapshot-loader.ts` (`fresh_hit` -> labelled snapshot fallback).
- **Batch 5 — Layout, Plan Context, UI State, Hydration & Stub Removal**:
  - Deduplicate `PlanProvider` at root `layout.tsx`, include `/plans` & `/plans/[id]` in `AppLayout`, render `infrastructure` & `loss` in `PlanDrawer` & `/plans`.
  - Fix `GreenCoverPage` persistence/export & canonical site IDs; per-site checklist & null cooling guard in `InfrastructurePage`.
  - Replace all `alert(...)` stubs (`Compare Portfolios` real comparison modal, workspace inline error/toast feedback).
  - Standardize `NEXT_PUBLIC_MAP_STYLE` in `MapView.tsx`; fix `/legacy` hydration mismatch (`en-IN` formatter) & `/legacy/method` mobile horizontal overflow; fix stale dates/labels (`GreenLossPage`, `LandingPage`, `MethodPage`).

---

## Phase 4 — ML Honesty, Data & Pipelines (`P2`)
- **Batch 6 — Immediate Honesty Labeling & Artifact Gate**:
  - Back up `public/data/priority/` and `data/` before any pipeline changes.
  - Remove fabricated `held_out_scene_rmse_celsius = cv_rmse * 1.05` (`0.96°C`); label existing heat/green-loss/solar outputs as `"synthetic prototype"` across `model_card.json`, `solar_model_card.json`, `green_loss.json`, UI, PDFs, and AI responder/guardrails.
  - Reconcile `data/models/manifest.json` vs `public/data/priority/model_card.json`.
- **Batch 7 — Real Dataset & Model Evaluation (Behind Feature Flag & Versioned Paths)**:
  - Probe Planetary Computer STAC for Landsat 8/9 C2 L2 + Sentinel-2 L2A (baseline offset harmonized) + Copernicus DEM.
  - Build reproducible dataset script & manifest, run spatial-block CV + independent later-date test across baselines (mean, linear, Ridge/Lasso, RF, HistGB, LightGBM).
  - Evaluate promotion gate: promote only if beating baselines and passing physical direction checks without cosmetic clamps; otherwise keep honest relative priority index.
  - Reconcile Green Loss (real Sentinel-2 composites or marked synthetic prototype) and Solar derating (documented NOCT / physical temperature coefficient model rather than synthetic SCADA `R² = 0.995`).
  - Author `docs/remediation/11_CLAIMS_LEDGER.md` with verified vs synthetic/wrong verdicts for every headline claim.

---

## Phase 5 & 6 — Performance, Reliability & Final Verification (`P3`)
- **Batch 8 — Performance & Final Verification**:
  - Deduplicate shared client fetches (`/api/model-card`, `/api/plans` autosave debounce) and measure `map-performance.test.ts`.
  - Fix React Hook warnings safely; write full Playwright E2E + visual comparison across desktop/mobile + offline/error states + 4-minute timed demo rehearsal.
  - Complete docs `03`, `05`, `06`, `07`, `08`, `09`, `10`, `11` and deliver final verdict.
