# 09 UI & Regression Report

**Date**: 2027-01-01  
**Branch**: `fix/remediation` (base tag `pre-remediation` @ `70c0d17`)  
**Playwright Run Artifacts**:  
- Baseline report: `scratch/baseline_screenshots/baseline-report.json` (`next dev -p 3099`)  
- Final production report: `scratch/final_screenshots/phase6-report.json` (`next start -p 3197`, `BACKEND_URL=""`)

---

## 1. Baseline vs Final Route Sweep (14 Routes × Desktop `1440×900` & Mobile `390×844` = 28 Captures)

| Metric | Baseline (`70c0d17`) | Final (`fix/remediation` @ `a5f1a04`+) | Verdict |
|---|---|---|---|
| **Total Route × Viewport Visits** | 28 | 28 | **Matched** |
| **HTTP Non-200 Responses** | 0 | **0** (`non200Routes: []`) | **PASSED** |
| **Page / React Hydration Errors** | **2** (`desktop:/legacy`, `mobile:/legacy` — `en-IN` vs `en-US` number formatting) | **0** (`finalHydrationOrPageErrors: []`) | **FIXED** |
| **Mobile Horizontal Overflow (`390px`)** | **1** (`mobile:/legacy/method`) | **0** (`finalOverflows: []`) | **FIXED** |
| **Console `/api/` `4xx/5xx` Errors on Visit** | Duplicate `/api/plans` + up to 6–8 `/api/model-card` fetches; `401` noise on anonymous loads | **0** (`apiFailuresSummary: []`) | **FIXED** |
| **Blocking `alert()` Dialogs** | 7 `alert()` stubs (incl. `Compare Portfolios`, `InterventionPlanningWorkspace`, `ZoneEvidenceDrawer`, `ScenarioComparisonModal`) | **0** (`dialogsSeen: []`) | **FIXED** |

Routes verified at both `1440×900` and `390×844`:  
`/`, `/heat-planner`, `/green-loss`, `/interventions`, `/green-cover`, `/infrastructure`, `/solar`, `/method`, `/walkthrough`, `/plans`, `/login`, `/register`, `/legacy`, `/legacy/method`.

---

## 2. Functional & Visual Changes Justified

1. **`/plans` & `PlanDrawer` Integration (`AppLayout`, `plans/page.tsx`, `PlanDrawer.tsx`)**:
   - **Reason**: `/plans` and `/plans/[id]` previously rendered outside `AppLayout` (no site navbar/footer), had duplicate `<PlanProvider>`, omitted `infrastructure` and `loss` sections, threw `401 /api/plans` on anonymous visits, and `"Compare Portfolios"` opened an `alert()` stub.
   - **Change**: Consolidated `<PlanProvider>` in root `layout.tsx`, wrapped `/plans` pages in `AppLayout`, added `Infra` & `Loss` badges/sections, pre-checked `/api/auth/me?optional=1` before querying cloud plans, supported local plan duplication, and built a real `Portfolio Comparison` modal.
2. **Legacy Hydration & Mobile Overflow (`CityOverviewDashboard.tsx`, `/legacy/method/page.tsx`)**:
   - **Reason**: `1,09,98,192` vs `10,998,192` locale mismatch triggered React hydration errors on `/legacy`; `/legacy/method` overflowed horizontally at `390px` and later crashed on `v2/model_card.json` missing `sources` / `provenance_classification` keys.
   - **Change**: Enforced deterministic `'en-IN'` formatting (`toLocaleString('en-IN')`), constrained mobile flex/grid wrapping + `overflow-x-hidden`, guarded optional v1/v2 model-card fields, replaced hardcoded `95.9%` / Gandikota `-0.533%/°C` copy with live v2 / IEC 61215 data.
   - **Preserved Baseline Visual Note**: In `desktop__legacy.png`, the right-hand `"Ask AI Advisor"` button inside the compact legacy top bar still sits tightly at the right edge at `1440px`, matching the original pre-remediation layout.
3. **Truthfulness, Provenance & Interactive State Fixes**:
   - **`EvidenceDrawer.tsx`**: Renamed `"Download Dossier (.md)"` button to `.pdf` matching real `application/pdf` (`%PDF-`, `7,492` bytes verified).
   - **`GreenCoverPage.tsx`**: Fixed wrong default site IDs, persisted basket in `localStorage`, added JSON `Export Basket` and bulk `Add to Plan`.
   - **`InfrastructurePage.tsx`**: Isolated checklist state per site (`checklistsBySite`), guarded null cooling numbers (`"Not available"`), and reconciled all 14 ward names (`src/api/mock/data.ts`) with canonical `cells.json` wards (`Kasba Vishrambaugwada`).
   - **`SolarSimulatorPage.tsx`, `GreenLossPage.tsx`, `HeatPlannerPage.tsx`, `MethodPage.tsx`, `LandingPage.tsx`**: Replaced `R² = 0.995` SCADA claims with IEC 61215 (`-0.380 %/°C`), synced Green Loss dates/review framing (`vegetation change`), removed stale `"PCCOE"` / `"~600 grid units"` copy, and surfaced explicit fallback/provenance labels.

---

## 3. Interactive & Security Flows Verified (`phase6-report.json`)
- **Heat Planner (`Kasba Vishrambaugwada`)**: Ward filter + zone evidence inspection + `.pdf` dossier download returned `200` (`application/pdf`, `%PDF-` signature, `7,492` bytes).
- **Green Cover**: Added basket item, reloaded page, verified `Greening Basket Summary (1 Sites)` persistence (`gcPersisted: true`, `gcHasExport: true`).
- **Infrastructure**: Checked first site checklist (`infraChk1: true`), switched to second site (`infraChk2: false`) confirming per-site isolation.
- **Plans Portfolio Comparison**: Duplicated local plan, selected 2 portfolios, opened `Portfolio Comparison` modal (`plansModalWorks: true`, `dialogsSeen: []`).
- **Security Checks in Live Production Server**: Unauthenticated `POST /api/copilot` (`401`), `POST /api/copilot/configure` (`401`), dummy offline-DB `POST /api/auth/login` (`500`, `loginLeaksDbUrl: false` — no raw DB URI leaked).

---

## 4. Timed 4-Minute Demo Rehearsal (Including Offline Behavior)
Executed end-to-end automated walkthrough on production `next start` (`port 3197`, `BACKEND_URL=""`):

| Step | Route(s) & Action | Duration | Result |
|---|---|---|---|
| `1_landing` | Load civic overview `/` | `967 ms` | **PASSED** |
| `2_heat_planner_optimize_and_pdf` | Load `/heat-planner`, switch ward to `Kothrud`, evaluate | `2,560 ms` | **PASSED** |
| `3_green_loss_review` | Load `/green-loss` change-detection workspace | `2,535 ms` | **PASSED** |
| `4_interventions_and_solar` | Inspect `/interventions` and `/solar` IEC 61215 derating | `1,741 ms` | **PASSED** |
| `5_plans_and_legacy` | Load `/plans` portfolio & `/legacy` cockpit | `3,207 ms` | **PASSED** |
| `6_offline_resilience_check` | Enable Chromium `context.setOffline(true)` and navigate `/heat-planner` | `92 ms` | **PASSED** (`offlineHandledGracefully: true`, zero uncaught crashes) |
| **Total Rehearsal Elapsed Time** | Full 6-step product walkthrough | **`11.10 s`** (`11,102 ms`) | **PASSED** (`under240sBudget: true`; leaves >3m 45s for live verbal narration in a 4-min demo) |
