# 04 Bug Fix Register

**Current Branch**: `fix/remediation` (base tag `pre-remediation` @ `70c0d17`)  
**Last Updated**: 2026-12-30  

## Next Actions
1. Execute **Batch 3 (P1 Engine/Spatial/Numerical Verification)**: write failing numerical characterization tests (`tests/unit/numerical-verification.test.ts`, cross-checked against `pyproj`, `pvlib`, and exact ILP), then fix `engine.ts` (`utility_power_proximity`, building double-count, 4× impervious radius, `800m` vs `500m`), `geometry.ts`, and `spatial-validation.ts`.
2. Execute **Batch 4 (Client API Honesty, Dossier PDF, Fallbacks)**: fix `src/api/client.ts`, `EvidenceDrawer.tsx`, `generate-zone-dossier-pdf.ts`, `dossier-generator.ts`, `heat-engine/loader.ts`, `bridge-planner.ts`, `snapshot-loader.ts`.

---

## Register Table

| ID | Pri | Component / File | Summary | Status | Verification |
|---|---|---|---|---|---|
| AUD-001 | P0 | `src/server/auth/session.ts` | Hardcoded `SESSION_SECRET` fallback; `JWT_SECRET` in `DEPLOYMENT.md` | FIXED | `typecheck` + `tests/security/p0-security.test.ts` (fail-fast & forged-token rejection passed) |
| AUD-002 | P0 | `src/app/api/plans/*`, `prisma/schema.prisma`, `PlanContext.tsx` | Unauthenticated `/api/plans*`, missing `Plan.userId` & ownership checks | FIXED (Schema migration pending user approval for prod Supabase) | `tests/security/p0-batch2.test.ts` (`AUD-002a/b/c`: auth, cross-user & orphan isolation, disposable SQLite up/down migration) |
| AUD-003 | P0 | `src/app/api/copilot/configure/route.ts`, `src/server/ai/diagnostic.ts` | Unauthenticated `.env.local` write; DNS IP & masked key leakage | FIXED | `tests/security/p0-security.test.ts`, `tests/unit/diagnostic.test.ts`, `copilot/route.ts` diagnostic auth |
| AUD-004 | P0 | `DEPLOYMENT.md`, `prisma/seed.ts`, git history | Hardcoded Supabase DB password & keys on **public** GitHub repo | OPEN (`DEPLOYMENT.md` & `seed.ts` scrubbed; key rotation deferred per `ROTATE_LATER.md`) | Repo confirmed public (`private: false`); `p0-security.test.ts` clean on tracked files |
| AUD-005 | P0 | `next.config.mjs`, `auth/*`, `interventions/candidates`, `heat`, `optimize` | Wildcard CORS w/ credentials, no auth rate limit, unauth global cache mutation | FIXED | `p0-security.test.ts` CORS + `p0-batch2.test.ts` rate limit & auth/bounds |
| AUD-006 | P0 | `analyses/[id]/pdf`, `zone/[id]/dossier-pdf`, `scenarios/[id]/compare/pdf`, `response.ts` | `Content-Disposition` injection & raw 500 error leakage | FIXED | `p0-batch2.test.ts` header sanitization + 500 error suppression |
| AUD-007 | P1 | `src/server/analysis-engine/engine.ts:1456` | `utility_power_proximity` switch fallthrough into `ev_gap_separation` | OPEN | Pending |
| AUD-008 | P1 | `src/server/analysis-engine/engine.ts:898-903,1147` | Commercial buildings double-counted inside residential catchment | OPEN | Pending |
| AUD-009 | P1 | `src/server/analysis-engine/engine.ts:1600-1604` | 4× impervious-radius denominator error (`250000` vs `1000000`) | OPEN | Pending |
| AUD-010 | P1 | `engine.ts:1496`, `infra-types.ts:1015` | `800m` vs `500m` power proximity mismatch; grid vs OSM omission bias | OPEN | Pending |
| AUD-011 | P1 | `src/api/client.ts` | Solar card key mismatch, mocked `compareInterventions`, fake `getSites`, silent mocks | OPEN | Pending |
| AUD-012 | P1 | `zone/[id]/dossier-pdf/route.ts`, `generate-zone-dossier-pdf.ts`, `EvidenceDrawer.tsx`, `dossier-generator.ts` | Next 15 async `params`, `NaN` handling, wrong ensemble index, `.md` button label, hardcoded card stats | OPEN | Pending |
| AUD-013 | P1 | `mock/data.ts`, `GreenCoverPage.tsx`, `InfrastructurePage.tsx` | Mock 14 `PUNE_WARDS` (4/14 match), conflicting 14/15/23 ward counts, Green Cover persistence/export, shared checklist | OPEN | Pending |
| AUD-014 | P1 | `layout.tsx`, `AppLayout.tsx`, `PlanDrawer.tsx`, `plans/page.tsx`, `MapView.tsx` | Duplicate `PlanProvider`, `/plans` layout, missing sections, `alert()` stubs, `NEXT_PUBLIC_MAP_STYLE` mismatch | OPEN | Pending |
| AUD-015 | P1 | `spatial-validation.ts`, `geometry.ts`, `validation.ts` | Bounds first-vertex only, `MultiPolygon`/multi-geom gaps, silent `9999` catches, Turf units | OPEN | Pending |
| AUD-016 | P1 | `heat-engine/loader.ts`, `bridge-planner.ts`, `snapshot-loader.ts` | Synthetic QA fallback (`43800`), fake road synthesis, `fresh_hit` snapshot tag | OPEN | Pending |
| AUD-017 | P1 | `CityOverviewDashboard.tsx`, `src/app/legacy/method/page.tsx` | `/legacy` React hydration error (`en-IN` vs `en-US`), `/legacy/method` mobile overflow | OPEN | Reproduced in Playwright baseline |
| AUD-018 | P2 | `model_card.json`, `solar_model_card.json`, `green_loss.json`, UI, PDFs, `advisor.ts`, `heat-responder.ts` | Synthetic model/pipelines presented as empirical; fabricated `0.96°C` held-out RMSE | OPEN | Pending |
| AUD-019 | P2 | `scripts/pipeline/*.py`, `scripts/process_satellite_heat.py` | Real satellite dataset, spatial CV + independent test, causal bounds, green loss & solar physical model | OPEN | Pending |
| AUD-020 | P2 | Canonical totals & `11_CLAIMS_LEDGER.md` | Unified source for wards, population (`10.99M`), LST (`46.3°C`), NDVI (`0.514`), cells (`8,302`/`8,303`), stations | OPEN | Pending |
| AUD-021 | P3 | `vitest.config.ts`, `tests/*`, `requirements.txt` | Isolated SQLite test DB, Python deps & Windows runner fixes | IN PROGRESS | Baseline failed 11/59 suites |
| AUD-022 | P3 | Client fetch dedupe, `LandingPage`, `MethodPage`, `GreenLossPage`, `map-performance` | Redundant `/api/model-card` & `/api/plans` fetches, stale copy (`PCCOE`, `~600`, `2023 vs 2024`), perf thresholds | OPEN | Baseline Playwright + Vitest measured |
