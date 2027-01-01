import * as turf from "@turf/turf";
import type { Geometry } from "geojson";
import { StandardizedGeoFeature } from "@/server/providers/types";
import { calculateDistanceMeters } from "@/server/gis/geometry";

export interface ExtractedHostCandidate {
  id: string;
  name: string;
  category: "parking" | "fuel_station" | "commercial_retail";
  lat: number;
  lng: number;
  distanceM?: number;
  source: string;
}

export interface ExtractedEvMapContext {
  roads: Array<{ id: string; name: string; geometry: Geometry }>;
  hosts: ExtractedHostCandidate[];
  powerFeatures: Array<{ id: string; name: string; lat: number; lng: number; voltage?: string }>;
}

export function getFeaturePoint(geom: Geometry): { lat: number; lng: number } | null {
  try {
    if (geom.type === "Point" && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
      return { lng: geom.coordinates[0], lat: geom.coordinates[1] };
    }
    const c = turf.centroid({ type: "Feature", geometry: geom, properties: {} });
    const coords = c.geometry.coordinates;
    if (Array.isArray(coords) && coords.length >= 2 && Number.isFinite(coords[0]) && Number.isFinite(coords[1])) {
      return { lng: coords[0], lat: coords[1] };
    }
    return null;
  } catch {
    return null;
  }
}

function classifyHostCategory(f: StandardizedGeoFeature): ExtractedHostCandidate["category"] | null {
  const tags = f.rawTags || {};
  const sub = (f.subCategory || "").toLowerCase();
  const amenity = (tags.amenity || "").toLowerCase();
  const shop = (tags.shop || "").toLowerCase();
  const building = (tags.building || "").toLowerCase();
  const landuse = (tags.landuse || "").toLowerCase();

  if (amenity === "fuel" || sub === "fuel") {
    return "fuel_station";
  }
  if (amenity === "parking" || sub === "parking") {
    return "parking";
  }
  if (
    sub === "commercial" ||
    sub === "retail" ||
    sub === "marketplace" ||
    shop === "mall" ||
    shop === "supermarket" ||
    building === "commercial" ||
    building === "retail" ||
    landuse === "commercial" ||
    landuse === "retail"
  ) {
    return "commercial_retail";
  }
  return null;
}

export function extractEvContextFromFeatures(
  features: StandardizedGeoFeature[],
  origin?: { lat: number; lng: number },
  fallbackSource = "OpenStreetMap (ODbL 1.0)"
): ExtractedEvMapContext {
  const roads: ExtractedEvMapContext["roads"] = [];
  const hosts: ExtractedHostCandidate[] = [];
  const powerFeatures: ExtractedEvMapContext["powerFeatures"] = [];
  const seenHosts = new Set<string>();

  for (const f of features) {
    if (f.category === "road" && f.geometry && roads.length < 120) {
      roads.push({
        id: f.id,
        name: f.label || f.rawTags?.name || "Road Corridor",
        geometry: f.geometry,
      });
      continue;
    }

    if (f.category === "power" && powerFeatures.length < 80) {
      const pt = getFeaturePoint(f.geometry);
      if (pt) {
        powerFeatures.push({
          id: f.id,
          name: f.label || f.rawTags?.name || "OSM Power Feature",
          lat: pt.lat,
          lng: pt.lng,
          voltage: f.rawTags?.voltage,
        });
      }
      continue;
    }

    const hostCat = classifyHostCategory(f);
    if (hostCat) {
      const pt = getFeaturePoint(f.geometry);
      if (!pt) continue;
      const dedupeKey = `${pt.lat.toFixed(4)}:${pt.lng.toFixed(4)}`;
      if (seenHosts.has(dedupeKey)) continue;
      seenHosts.add(dedupeKey);

      const distanceM = origin
        ? Math.round(calculateDistanceMeters(origin.lat, origin.lng, pt.lat, pt.lng))
        : undefined;

      hosts.push({
        id: f.id,
        name:
          f.label ||
          f.rawTags?.name ||
          (hostCat === "fuel_station"
            ? "OSM Fuel Station"
            : hostCat === "parking"
            ? "OSM Public Parking"
            : "OSM Commercial Host"),
        category: hostCat,
        lat: pt.lat,
        lng: pt.lng,
        ...(distanceM !== undefined ? { distanceM } : {}),
        source: f.sourceName || fallbackSource,
      });
    }
  }

  hosts.sort((a, b) => (a.distanceM ?? 0) - (b.distanceM ?? 0) || a.id.localeCompare(b.id));

  return {
    roads,
    hosts,
    powerFeatures,
  };
}
