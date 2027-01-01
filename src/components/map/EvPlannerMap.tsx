"use client";

import React, { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import * as turf from "@turf/turf";
import { createFootprintPolygon } from "@/server/gis/geometry";
import { Layers, ZoomIn, ZoomOut, Maximize2, WifiOff } from "lucide-react";

export interface EvMapCharger {
  id: number | string;
  name: string;
  operator?: string;
  brand?: string;
  lat: number;
  lng: number;
  capacity?: number;
  socketType?: string;
  source: string;
  extractedAt: string;
}

export interface EvMapCandidate {
  id: string;
  name: string;
  lat: number;
  lng: number;
  category?: string;
  distanceM?: number;
  source?: string;
}

export interface EvMapProps {
  center: { lat: number; lng: number };
  zoom?: number;
  boundaryGeoJson: any | null;
  existingChargers: EvMapCharger[];
  candidates: EvMapCandidate[];
  hosts: EvMapCandidate[];
  roads: Array<{ id: string; name: string; geometry: any }>;
  powerFeatures: Array<{ id: string; name: string; lat: number; lng: number; voltage?: string }>;
  selectedSite: {
    lat: number;
    lng: number;
    lengthM: number;
    widthM: number;
    bearingDeg: number;
    label?: string;
  } | null;
  searchRadiiM: { r1: number; r2: number };
  onSelectLocation: (lat: number, lng: number, label?: string) => void;
  onMapExportReady?: (exportFn: () => string | null) => void;
}

const POSITRON_STYLE_URL =
  process.env.NEXT_PUBLIC_MAP_STYLE ||
  process.env.NEXT_PUBLIC_MAP_STYLE_URL ||
  "https://tiles.openfreemap.org/styles/positron";

const OSM_RASTER_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    "osm-tiles": {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      attribution: "&copy; OpenStreetMap contributors",
    },
  },
  layers: [
    {
      id: "osm-layer",
      type: "raster",
      source: "osm-tiles",
      minzoom: 0,
      maxzoom: 19,
    },
  ],
};

const BLANK_STYLE: maplibregl.StyleSpecification = {
  version: 8,
  sources: {},
  layers: [
    {
      id: "blank-bg",
      type: "background",
      paint: { "background-color": "#f1f5f9" },
    },
  ],
};

function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function normalizeBoundaryFeatures(boundaryGeoJson: any): GeoJSON.FeatureCollection {
  if (!boundaryGeoJson) return { type: "FeatureCollection", features: [] };
  if (boundaryGeoJson.type === "FeatureCollection") return boundaryGeoJson;
  if (boundaryGeoJson.type === "Feature") {
    return { type: "FeatureCollection", features: [boundaryGeoJson] };
  }
  if (boundaryGeoJson.type && boundaryGeoJson.coordinates) {
    return {
      type: "FeatureCollection",
      features: [{ type: "Feature", properties: {}, geometry: boundaryGeoJson }],
    };
  }
  return { type: "FeatureCollection", features: [] };
}

