import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { PUNE_WARDS } from "@/api/mock/data";

const ROOT = process.cwd();
const readSrc = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("Batch 5: P1 Layout, State, Hydration, Wards & Alert Stubs", () => {
  it("canonical PUNE_WARDS matches all 14 distinct ward names in public/data/priority/cells.json", () => {
    const raw = JSON.parse(
      fs.readFileSync(path.join(ROOT, "public/data/priority/cells.json"), "utf8")
    );
    const cells = Array.isArray(raw) ? raw : raw.cells || [];
    const actualWards = Array.from(
      new Set(cells.map((c: any) => c.ward).filter(Boolean))
    ).sort();
    expect(PUNE_WARDS.length).toBe(actualWards.length);
    expect([...PUNE_WARDS].sort()).toEqual(actualWards);
  });

  it("AppLayout does not duplicate PlanProvider and /plans routes use AppLayout", () => {
    const appLayout = readSrc("src/components/layout/AppLayout.tsx");
    expect(appLayout).not.toContain("<PlanProvider");

    const plansPage = readSrc("src/app/plans/page.tsx");
    expect(plansPage).toContain("<AppLayout");

    const planDetailPage = readSrc("src/app/plans/[id]/page.tsx");
    expect(planDetailPage).toContain("<AppLayout");
  });

  it("PlanDrawer and /plans render infrastructure and loss sections", () => {
    const drawer = readSrc("src/components/planner/PlanDrawer.tsx");
    expect(drawer).toContain("plan.sections.infrastructure");
    expect(drawer).toContain("plan.sections.loss");

    const plansPage = readSrc("src/app/plans/page.tsx");
    expect(plansPage).toContain("sections.loss");
  });

  it("no blocking window.alert() stubs remain in UI components or /plans", () => {
    const files = [
      "src/app/plans/page.tsx",
      "src/components/interventions/InterventionPlanningWorkspace.tsx",
      "src/components/priority/ZoneEvidenceDrawer.tsx",
      "src/components/scenarios/ScenarioComparisonModal.tsx",
    ];
    for (const rel of files) {
      const content = readSrc(rel);
      expect(content).not.toMatch(/\balert\s*\(/);
    }
  });

  it("GreenCoverPage removes hardcoded dead defaults, persists state, and supports export + bulk add to plan", () => {
    const gc = readSrc("src/components/pages/GreenCoverPage.tsx");
    expect(gc).not.toContain("['SITE-01', 'SITE-07']");
    expect(gc).toContain("localStorage");
    expect(gc).toContain("usePlan");
    expect(gc).toContain("handleExportBasket");
  });

  it("InfrastructurePage isolates checklist state per selectedSiteId", () => {
    const infra = readSrc("src/components/pages/InfrastructurePage.tsx");
    expect(infra).toContain("checklistsBySite");
  });

  it("MapView and LegacyMapView standardize NEXT_PUBLIC_MAP_STYLE", () => {
    const mv = readSrc("src/components/map/MapView.tsx");
    const lmv = readSrc("src/components/map/LegacyMapView.tsx");
    expect(mv).toMatch(/process\.env\.NEXT_PUBLIC_MAP_STYLE\b/);
    expect(lmv).toMatch(/process\.env\.NEXT_PUBLIC_MAP_STYLE\b/);
  });

  it("CityOverviewDashboard uses explicit locale in toLocaleString to prevent SSR hydration mismatch", () => {
    const dash = readSrc("src/components/dashboard/CityOverviewDashboard.tsx");
    const bareCalls = dash.match(/\.toLocaleString\(\s*\)/g) || [];
    expect(bareCalls).toEqual([]);
  });

  it("LandingPage and SiteLayout remove event-specific PCCOE branding and ~600 mock grid copy", () => {
    const layout = readSrc("src/components/layout/SiteLayout.tsx");
    const landing = readSrc("src/components/pages/LandingPage.tsx");
    expect(layout).not.toContain("PCCOE");
    expect(landing).not.toContain("PCCOE");
    expect(landing).not.toContain("~600 250m grid units");
  });
});
