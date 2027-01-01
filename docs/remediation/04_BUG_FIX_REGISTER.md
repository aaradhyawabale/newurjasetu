# 04 Bug Fix Register

**Current Branch**: `fix/remediation` (base tag `pre-remediation` @ `70c0d17`)  
**Last Updated**: 2026-12-31  

## Next Actions
1. Execute **Batch 6 & 7 (Phase 4 & 4B — ML, Data, Science & Claims Ledger)**: immediately remove synthetic `0.96°C` held-out metrics & label prototype artifacts honestly across UI/PDFs/AI; probe Planetary Computer STAC; build versioned feature-flagged real-data pipeline & spatial CV + independent holdout evaluation; author `11_CLAIMS_LEDGER.md` & `05..07` reports.
2. Execute **Batch 8 (Phase 5 & 6 — Performance, Regression, Rehearsal & Final Reports)**: client dedupe, perf/test fixes, Playwright screenshot comparisons, timed demo rehearsal, and complete `03`, `08`, `09`, `10` reports with jury verdict.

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
| AUD-007 | P1 | `src/server/analysis-engine/engine.ts:1456` | `utility_power_proximity` switch fallthrough into `ev_gap_separation`; silent unknown-criterion `"Benchmark met"` default | FIXED | `tests/unit/engine-spatial-fixes.test.ts` + `tsc --noEmit` |
| AUD-008 | P1 | `src/server/analysis-engine/engine.ts:898-903,1147` | Commercial buildings double-counted inside residential catchment | FIXED | `tests/unit/engine-spatial-fixes.test.ts` (Transit `density_catchment` verified at 20 vs prior 30) |
| AUD-009 | P1 | `src/server/analysis-engine/engine.ts:1600-1604`, `infra-types.ts:811` | 4× impervious-radius denominator error (`250000` vs `1000000`) | FIXED | `tests/unit/engine-spatial-fixes.test.ts` (1km catchment denominator reconciled) |
| AUD-010 | P1 | `engine.ts:1496`, `infra-types.ts:1015` | `800m` vs `500m` power proximity mismatch; grid vs OSM omission bias | FIXED | `engine-spatial-fixes.test.ts` + explicit MSEDCL headroom & OSM EV omission bias warnings |
| AUD-011 | P1 | `src/api/client.ts`, `src/api/contract.ts`, `InterventionsPage.tsx` | Solar card key mismatch, mocked `compareInterventions`, fake `getSites`, silent mocks | FIXED | `tests/unit/batch4-honesty-fallbacks.test.ts` + `tsc --noEmit` + `next build` |
| AUD-012 | P1 | `zone/[id]/dossier-pdf/route.ts`, `generate-zone-dossier-pdf.ts`, `EvidenceDrawer.tsx`, `dossier-generator.ts`, `comparison-engine.ts`, `prioritisation-engine.ts` | Next 15 async `params`, `NaN` handling, `.md` button label, hardcoded card stats (`95.9%`/`0.91`/`46.3°C`/`0.514`) | FIXED | `batch4-honesty-fallbacks.test.ts` (PDF zlib+hex stream decode) + `zone-dossier-pdf-api.test.ts` |
| AUD-013 | P1 | `mock/data.ts`, `GreenCoverPage.tsx`, `InfrastructurePage.tsx`, `GreenLossPage.tsx` | Mock 14 `PUNE_WARDS` (4/14 match), Green Cover persistence/export/add-all, shared checklist, hardcoded 2023-2024 loss dates | FIXED | `batch5-layout-state-wards.test.ts` (14/14 canonical wards) + `verify_batch5.mjs` (`gcPersisted`, `checkedSite1!==checkedSite2`, `hasCanonicalWard`) |
| AUD-014 | P1 | `layout.tsx`, `AppLayout.tsx`, `PlanDrawer.tsx`, `plans/page.tsx`, `plans/[id]/page.tsx`, `MapView.tsx`, alert calls | Duplicate `PlanProvider`, `/plans` layout, missing `infrastructure`/`loss` sections, 7 `alert()` stubs, `NEXT_PUBLIC_MAP_STYLE` mismatch | FIXED | `batch5-layout-state-wards.test.ts` + `next build` + `verify_batch5.mjs` |
| AUD-015 | P1 | `spatial-validation.ts`, `geometry.ts`, `weight-profiles.ts`, `shadow-engine.ts`, `smart-fit.ts` | Bounds first-vertex only, `MultiPolygon`/multi-geom gaps, silent `union`/`buffer` catches, weight rounding (`0.999`) | FIXED | `engine-spatial-fixes.test.ts` + `numerical-verification.test.ts` (`pyproj`, `pvlib`, `scipy.optimize.milp` 1.531% gap) |
| AUD-016 | P1 | `heat-engine/loader.ts`, `bridge-planner.ts`, `snapshot-loader.ts`, `copilot/route.ts` | Synthetic QA fallback (`43800`), fake road synthesis, `fresh_hit` snapshot tag, unauth/static copilot bypass | FIXED | `batch4-honesty-fallbacks.test.ts` + `bridge-siting.test.ts` + `copilot-api.test.ts` + `copilot-nugen-contract.test.ts` |
| AUD-017 | P1 | `CityOverviewDashboard.tsx`, `src/app/legacy/method/page.tsx`, `SiteLayout.tsx`, `LandingPage.tsx` | `/legacy` React hydration error (`en-IN` vs `en-US`), `/legacy/method` mobile overflow, event branding & `~600` mock copy | FIXED | `verify_batch5.mjs` (`legacyErrors: []`, `legacyMethodOverflow: false`) + `batch5-layout-state-wards.test.ts` |
| AUD-018 | P2 | `model_card.json`, `solar_model_card.json`, `green_loss.json`, UI, PDFs, `advisor.ts`, `heat-responder.ts` | Synthetic model/pipelines presented as empirical; fabricated `0.96°C` held-out RMSE | OPEN | Pending |
| AUD-019 | P2 | `scripts/pipeline/*.py`, `scripts/process_satellite_heat.py` | Real satellite dataset, spatial CV + independent test, causal bounds, green loss & solar physical model | OPEN | Pending |
| AUD-020 | P2 | Canonical totals & `11_CLAIMS_LEDGER.md` | Unified source for wards, population (`10.99M`), LST (`46.3°C`), NDVI (`0.514`), cells (`8,302`/`8,303`), stations | OPEN | Pending |
| AUD-021 | P3 | `vitest.config.ts`, `tests/*`, `requirements.txt` | Isolated SQLite test DB, Python deps & Windows runner fixes | IN PROGRESS | Baseline failed 11/59 suites |
| AUD-022 | P3 | Client fetch dedupe, `LandingPage`, `MethodPage`, `GreenLossPage`, `map-performance` | Redundant `/api/model-card` & `/api/plans` fetches, stale copy (`PCCOE`, `~600`, `2023 vs 2024`), perf thresholds | OPEN | Baseline Playwright + Vitest measured |