export const EvPlannerMap: React.FC<EvMapProps> = ({
  center,
  zoom = 12.5,
  boundaryGeoJson,
  existingChargers,
  candidates,
  hosts,
  roads,
  powerFeatures,
  selectedSite,
  searchRadiiM,
  onSelectLocation,
  onMapExportReady,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const onSelectRef = useRef(onSelectLocation);
  onSelectRef.current = onSelectLocation;

  const [mapReady, setMapReady] = useState(false);
  const [tileOffline, setTileOffline] = useState(false);
  const [showToggles, setShowToggles] = useState(false);

  const [layersVisible, setLayersVisible] = useState({
    boundary: true,
    chargers: true,
    rings: true,
    candidates: true,
    hosts: true,
    roads: true,
    power: true,
  });

  // Initialize MapLibre once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    let disposed = false;
    let fallbackStep = 0;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: POSITRON_STYLE_URL,
      center: [center.lng, center.lat],
      zoom,
      preserveDrawingBuffer: true,
      attributionControl: false,
    });

    mapRef.current = map;

    map.on("error", () => {
      if (disposed) return;
      if (fallbackStep === 0) {
        fallbackStep = 1;
        setTileOffline(true);
        try {
          map.setStyle(OSM_RASTER_STYLE);
        } catch {
          // ignore
        }
      } else if (fallbackStep === 1) {
        fallbackStep = 2;
        setTileOffline(true);
        try {
          map.setStyle(BLANK_STYLE);
        } catch {
          // ignore
        }
      }
    });

    const ensureSourcesAndLayers = () => {
      if (disposed || !map.isStyleLoaded()) return;

      const addEmptySource = (id: string) => {
        if (!map.getSource(id)) {
          map.addSource(id, {
            type: "geojson",
            data: { type: "FeatureCollection", features: [] },
          });
        }
      };

      [
        "ev-boundary",
        "ev-roads",
        "ev-rings",
        "ev-power",
        "ev-hosts",
        "ev-chargers",
        "ev-candidates",
        "ev-selected-footprint",
        "ev-selected-point",
      ].forEach(addEmptySource);

      if (!map.getLayer("ev-boundary-fill")) {
        map.addLayer({
          id: "ev-boundary-fill",
          type: "fill",
          source: "ev-boundary",
          paint: { "fill-color": "#0F5C63", "fill-opacity": 0.05 },
        });
      }
      if (!map.getLayer("ev-boundary-line")) {
        map.addLayer({
          id: "ev-boundary-line",
          type: "line",
          source: "ev-boundary",
          paint: {
            "line-color": "#0F5C63",
            "line-width": 2,
            "line-dasharray": [4, 3],
          },
        });
      }
      if (!map.getLayer("ev-roads-line")) {
        map.addLayer({
          id: "ev-roads-line",
          type: "line",
          source: "ev-roads",
          paint: {
            "line-color": "#64748b",
            "line-width": 2,
            "line-opacity": 0.65,
          },
        });
      }
      if (!map.getLayer("ev-rings-line")) {
        map.addLayer({
          id: "ev-rings-line",
          type: "line",
          source: "ev-rings",
          paint: {
            "line-color": ["match", ["get", "kind"], "r1", "#0F5C63", "#4F46E5"],
            "line-width": 2,
            "line-dasharray": [3, 2],
          },
        });
      }
      if (!map.getLayer("ev-power-pts")) {
        map.addLayer({
          id: "ev-power-pts",
          type: "circle",
          source: "ev-power",
          paint: {
            "circle-radius": 5,
            "circle-color": "#7C3AED",
            "circle-stroke-width": 1.5,
            "circle-stroke-color": "#ffffff",
          },
        });
      }
      if (!map.getLayer("ev-hosts-pts")) {
        map.addLayer({
          id: "ev-hosts-pts",
          type: "circle",
          source: "ev-hosts",
          paint: {
            "circle-radius": 5.5,
            "circle-color": "#0284C7",
            "circle-stroke-width": 1.5,
            "circle-stroke-color": "#ffffff",
          },
        });
      }
      if (!map.getLayer("ev-chargers-pts")) {
        map.addLayer({
          id: "ev-chargers-pts",
          type: "circle",
          source: "ev-chargers",
          paint: {
            "circle-radius": 6.5,
            "circle-color": "#059669",
            "circle-stroke-width": 2,
            "circle-stroke-color": "#ffffff",
          },
        });
      }
      if (!map.getLayer("ev-candidates-pts")) {
        map.addLayer({
          id: "ev-candidates-pts",
          type: "circle",
          source: "ev-candidates",
          paint: {
            "circle-radius": 7,
            "circle-color": "#D97706",
            "circle-stroke-width": 2,
            "circle-stroke-color": "#ffffff",
          },
        });
      }
      if (!map.getLayer("ev-selected-footprint-fill")) {
        map.addLayer({
          id: "ev-selected-footprint-fill",
          type: "fill",
          source: "ev-selected-footprint",
          paint: { "fill-color": "#0F5C63", "fill-opacity": 0.35 },
        });
      }
      if (!map.getLayer("ev-selected-footprint-line")) {
        map.addLayer({
          id: "ev-selected-footprint-line",
          type: "line",
          source: "ev-selected-footprint",
          paint: { "line-color": "#14212B", "line-width": 2.5 },
        });
      }
      if (!map.getLayer("ev-selected-point-circle")) {
        map.addLayer({
          id: "ev-selected-point-circle",
          type: "circle",
          source: "ev-selected-point",
          paint: {
            "circle-radius": 8,
            "circle-color": "#EF4444",
            "circle-stroke-width": 2.5,
            "circle-stroke-color": "#ffffff",
          },
        });
      }
    };

    map.on("style.load", () => {
      ensureSourcesAndLayers();
      setMapReady(true);
    });

    map.on("load", () => {
      ensureSourcesAndLayers();
      setMapReady(true);
      if (onMapExportReady) {
        onMapExportReady(() => {
          try {
            return map.getCanvas().toDataURL("image/png");
          } catch {
            return null;
          }
        });
      }
    });

    map.on("click", (e) => {
      const featureLayers = ["ev-chargers-pts", "ev-candidates-pts", "ev-hosts-pts"].filter((id) =>
        Boolean(map.getLayer(id))
      );
      const hits = featureLayers.length ? map.queryRenderedFeatures(e.point, { layers: featureLayers }) : [];

      if (hits.length > 0) {
        const hit = hits[0];
        const props = hit.properties || {};
        const coords = (hit.geometry as any)?.coordinates;
        const hitLng = Array.isArray(coords) ? Number(coords[0]) : e.lngLat.lng;
        const hitLat = Array.isArray(coords) ? Number(coords[1]) : e.lngLat.lat;

        if (hit.layer?.id === "ev-chargers-pts") {
          popupRef.current?.remove();
          popupRef.current = new maplibregl.Popup({ offset: 12 })
            .setLngLat([hitLng, hitLat])
            .setHTML(
              `<div class="text-xs space-y-1 max-w-[230px]">
                <div class="font-bold text-slate-900">${escapeHtml(props.name || "EV Charger")}</div>
                <div class="text-slate-600">${escapeHtml(props.operator || "Operator unrecorded")} · ${escapeHtml(props.socketType || "Socket N/A")}</div>
                <div class="text-[11px] text-emerald-700 font-medium">${escapeHtml(props.source || "OpenStreetMap (ODbL)")}</div>
                <div class="text-[10px] text-slate-500">Extracted: ${escapeHtml(String(props.extractedAt || "").slice(0, 10))}</div>
              </div>`
            )
            .addTo(map);
          return;
        }

        onSelectRef.current(hitLat, hitLng, props.name ? String(props.name) : undefined);
        return;
      }

      popupRef.current?.remove();
      onSelectRef.current(e.lngLat.lat, e.lngLat.lng);
    });

    ["ev-chargers-pts", "ev-candidates-pts", "ev-hosts-pts"].forEach((layerId) => {
      map.on("mouseenter", layerId, () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", layerId, () => {
        map.getCanvas().style.cursor = "";
      });
    });

    return () => {
      disposed = true;
      popupRef.current?.remove();
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-center when city changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    map.flyTo({ center: [center.lng, center.lat], zoom, duration: 750 });
  }, [center.lat, center.lng, zoom, mapReady]);

  // Sync GeoJSON data into map sources
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !map.isStyleLoaded()) return;

    const setData = (id: string, data: GeoJSON.FeatureCollection) => {
      const src = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
      if (src) src.setData(data);
    };

    setData("ev-boundary", normalizeBoundaryFeatures(boundaryGeoJson));

    setData("ev-roads", {
      type: "FeatureCollection",
      features: roads.map((r) => ({
        type: "Feature",
        properties: { id: r.id, name: r.name },
        geometry: r.geometry,
      })),
    });

    setData("ev-power", {
      type: "FeatureCollection",
      features: powerFeatures.map((p) => ({
        type: "Feature",
        properties: { id: p.id, name: p.name, voltage: p.voltage || "" },
        geometry: { type: "Point", coordinates: [p.lng, p.lat] },
      })),
    });

    setData("ev-hosts", {
      type: "FeatureCollection",
      features: hosts.map((h) => ({
        type: "Feature",
        properties: { id: h.id, name: h.name, category: h.category || "host" },
        geometry: { type: "Point", coordinates: [h.lng, h.lat] },
      })),
    });

    setData("ev-chargers", {
      type: "FeatureCollection",
      features: existingChargers.map((c) => ({
        type: "Feature",
        properties: {
          id: String(c.id),
          name: c.name,
          operator: c.operator || "",
          socketType: c.socketType || "",
          source: c.source,
          extractedAt: c.extractedAt,
        },
        geometry: { type: "Point", coordinates: [c.lng, c.lat] },
      })),
    });

    setData("ev-candidates", {
      type: "FeatureCollection",
      features: candidates.map((c) => ({
        type: "Feature",
        properties: { id: c.id, name: c.name },
        geometry: { type: "Point", coordinates: [c.lng, c.lat] },
      })),
    });

    if (selectedSite) {
      const r1Circle = turf.circle([selectedSite.lng, selectedSite.lat], searchRadiiM.r1 / 1000, {
        steps: 48,
        units: "kilometers",
        properties: { kind: "r1" },
      });
      const r2Circle = turf.circle([selectedSite.lng, selectedSite.lat], searchRadiiM.r2 / 1000, {
        steps: 64,
        units: "kilometers",
        properties: { kind: "r2" },
      });
      setData("ev-rings", {
        type: "FeatureCollection",
        features: [r1Circle as any, r2Circle as any],
      });

      const fp = createFootprintPolygon(
        selectedSite.lat,
        selectedSite.lng,
        selectedSite.lengthM,
        selectedSite.widthM,
        selectedSite.bearingDeg
      );
      setData("ev-selected-footprint", {
        type: "FeatureCollection",
        features: [fp as any],
      });
      setData("ev-selected-point", {
        type: "FeatureCollection",
        features: [
          {
            type: "Feature",
            properties: { label: selectedSite.label || "Selected EV Site" },
            geometry: { type: "Point", coordinates: [selectedSite.lng, selectedSite.lat] },
          },
        ],
      });
    } else {
      setData("ev-rings", { type: "FeatureCollection", features: [] });
      setData("ev-selected-footprint", { type: "FeatureCollection", features: [] });
      setData("ev-selected-point", { type: "FeatureCollection", features: [] });
    }
  }, [
    mapReady,
    boundaryGeoJson,
    existingChargers,
    candidates,
    hosts,
    roads,
    powerFeatures,
    selectedSite,
    searchRadiiM,
  ]);

  // Apply layer visibility toggles
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const toggle = (layerId: string, on: boolean) => {
      if (map.getLayer(layerId)) {
        map.setLayoutProperty(layerId, "visibility", on ? "visible" : "none");
      }
    };
    toggle("ev-boundary-fill", layersVisible.boundary);
    toggle("ev-boundary-line", layersVisible.boundary);
    toggle("ev-chargers-pts", layersVisible.chargers);
    toggle("ev-rings-line", layersVisible.rings);
    toggle("ev-candidates-pts", layersVisible.candidates);
    toggle("ev-hosts-pts", layersVisible.hosts);
    toggle("ev-roads-line", layersVisible.roads);
    toggle("ev-power-pts", layersVisible.power);
  }, [layersVisible, mapReady]);

  return (
    <div className="relative w-full h-[420px] sm:h-[520px] rounded-2xl overflow-hidden border border-slate-200 bg-slate-100 shadow-sm">
      <div ref={containerRef} className="w-full h-full" />

      {/* Offline / Fallback Basemap Notice */}
      {tileOffline && (
        <div className="absolute top-3 left-3 z-10 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50/95 border border-amber-300 text-[11px] font-medium text-amber-900 shadow-xs">
          <WifiOff className="w-3.5 h-3.5 shrink-0" />
          <span>Offline basemap canvas active (vector geometry &amp; snapshot layers remain interactive)</span>
        </div>
      )}

      {/* Map Controls */}
      <div className="absolute top-3 right-3 z-10 flex flex-col gap-1.5">
        <button
          type="button"
          onClick={() => mapRef.current?.zoomIn()}
          className="p-2 bg-white/95 hover:bg-white border border-slate-200 rounded-lg shadow-xs text-slate-700 cursor-pointer"
          aria-label="Zoom in"
        >
          <ZoomIn className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => mapRef.current?.zoomOut()}
          className="p-2 bg-white/95 hover:bg-white border border-slate-200 rounded-lg shadow-xs text-slate-700 cursor-pointer"
          aria-label="Zoom out"
        >
          <ZoomOut className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => mapRef.current?.flyTo({ center: [center.lng, center.lat], zoom })}
          className="p-2 bg-white/95 hover:bg-white border border-slate-200 rounded-lg shadow-xs text-slate-700 cursor-pointer"
          aria-label="Reset map center"
        >
          <Maximize2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => setShowToggles((v) => !v)}
          className="p-2 bg-white/95 hover:bg-white border border-slate-200 rounded-lg shadow-xs text-slate-700 cursor-pointer"
          aria-label="Toggle map layers"
        >
          <Layers className="w-4 h-4" />
        </button>
      </div>

      {/* Layer Toggles Popover */}
      {showToggles && (
        <div className="absolute top-3 right-14 z-20 w-56 bg-white/95 backdrop-blur-sm border border-slate-200 rounded-xl shadow-lg p-3 space-y-1.5 text-xs">
          <div className="font-bold text-slate-800 pb-1 border-b border-slate-100">Map Layers</div>
          {(
            [
              ["boundary", "Study Boundary"],
              ["chargers", "OSM Existing Chargers"],
              ["rings", "500 m & 2 km Search Rings"],
              ["candidates", "Benchmark Candidates"],
              ["hosts", "OSM Parking / Fuel / Retail"],
              ["roads", "Mapped Road Corridors"],
              ["power", "OSM Power Nodes"],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex items-center justify-between gap-2 cursor-pointer py-0.5">
              <span className="text-slate-700">{label}</span>
              <input
                type="checkbox"
                checked={layersVisible[key]}
                onChange={(e) => setLayersVisible((prev) => ({ ...prev, [key]: e.target.checked }))}
                className="rounded border-slate-300 text-[#0F5C63]"
              />
            </label>
          ))}
        </div>
      )}

      {/* Legend Bar */}
      <div className="absolute bottom-3 left-3 right-3 z-10 bg-white/95 backdrop-blur-sm border border-slate-200 rounded-xl px-3 py-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-700 shadow-xs">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block" />
          OSM EV Chargers ({existingChargers.length})
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-600 inline-block" />
          Benchmark Candidates
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-sky-600 inline-block" />
          OSM Parking/Commercial
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-violet-600 inline-block" />
          OSM Power Nodes
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-0.5 border-b-2 border-dashed border-[#0F5C63] inline-block" />
          {searchRadiiM.r1}m / {searchRadiiM.r2 / 1000}km Rings
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-red-500 inline-block" />
          Active Selection
        </span>
      </div>
    </div>
  );
};
