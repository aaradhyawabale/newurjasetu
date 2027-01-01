"use client";

import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { CityId, CityConfig } from "@/config/cities";
import { ToolPageHeader } from "@/components/ui/ToolPageHeader";
import { TruthChip } from "@/components/ui/TruthChip";
import { Skeleton, ErrorState } from "@/components/ui/FeedbackStates";
import { EvPlannerMap, EvMapCharger, EvMapCandidate } from "@/components/map/EvPlannerMap";
import { usePlan } from "@/context/PlanContext";
import {
  Zap,
  Search,
  MapPin,
  AlertTriangle,
  ShieldAlert,
  Download,
  Bookmark,
  Plus,
  Trash2,
  FolderOpen,
  Scale,
  BatteryCharging,
  CheckCircle2,
  WifiOff,
  Loader2,
  Navigation,
} from "lucide-react";

const SAVED_EV_STORAGE_KEY = "urjasetu_saved_ev_evaluations_v1";

interface WeightProfileSummary {
  id: string;
  name: string;
  description: string;
  rationale: string;
  weights: Record<string, number>;
}

interface EvCityPayload {
  city: CityConfig;
  supportedCities: Array<{
    id: CityId;
    name: string;
    shortName: string;
    capabilities: CityConfig["capabilities"];
  }>;
  boundaryGeoJson: any | null;
  snapshotExtractedAt: string;
  snapshotSources: Array<{ provider: string; license: string; dataset: string }>;
  searchRadiiM: { r1: number; r2: number };
  weightProfiles: WeightProfileSummary[];
  existingChargers: EvMapCharger[];
  candidates: EvMapCandidate[];
  contextLayers: {
    roads: Array<{ id: string; name: string; geometry: any }>;
    hosts: EvMapCandidate[];
    powerFeatures: Array<{ id: string; name: string; lat: number; lng: number; voltage?: string }>;
  };
  disclaimers: {
    grid: string;
    gap: string;
    equity: string;
  };
}

interface EvAnalysisPayload {
  id: string;
  cityId: CityId;
  label: string;
  lat: number;
  lng: number;
  lengthM: number;
  widthM: number;
  bearingDeg: number;
  bayCount: number;
  chargerPowerKw: string;
  savedAt: string;
  report: any;
  capAttribution: {
    cappedAt: 24 | 65 | null;
    validationStatus: string;
    triggers: Array<{
      id: string;
      severity: string;
      category: string;
      label: string;
      description: string;
    }>;
  };
  nearestChargerGap: {
    distanceM: number | null;
    nearestStation: {
      name: string;
      operator?: string;
      distanceM: number;
      source: string;
      extractedAt: string;
    } | null;
    note: string;
  };
  suggestedHosts: EvMapCandidate[];
  contextLayers?: {
    roads: Array<{ id: string; name: string; geometry: any }>;
    hosts: EvMapCandidate[];
    powerFeatures: Array<{ id: string; name: string; lat: number; lng: number; voltage?: string }>;
  };
  snapshotExtractedAt: string;
  disclaimers: {
    grid: string;
    gap: string;
    equity: string;
  };
}

function getProfileScore(evaluation: EvAnalysisPayload, profileId: string): number {
  const profiles = evaluation.report?.sensitivity?.profiles;
  if (Array.isArray(profiles)) {
    const found = profiles.find((p: any) => p.profileId === profileId);
    if (found && typeof found.score === "number") return found.score;
  }
  return evaluation.report?.overall?.score ?? 0;
}

function getProvenanceForCriterion(c: any): "Measured" | "Modelled" | "Assumed" {
  if (c.sourceProvider?.includes("Open-Meteo") || c.id === "terrain_slope") return "Measured";
  if (c.sourceProvider?.includes("Overpass") || c.sourceProvider?.includes("Snapshot")) return "Measured";
  if (c.uncertaintyClassification === "estimated_proxy") return "Assumed";
  return "Modelled";
}

