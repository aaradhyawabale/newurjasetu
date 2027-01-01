/**
 * Centralized Municipal & Study-Area Configuration for UrjaSetu.
 * Single canonical source for city names, municipal authorities, boundaries,
 * map centers, data paths, and per-module data availability.
 */

export type CityId = "pune" | "pcmc" | "nashik";

export interface CityBbox {
  swLat: number;
  swLng: number;
  neLat: number;
  neLng: number;
}

export interface CityConfig {
  id: CityId;
  name: string;
  shortName: string;
  authority: string;
  state: string;
  mapCenter: { lat: number; lng: number };
  defaultZoom: number;
  bbox: CityBbox;
  dataPaths: {
    snapshotFile: string;
    boundaryFile: string | null;
    priorityCellsDir: string | null;
    greenLossFile: string | null;
    evStationsFile: string | null;
  };
  capabilities: {
    heatGrid: boolean;
    greenLoss: boolean;
    evSiting: boolean;
    infrastructureSiting: boolean;
    availabilityNote: string;
  };
}

export const DEFAULT_CITY_ID: CityId = "pune";

export const SUPPORTED_CITIES: Record<CityId, CityConfig> = {
  pune: {
    id: "pune",
    name: "Pune Municipal Corporation (PMC)",
    shortName: "Pune",
    authority: "Pune Municipal Corporation",
    state: "Maharashtra",
    mapCenter: { lat: 18.5204, lng: 73.8567 },
    defaultZoom: 12,
    bbox: {
      swLat: 18.42,
      swLng: 73.73,
      neLat: 18.63,
      neLng: 74.02,
    },
    dataPaths: {
      snapshotFile: "src/data/pune-snapshot.json",
      boundaryFile: "src/data/boundaries/pmc_candidate_boundary.geojson",
      priorityCellsDir: "public/data/priority/v2",
      greenLossFile: "public/data/priority/v2/green_loss.json",
      evStationsFile: "src/data/official/pmc_ev_stations.json",
    },
    capabilities: {
      heatGrid: true,
      greenLoss: true,
      evSiting: true,
      infrastructureSiting: true,
      availabilityNote: "Full 250m satellite heat grid, green-loss change, and EV/infrastructure datasets available.",
    },
  },
  pcmc: {
    id: "pcmc",
    name: "Pimpri-Chinchwad Municipal Corporation (PCMC)",
    shortName: "PCMC",
    authority: "Pimpri-Chinchwad Municipal Corporation",
    state: "Maharashtra",
    mapCenter: { lat: 18.6279, lng: 73.801 },
    defaultZoom: 12,
    bbox: {
      swLat: 18.58,
      swLng: 73.71,
      neLat: 18.73,
      neLng: 73.88,
    },
    dataPaths: {
      snapshotFile: "src/data/pcmc-snapshot.json",
      boundaryFile: null, // Embedded in pcmc-snapshot.json studyAreaBoundaryGeoJson
      priorityCellsDir: null,
      greenLossFile: null,
      evStationsFile: null,
    },
    capabilities: {
      heatGrid: false,
      greenLoss: false,
      evSiting: true,
      infrastructureSiting: true,
      availabilityNote: "EV & infrastructure siting snapshot available; 250m heat grid and green-loss layers are not available yet for PCMC.",
    },
  },
  nashik: {
    id: "nashik",
    name: "Nashik Municipal Corporation (NMC)",
    shortName: "Nashik",
    authority: "Nashik Municipal Corporation",
    state: "Maharashtra",
    mapCenter: { lat: 19.9975, lng: 73.7898 },
    defaultZoom: 12,
    bbox: {
      swLat: 19.9,
      swLng: 73.7,
      neLat: 20.1,
      neLng: 73.95,
    },
    dataPaths: {
      snapshotFile: "src/data/nashik-snapshot.json",
      boundaryFile: "src/data/boundaries/nmc_boundary.geojson",
      priorityCellsDir: null,
      greenLossFile: null,
      evStationsFile: null,
    },
    capabilities: {
      heatGrid: false,
      greenLoss: false,
      evSiting: true,
      infrastructureSiting: true,
      availabilityNote: "EV & infrastructure siting snapshot available; 250m heat grid and green-loss layers are not available yet for Nashik.",
    },
  },
};

export const CITY_LIST: CityConfig[] = [
  SUPPORTED_CITIES.pune,
  SUPPORTED_CITIES.pcmc,
  SUPPORTED_CITIES.nashik,
];

export function getCityConfig(cityId?: string | null): CityConfig {
  const normalized = (cityId || "").trim().toLowerCase() as CityId;
  return SUPPORTED_CITIES[normalized] || SUPPORTED_CITIES[DEFAULT_CITY_ID];
}

export function isValidCityId(cityId?: string | null): cityId is CityId {
  if (!cityId) return false;
  return cityId.trim().toLowerCase() in SUPPORTED_CITIES;
}