export const EvPlannerPage: React.FC = () => {
  const { addItem, openDrawer } = usePlan();
  const exportMapFnRef = useRef<(() => string | null) | null>(null);

  const [cityId, setCityId] = useState<CityId>("pune");
  const [cityData, setCityData] = useState<EvCityPayload | null>(null);
  const [cityLoading, setCityLoading] = useState(true);
  const [cityError, setCityError] = useState<string | null>(null);

  const [preferSnapshot, setPreferSnapshot] = useState(false);
  const [isOffline, setIsOffline] = useState(false);

  // Selected coordinates & optional footprint
  const [selectedCoords, setSelectedCoords] = useState<{ lat: number; lng: number; label: string } | null>(null);
  const [lengthM, setLengthM] = useState(25);
  const [widthM, setWidthM] = useState(15);
  const [bearingDeg, setBearingDeg] = useState(0);
  const [bayCount, setBayCount] = useState(6);
  const [chargerPowerKw, setChargerPowerKw] = useState<"22" | "60" | "120" | "240">("60");

  // Search box
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<Array<{ displayName: string; lat: number; lng: number }>>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  // Analysis state
  const [analyzing, setAnalyzing] = useState(false);
  const [analyzeError, setAnalyzeError] = useState<string | null>(null);
  const [activeEval, setActiveEval] = useState<EvAnalysisPayload | null>(null);
  const [activeProfileId, setActiveProfileId] = useState<string>("baseline");

  // Comparison (2-4 sites) + Saved locally (no forced login)
  const [comparedEvals, setComparedEvals] = useState<EvAnalysisPayload[]>([]);
  const [savedEvals, setSavedEvals] = useState<EvAnalysisPayload[]>([]);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;
    setIsOffline(!navigator.onLine);
    const onOffline = () => setIsOffline(true);
    const onOnline = () => setIsOffline(false);
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    try {
      const raw = localStorage.getItem(SAVED_EV_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) setSavedEvals(parsed);
      }
    } catch {
      // ignore localStorage read failure
    }
    return () => {
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, []);

  const loadCity = useCallback(async (targetCity: CityId) => {
    setCityLoading(true);
    setCityError(null);
    setAnalyzeError(null);
    try {
      const res = await fetch(`/api/ev/city?city=${encodeURIComponent(targetCity)}`);
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json.message || "Failed to load EV city workspace");
      }
      setCityData(json);
      // Pre-select center without firing analysis so user sees clean map first or clicks a candidate
      const firstCand = json.candidates?.[0];
      if (firstCand) {
        setSelectedCoords({ lat: firstCand.lat, lng: firstCand.lng, label: firstCand.name });
      } else {
        setSelectedCoords({
          lat: json.city.mapCenter.lat,
          lng: json.city.mapCenter.lng,
          label: `${json.city.shortName} Center`,
        });
      }
    } catch (err: any) {
      setCityError(err?.message || "Failed to load EV city configuration");
    } finally {
      setCityLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCity(cityId);
  }, [cityId, loadCity]);

  const runEvAnalysis = useCallback(
    async (lat: number, lng: number, label?: string, forceSnapshot = preferSnapshot) => {
      setAnalyzing(true);
      setAnalyzeError(null);
      setStatusBanner(null);
      const cleanLabel = label || `EV Site (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
      setSelectedCoords({ lat, lng, label: cleanLabel });

      try {
        const res = await fetch("/api/ev/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            city: cityId,
            lat,
            lng,
            lengthM,
            widthM,
            bearingDeg,
            bayCount,
            chargerPowerKw,
            gridDedicatedTransformer: true,
            label: cleanLabel,
            preferSnapshot: forceSnapshot || isOffline,
          }),
        });
        const json = await res.json();
        if (!res.ok) {
          throw new Error(json.message || json.error || `Analysis failed (HTTP ${res.status})`);
        }

        const payload: EvAnalysisPayload = {
          id: json.report?.placementSnapshot?.id || `ev_${Date.now()}`,
          cityId,
          label: json.report?.placementSnapshot?.label || cleanLabel,
          lat,
          lng,
          lengthM,
          widthM,
          bearingDeg,
          bayCount,
          chargerPowerKw,
          savedAt: new Date().toISOString(),
          report: json.report,
          capAttribution: json.capAttribution,
          nearestChargerGap: json.nearestChargerGap,
          suggestedHosts: json.suggestedHosts || [],
          contextLayers: json.contextLayers,
          snapshotExtractedAt: json.snapshotExtractedAt,
          disclaimers: json.disclaimers,
        };

        setActiveEval(payload);
      } catch (err: any) {
        setAnalyzeError(err?.message || "Failed to evaluate candidate EV site.");
      } finally {
        setAnalyzing(false);
      }
    },
    [cityId, lengthM, widthM, bearingDeg, bayCount, chargerPowerKw, preferSnapshot, isOffline]
  );

  // Evaluate default first candidate once cityData loads initially
  const didInitialAutoEval = useRef<string | null>(null);
  useEffect(() => {
    if (cityData && didInitialAutoEval.current !== cityData.city.id && cityData.candidates?.[0]) {
      didInitialAutoEval.current = cityData.city.id;
      const c = cityData.candidates[0];
      runEvAnalysis(c.lat, c.lng, c.name, true);
    }
  }, [cityData, runEvAnalysis]);

  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = searchQuery.trim();
    if (q.length < 2) return;
    setSearching(true);
    setSearchError(null);
    try {
      const res = await fetch(`/api/geocode?q=${encodeURIComponent(q)}&city=${cityId}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.message || "Search failed");
      const list = Array.isArray(json.results) ? json.results : Array.isArray(json.data) ? json.data : [];
      setSearchResults(list);
      if (list.length === 0) {
        setSearchError("No matching places found in study area or geocoder.");
      }
    } catch (err: any) {
      setSearchError(err?.message || "Geocoding unavailable");
    } finally {
      setSearching(false);
    }
  };

  const handleSaveLocally = () => {
    if (!activeEval) return;
    const next = [activeEval, ...savedEvals.filter((s) => s.id !== activeEval.id)].slice(0, 20);
    setSavedEvals(next);
    try {
      localStorage.setItem(SAVED_EV_STORAGE_KEY, JSON.stringify(next));
      setStatusBanner(`Saved "${activeEval.label}" locally (no login required).`);
    } catch {
      setStatusBanner("Could not write to localStorage; evaluation kept in active session.");
    }
  };

  const handleReopenSaved = (saved: EvAnalysisPayload) => {
    if (saved.cityId !== cityId) {
      setCityId(saved.cityId);
    }
    setSelectedCoords({ lat: saved.lat, lng: saved.lng, label: saved.label });
    setLengthM(saved.lengthM);
    setWidthM(saved.widthM);
    setBearingDeg(saved.bearingDeg);
    setBayCount(saved.bayCount);
    setChargerPowerKw((saved.chargerPowerKw as any) || "60");
    setActiveEval(saved);
    setAnalyzeError(null);
    setStatusBanner(`Reopened "${saved.label}" from local storage.`);
  };

  const handleDeleteSaved = (id: string) => {
    const next = savedEvals.filter((s) => s.id !== id);
    setSavedEvals(next);
    try {
      localStorage.setItem(SAVED_EV_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const handleAddToComparison = (evalItem: EvAnalysisPayload) => {
    setComparedEvals((prev) => {
      if (prev.some((x) => x.id === evalItem.id)) return prev;
      if (prev.length >= 4) {
        return [...prev.slice(1), evalItem];
      }
      return [...prev, evalItem];
    });
  };

  const handleAddToPlan = () => {
    if (!activeEval) return;
    const activeScore = getProfileScore(activeEval, activeProfileId);
    addItem({
      id: `ev_plan_${activeEval.id}`,
      title: `EV Hub: ${activeEval.label}`,
      subtitle: `${activeScore}/100 (${activeProfileId}) · ${bayCount} bays × ${chargerPowerKw} kW`,
      section: "infrastructure",
      metadata: {
        cityId: activeEval.cityId,
        lat: activeEval.lat,
        lng: activeEval.lng,
        score: activeScore,
        profileId: activeProfileId,
        nearestChargerM: activeEval.nearestChargerGap.distanceM,
        cappedAt: activeEval.capAttribution.cappedAt,
      },
    });
    openDrawer();
  };

  const handleExportPdf = async () => {
    if (!activeEval?.report) return;
    setExportingPdf(true);
    setAnalyzeError(null);
    try {
      const mapImage = exportMapFnRef.current ? exportMapFnRef.current() : null;
      const res = await fetch("/api/ev/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: activeEval.label,
          report: activeEval.report,
          ...(mapImage && mapImage.startsWith("data:image/png;base64,") ? { mapImage } : {}),
        }),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        throw new Error(errJson.message || `PDF export failed (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `UrjaSetu-EV-${activeEval.label.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 40)}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setStatusBanner("Exported PDF report matching current site evidence.");
    } catch (err: any) {
      setAnalyzeError(err?.message || "Failed to export EV PDF report.");
    } finally {
      setExportingPdf(false);
    }
  };

  // Dynamic ranking for compared sites under selected weighting profile
  const rankedComparisons = useMemo(() => {
    const baselineSorted = [...comparedEvals].sort(
      (a, b) => getProfileScore(b, "baseline") - getProfileScore(a, "baseline")
    );
    const baselineRankById = new Map<string, number>();
    baselineSorted.forEach((item, idx) => baselineRankById.set(item.id, idx + 1));

    const activeSorted = [...comparedEvals].sort(
      (a, b) =>
        getProfileScore(b, activeProfileId) - getProfileScore(a, activeProfileId) ||
        a.label.localeCompare(b.label)
    );

    return activeSorted.map((item, idx) => ({
      item,
      activeScore: getProfileScore(item, activeProfileId),
      activeRank: idx + 1,
      baselineRank: baselineRankById.get(item.id) ?? idx + 1,
    }));
  }, [comparedEvals, activeProfileId]);

  const activeProfileMeta = useMemo(() => {
    return (
      cityData?.weightProfiles.find((p) => p.id === activeProfileId) ||
      cityData?.weightProfiles[0] ||
      null
    );
  }, [cityData, activeProfileId]);

  const activeProfileResult = useMemo(() => {
    const list = activeEval?.report?.sensitivity?.profiles;
    if (!Array.isArray(list)) return null;
    return list.find((p: any) => p.profileId === activeProfileId) || list[0] || null;
  }, [activeEval, activeProfileId]);

  // Compute renormalized weights for displayed criteria (excluding missing criteria)
  const criteriaDisplayRows = useMemo(() => {
    if (!activeEval?.report?.criteria) return [];
    const criteria = activeEval.report.criteria as any[];
    const weightsMap = activeProfileMeta?.weights || {};
    const computedWeightSum = criteria.reduce((sum, c) => {
      if (!c.computed) return sum;
      const w = weightsMap[c.id] ?? c.weight ?? 0;
      return sum + w;
    }, 0);

    return criteria.map((c) => {
      const configuredW = weightsMap[c.id] ?? c.weight ?? 0;
      const effectiveW = c.computed && computedWeightSum > 0 ? configuredW / computedWeightSum : 0;
      const contrib =
        c.computed && typeof c.score === "number" ? Math.round(c.score * effectiveW * 10) / 10 : 0;
      return {
        ...c,
        configuredWeightPct: Math.round(configuredW * 100),
        effectiveWeightPct: Math.round(effectiveW * 100),
        effectiveContribution: contrib,
      };
    });
  }, [activeEval, activeProfileMeta]);

  if (cityLoading && !cityData) {
    return (
      <main className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-4">
        <Skeleton className="h-24 w-full" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Skeleton className="lg:col-span-7 h-[500px]" />
          <Skeleton className="lg:col-span-5 h-[500px]" />
        </div>
      </main>
    );
  }

  if (cityError || !cityData) {
    return (
      <main className="max-w-3xl mx-auto px-4 py-16">
        <ErrorState message={cityError || "Failed to load EV planner"} onRetry={() => loadCity(cityId)} />
      </main>
    );
  }

  const activeScore = activeEval ? getProfileScore(activeEval, activeProfileId) : null;
  const activeBand = activeProfileResult?.band || activeEval?.report?.overall?.band || "";
  const isStaleUsed = Boolean(
    activeEval?.report?.dataSources?.some((ds: any) => ds.status === "stale" || ds.isStale)
  );
  const mapHosts = activeEval?.contextLayers?.hosts?.length
    ? activeEval.contextLayers.hosts
    : cityData.contextLayers.hosts;
  const mapRoads = activeEval?.contextLayers?.roads?.length
    ? activeEval.contextLayers.roads
    : cityData.contextLayers.roads;
  const mapPower = activeEval?.contextLayers?.powerFeatures?.length
    ? activeEval.contextLayers.powerFeatures
    : cityData.contextLayers.powerFeatures;

  return (
    <main className="max-w-[1440px] mx-auto px-4 sm:px-6 lg:px-8 py-6 space-y-6 overflow-x-hidden">
      <ToolPageHeader
        title="EV Charging Station Siting Planner"
        purpose="Evaluate EV hub locations across 6 geospatial criteria, 4 policy weighting profiles, mandatory setback caps (24 / 65), and OSM charger gaps — with local save & PDF export requiring no login."
        steps={[
          "Choose a supported city (Pune default; PCMC & Nashik for EV/infra), then click the map, search a place, or pick an OSM host.",
          "Inspect all 6 criteria, missing-evidence weight exclusions, MSEDCL grid disclaimer, and any triggered 24 / 65 cap.",
          "Compare 2–4 sites across Balanced, Transit/Retail, Highway, and Equity profiles, save locally, and export a PDF matching the screen.",
        ]}
        dataUsed={[
          { label: `OSM Chargers (${cityData.existingChargers.length})`, type: "Measured" },
          { label: "Copernicus 3×3 DEM Slope", type: "Measured" },
          { label: "6-Criteria MCDA & Caps", type: "Modelled" },
          { label: "500 m / 2 km Norms & Weights", type: "Assumed" },
        ]}
        breadcrumbItems={[{ label: "EV Siting Planner" }]}
      />

      {/* City Capabilities & Offline Mode Bar */}
      <section className="bg-white rounded-2xl border border-slate-200 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-3 min-w-0 max-w-full">
          <label htmlFor="ev-city-select" className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Study Area:
          </label>
          <select
            id="ev-city-select"
            value={cityId}
            onChange={(e) => {
              didInitialAutoEval.current = null;
              setCityId(e.target.value as CityId);
            }}
            className="w-full sm:w-auto max-w-full min-w-0 px-3 py-1.5 rounded-lg border border-slate-300 text-sm font-semibold text-slate-900 bg-white focus:outline-none focus:ring-2 focus:ring-[#0F5C63]"
          >
            {cityData.supportedCities.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <span
            className={`text-xs px-2.5 py-1 rounded-md border ${
              cityData.city.capabilities.heatGrid
                ? "bg-emerald-50 text-emerald-900 border-emerald-200"
                : "bg-amber-50 text-amber-900 border-amber-200"
            }`}
          >
            {cityData.city.capabilities.availabilityNote}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <label className="inline-flex items-center gap-2 cursor-pointer text-slate-700 font-medium">
            <input
              type="checkbox"
              checked={preferSnapshot}
              onChange={(e) => setPreferSnapshot(e.target.checked)}
              className="rounded border-slate-300 text-[#0F5C63]"
            />
            <span>Use Dated Snapshot Only ({cityData.snapshotExtractedAt.slice(0, 10)})</span>
          </label>

          {(isOffline || isStaleUsed) && (
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-100 text-amber-900 font-semibold">
              <WifiOff className="w-3.5 h-3.5" />
              Cached Snapshot ({cityData.snapshotExtractedAt.slice(0, 10)})
            </span>
          )}
        </div>
      </section>

      {statusBanner && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
          <span>{statusBanner}</span>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Search, Map, Footprint & Candidate Benchmarks (7 cols) */}
        <div className="lg:col-span-7 space-y-4">
          {/* Place Search */}
          <form onSubmit={handleSearch} className="bg-white rounded-2xl border border-slate-200 p-3 flex flex-wrap gap-2 shadow-xs">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={`Search ${cityData.city.shortName} landmark, station, road...`}
                className="w-full pl-9 pr-3 py-2 text-sm border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0F5C63]"
              />
            </div>
            <button
              type="submit"
              disabled={searching}
              className="px-4 py-2 text-xs font-bold bg-[#0F5C63] hover:bg-[#0A3E43] text-white rounded-xl cursor-pointer disabled:opacity-50"
            >
              {searching ? "Searching..." : "Find Place"}
            </button>
          </form>

          {searchError && (
            <div className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              {searchError}
            </div>
          )}

          {searchResults.length > 0 && (
            <div className="bg-white rounded-xl border border-slate-200 p-2 space-y-1 max-h-40 overflow-y-auto shadow-xs">
              {searchResults.slice(0, 6).map((r, idx) => (
                <button
                  key={`${r.lat}-${r.lng}-${idx}`}
                  type="button"
                  onClick={() => {
                    setSearchResults([]);
                    runEvAnalysis(r.lat, r.lng, r.displayName.split(",")[0]);
                  }}
                  className="w-full text-left px-3 py-1.5 rounded-lg hover:bg-slate-50 text-xs text-slate-700 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="truncate">{r.displayName}</span>
                  <span className="font-mono text-[11px] text-[#0F5C63] shrink-0">Evaluate →</span>
                </button>
              ))}
            </div>
          )}

          {/* Interactive Map */}
          <EvPlannerMap
            center={cityData.city.mapCenter}
            zoom={cityData.city.defaultZoom}
            boundaryGeoJson={cityData.boundaryGeoJson}
            existingChargers={cityData.existingChargers}
            candidates={cityData.candidates}
            hosts={mapHosts}
            roads={mapRoads}
            powerFeatures={mapPower}
            selectedSite={
              selectedCoords
                ? { ...selectedCoords, lengthM, widthM, bearingDeg }
                : null
            }
            searchRadiiM={cityData.searchRadiiM}
            onSelectLocation={(lat, lng, label) => runEvAnalysis(lat, lng, label)}
            onMapExportReady={(fn) => {
              exportMapFnRef.current = fn;
            }}
          />

          {/* Footprint & Quick Benchmark Selectors */}
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-4 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#14212B]">
                Footprint &amp; Benchmark Example Sites ({cityData.city.shortName})
              </h2>
              {selectedCoords && (
                <span className="text-[11px] font-mono text-slate-500">
                  Pin: {selectedCoords.lat.toFixed(4)}, {selectedCoords.lng.toFixed(4)}
                </span>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
              <label className="space-y-1">
                <span className="text-slate-500 font-medium block">Length (m)</span>
                <input
                  type="number"
                  min={5}
                  max={250}
                  value={lengthM}
                  onChange={(e) => setLengthM(Math.max(5, Number(e.target.value) || 25))}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500 font-medium block">Width (m)</span>
                <input
                  type="number"
                  min={5}
                  max={250}
                  value={widthM}
                  onChange={(e) => setWidthM(Math.max(5, Number(e.target.value) || 15))}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500 font-medium block">Bearing (°)</span>
                <input
                  type="number"
                  min={0}
                  max={359}
                  value={bearingDeg}
                  onChange={(e) => setBearingDeg(Number(e.target.value) || 0)}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500 font-medium block">Bays</span>
                <input
                  type="number"
                  min={1}
                  max={64}
                  value={bayCount}
                  onChange={(e) => setBayCount(Math.max(1, Number(e.target.value) || 6))}
                  className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-slate-500 font-medium block">Charger (kW)</span>
                <select
                  value={chargerPowerKw}
                  onChange={(e) => setChargerPowerKw(e.target.value as any)}
                  className="w-full px-2 py-1.5 border border-slate-200 rounded-lg font-mono bg-white"
                >
                  <option value="22">22 kW AC</option>
                  <option value="60">60 kW DC</option>
                  <option value="120">120 kW DC</option>
                  <option value="240">240 kW DC</option>
                </select>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {cityData.candidates.map((cand) => (
                <button
                  key={cand.id}
                  type="button"
                  onClick={() => runEvAnalysis(cand.lat, cand.lng, cand.name)}
                  className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-slate-50 hover:bg-[#0F5C63]/10 hover:border-[#0F5C63] text-slate-800 transition-colors cursor-pointer"
                >
                  {cand.name}
                </button>
              ))}
              {selectedCoords && (
                <button
                  type="button"
                  disabled={analyzing}
                  onClick={() => runEvAnalysis(selectedCoords.lat, selectedCoords.lng, selectedCoords.label)}
                  className="ml-auto px-3.5 py-1.5 text-xs font-bold rounded-lg bg-[#0F5C63] hover:bg-[#0A3E43] text-white cursor-pointer disabled:opacity-50"
                >
                  {analyzing ? "Evaluating..." : "Re-evaluate Pin"}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Right Column: Evidence Panel, Score Caps, Profiles, Gap & Export (5 cols) */}
        <div className="lg:col-span-5 space-y-4">
          {analyzeError && (
            <div
              role="alert"
              className="p-4 rounded-2xl bg-red-50 border border-red-200 text-red-900 space-y-2 shadow-xs"
            >
              <div className="flex items-start gap-2 font-bold text-sm">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
                <span>Site Screening Blocked</span>
              </div>
              <p className="text-xs leading-relaxed">{analyzeError}</p>
              <button
                type="button"
                onClick={() =>
                  runEvAnalysis(
                    cityData.city.mapCenter.lat,
                    cityData.city.mapCenter.lng,
                    `${cityData.city.shortName} Center`
                  )
                }
                className="px-3 py-1.5 text-xs font-semibold bg-white border border-red-300 rounded-lg text-red-800 hover:bg-red-100 cursor-pointer"
              >
                Reset to {cityData.city.shortName} Study Center
              </button>
            </div>
          )}

          {analyzing ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-3 shadow-xs">
              <Loader2 className="w-8 h-8 text-[#0F5C63] animate-spin mx-auto" />
              <p className="text-sm font-semibold text-slate-800">
                Running 6-Criteria EV Spatial Analysis...
              </p>
              <p className="text-xs text-slate-500">
                Querying OSM features, 3×3 DEM slope, separation conflicts, and 4 weighting profiles.
              </p>
            </div>
          ) : !activeEval ? (
            <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center space-y-2 shadow-xs">
              <Zap className="w-8 h-8 text-[#0F5C63] mx-auto" />
              <h3 className="text-sm font-bold text-slate-900">Select a Candidate Location</h3>
              <p className="text-xs text-slate-500">
                Click anywhere on the map or choose a benchmark site to view suitability evidence.
              </p>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 shadow-xs">
              {/* Top Verdict */}
              <div className="flex items-start justify-between gap-3 border-b border-slate-100 pb-4">
                <div>
                  <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400 block">
                    {activeEval.cityId.toUpperCase()} EV Screening
                  </span>
                  <h2 className="text-lg font-extrabold text-[#14212B] leading-snug">
                    {activeEval.label}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Confidence: <strong>{activeEval.report.overall.confidence}%</strong> · Completeness:{" "}
                    <strong>{activeEval.report.overall.evidenceCompleteness}%</strong>
                  </p>
                </div>

                <div className="text-right shrink-0">
                  <div className="text-3xl font-black font-mono text-[#0F5C63]">
                    {activeScore}
                    <span className="text-sm font-semibold text-slate-400">/100</span>
                  </div>
                  <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-bold bg-slate-100 text-slate-800">
                    {activeBand}
                  </span>
                </div>
              </div>

              {/* Action Buttons (Save, Compare, Plan, PDF — NO forced login) */}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleSaveLocally}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 cursor-pointer"
                >
                  <Bookmark className="w-3.5 h-3.5 text-[#0F5C63]" />
                  Save Locally
                </button>
                <button
                  type="button"
                  onClick={() => handleAddToComparison(activeEval)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 cursor-pointer"
                >
                  <Scale className="w-3.5 h-3.5 text-sky-700" />
                  Add to Compare ({comparedEvals.length}/4)
                </button>
                <button
                  type="button"
                  onClick={handleAddToPlan}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-emerald-700" />
                  Add to Plan
                </button>
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={handleExportPdf}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg bg-[#0F5C63] hover:bg-[#0A3E43] text-white cursor-pointer disabled:opacity-50 ml-auto"
                >
                  <Download className="w-3.5 h-3.5" />
                  {exportingPdf ? "Exporting..." : "Export PDF"}
                </button>
              </div>

              {/* Mandatory Score Cap Banner (24 or 65) */}
              {activeEval.capAttribution.cappedAt !== null && (
                <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 space-y-2 text-xs">
                  <div className="flex items-center gap-2 font-bold text-red-900">
                    <ShieldAlert className="w-4 h-4 shrink-0 text-red-600" />
                    <span>
                      Mandatory Constraint Cap Triggered: Score capped at {activeEval.capAttribution.cappedAt}/100 (
                      {activeEval.capAttribution.validationStatus.toUpperCase()})
                    </span>
                  </div>
                  <ul className="list-disc pl-4 space-y-1 text-red-800">
                    {activeEval.capAttribution.triggers.slice(0, 4).map((t) => (
                      <li key={t.id}>
                        <strong>{t.category}</strong> ({t.severity}): {t.description || t.label}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Policy Weighting Profile Switcher */}
              <div className="space-y-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">
                  Policy Weighting Profile (Updates Score &amp; Ranks)
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  {cityData.weightProfiles.map((prof) => {
                    const profScore = getProfileScore(activeEval, prof.id);
                    const isSelected = prof.id === activeProfileId;
                    return (
                      <button
                        key={prof.id}
                        type="button"
                        onClick={() => setActiveProfileId(prof.id)}
                        className={`p-2 rounded-xl border text-left transition-all cursor-pointer ${
                          isSelected
                            ? "border-[#0F5C63] bg-[#0F5C63]/5 ring-1 ring-[#0F5C63]"
                            : "border-slate-200 hover:bg-slate-50"
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs font-bold text-slate-900">
                          <span className="truncate">{prof.name.replace(" Priority", "").replace("Standard ", "")}</span>
                          <span className="font-mono text-[#0F5C63]">{profScore}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
                {activeProfileId === "equity_gap" && (
                  <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-900">
                    <strong>Equity Data Disclosure:</strong> {activeEval.disclaimers.equity}
                  </div>
                )}
              </div>

              {/* Gap View Card */}
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
                <div className="flex items-center justify-between text-xs font-bold text-slate-900">
                  <span className="inline-flex items-center gap-1.5">
                    <BatteryCharging className="w-4 h-4 text-emerald-700" />
                    Nearest Known Charger Gap
                  </span>
                  <span className="font-mono text-[#0F5C63]">
                    {activeEval.nearestChargerGap.distanceM !== null
                      ? `${activeEval.nearestChargerGap.distanceM} m`
                      : "Unknown"}
                  </span>
                </div>
                {activeEval.nearestChargerGap.nearestStation && (
                  <p className="text-[11px] text-slate-600">
                    Closest mapped node: {activeEval.nearestChargerGap.nearestStation.name} (
                    {activeEval.nearestChargerGap.nearestStation.source},{" "}
                    {activeEval.nearestChargerGap.nearestStation.extractedAt.slice(0, 10)})
                  </p>
                )}
                <p className="text-[11px] font-medium text-amber-800">
                  Note: {activeEval.disclaimers.gap}
                </p>
              </div>

              {/* 6-Criteria Breakdown */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600">
                    6 EV Siting Criteria Breakdown
                  </h3>
                  <span className="text-[11px] text-slate-400">500 m optimal power benchmark</span>
                </div>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                  {criteriaDisplayRows.map((c) => (
                    <div key={c.id} className="p-3 text-xs space-y-1 bg-white">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900">{c.label}</span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <TruthChip type={getProvenanceForCriterion(c)} compact />
                          <span className="font-mono font-bold text-[#0F5C63]">
                            {c.computed ? `${c.score}/100` : "Missing"}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-between text-[11px] text-slate-600 gap-2">
                        <span>Raw: {c.value}</span>
                        <span className="font-mono">
                          {c.computed
                            ? `Wt ${c.effectiveWeightPct}% → +${c.effectiveContribution} pts`
                            : "Excluded from weights (missing evidence)"}
                        </span>
                      </div>
                      {c.id === "power_grid_proximity" && (
                        <p className="text-[11px] text-amber-800 font-medium pt-0.5">
                          {activeEval.disclaimers.grid}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Row: Real OSM Host Suggestions + Compare & Rank (2-4 Sites) + Saved Without Login */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Suggested OSM Hosts (strictly from real OSM parking / fuel / commercial) */}
        <section className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#14212B] flex items-center gap-2">
              <MapPin className="w-4 h-4 text-sky-600" />
              Real OSM Host Candidates (Parking / Fuel / Retail)
            </h2>
            <TruthChip type="Measured" compact />
          </div>
          <p className="text-xs text-slate-500">
            Deterministically extracted from mapped OpenStreetMap parking, fuel, and commercial features within 2 km.
          </p>
          {(!activeEval?.suggestedHosts || activeEval.suggestedHosts.length === 0) ? (
            <div className="p-4 rounded-xl bg-slate-50 text-xs text-slate-500 text-center">
              No mapped OSM parking, fuel, or commercial host nodes returned around current selection.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
              {activeEval.suggestedHosts.map((h) => (
                <div key={h.id} className="p-3 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate">{h.name}</div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      {(h.category || "host").replace("_", " ")} · {h.distanceM ?? "?"} m away
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => runEvAnalysis(h.lat, h.lng, h.name)}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-[#0F5C63] hover:text-white text-slate-800 font-semibold shrink-0 cursor-pointer transition-colors"
                  >
                    Evaluate
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Side-by-Side Comparison & Profile Ranking + Saved Locally */}
        <section className="lg:col-span-7 space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#14212B] flex items-center gap-2">
                <Scale className="w-4 h-4 text-[#0F5C63]" />
                Compare &amp; Rank Sites ({comparedEvals.length}/4 Selected)
              </h2>
              {comparedEvals.length > 0 && (
                <button
                  type="button"
                  onClick={() => setComparedEvals([])}
                  className="text-xs text-slate-500 hover:text-red-600 cursor-pointer"
                >
                  Clear All
                </button>
              )}
            </div>

            {rankedComparisons.length < 2 ? (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/70 text-xs text-slate-600">
                Evaluate sites and click <strong>Add to Compare</strong> on 2 to 4 locations to see live rank shifts across Balanced, Transit/Retail, Highway, and Equity profiles.
              </div>
            ) : (
              <div className="overflow-x-auto border border-slate-200 rounded-xl">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-slate-600 uppercase text-[10px]">
                    <tr>
                      <th className="px-3 py-2">Rank</th>
                      <th className="px-3 py-2">Site</th>
                      <th className="px-3 py-2">Active Score</th>
                      <th className="px-3 py-2">Charger Gap</th>
                      <th className="px-3 py-2">Grid Dist</th>
                      <th className="px-3 py-2">Cap / Status</th>
                      <th className="px-3 py-2"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rankedComparisons.map(({ item, activeScore: sc, activeRank, baselineRank }) => {
                      const rankDiff = baselineRank - activeRank;
                      const gridCrit = item.report.criteria.find((c: any) => c.id === "power_grid_proximity");
                      return (
                        <tr key={item.id} className="hover:bg-slate-50/70">
                          <td className="px-3 py-2 font-mono font-bold text-[#0F5C63]">
                            #{activeRank}
                            {rankDiff !== 0 && (
                              <span className={`ml-1 text-[10px] ${rankDiff > 0 ? "text-emerald-700" : "text-amber-700"}`}>
                                ({rankDiff > 0 ? `+${rankDiff}` : rankDiff})
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 font-semibold text-slate-900">{item.label}</td>
                          <td className="px-3 py-2 font-mono font-bold">{sc}/100</td>
                          <td className="px-3 py-2 font-mono">
                            {item.nearestChargerGap.distanceM !== null ? `${item.nearestChargerGap.distanceM}m` : "N/A"}
                          </td>
                          <td className="px-3 py-2 font-mono">{gridCrit?.value || "N/A"}</td>
                          <td className="px-3 py-2">
                            {item.capAttribution.cappedAt ? (
                              <span className="px-1.5 py-0.5 rounded bg-red-100 text-red-800 font-bold text-[10px]">
                                Cap {item.capAttribution.cappedAt}
                              </span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 font-semibold text-[10px]">
                                Pass
                              </span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              onClick={() => setComparedEvals((prev) => prev.filter((x) => x.id !== item.id))}
                              className="text-slate-400 hover:text-red-600 cursor-pointer"
                              aria-label={`Remove ${item.label} from comparison`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Saved EV Evaluations (No Forced Login) */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 shadow-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#14212B] flex items-center gap-2">
                <FolderOpen className="w-4 h-4 text-[#0F5C63]" />
                Saved EV Evaluations ({savedEvals.length})
              </h2>
              <span className="text-[11px] text-slate-500">Stored locally in browser · No login required</span>
            </div>

            {savedEvals.length === 0 ? (
              <p className="text-xs text-slate-500">
                No saved EV evaluations yet. Click <strong>Save Locally</strong> on any scored location to reopen later.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                {savedEvals.map((s) => (
                  <div key={s.id} className="p-3 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">{s.label}</div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {s.cityId.toUpperCase()} · {s.report.overall.score}/100 · {new Date(s.savedAt).toLocaleDateString("en-IN")}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleReopenSaved(s)}
                        className="px-2.5 py-1 rounded-lg bg-[#0F5C63]/10 text-[#0F5C63] font-semibold hover:bg-[#0F5C63]/20 cursor-pointer"
                      >
                        Reopen
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSaved(s.id)}
                        className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                        aria-label={`Delete saved ${s.label}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>
    </main>
  );
};
