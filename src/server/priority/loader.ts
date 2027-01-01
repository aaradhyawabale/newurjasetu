import fs from 'fs';
import path from 'path';
import { 
  PriorityCell, 
  PriorityModelCard, 
  EnsembleStats,
  GreenLossDataset,
  GreenLossCell,
  WardGreenLossAggregate,
  SolarModelCard
} from './types';

export * from './types';

/**
 * Feature flag identifier for Priority Engine Mode
 */
export const FEATURE_FLAG_PRIORITY_MODE = 'NEXT_PUBLIC_PRIORITY_MODE';
export const FEATURE_FLAG_MODEL_VERSION = 'URJASETU_HEAT_MODEL_VERSION';

export function getActiveModelVersion(): 'v1' | 'v2' {
  const envVer = process.env.URJASETU_HEAT_MODEL_VERSION?.trim().toLowerCase();
  if (envVer === 'v1') return 'v1';
  if (envVer === 'v2') return 'v2';
  // Promote v2 automatically only if validated v2 artifacts exist on disk
  try {
    const v2Card = path.join(process.cwd(), 'public', 'data', 'priority', 'v2', 'model_card.json');
    if (fs.existsSync(v2Card)) {
      const parsed = JSON.parse(fs.readFileSync(v2Card, 'utf-8'));
      if (parsed?.is_validated === true) return 'v2';
    }
  } catch {
    // Fallback to v1
  }
  return 'v1';
}

export function getPriorityArtifactPaths() {
  const ver = getActiveModelVersion();
  const dir = ver === 'v2'
    ? path.join(process.cwd(), 'public', 'data', 'priority', 'v2')
    : path.join(process.cwd(), 'public', 'data', 'priority');
  return {
    version: ver,
    dir,
    cellsFile: path.join(dir, 'cells.json'),
    ensembleFile: path.join(dir, 'ensemble_effects.bin'),
    modelCardFile: path.join(dir, 'model_card.json'),
    greenLossFile: path.join(dir, 'green_loss.json'),
    solarModelCardFile: path.join(dir, 'solar_model_card.json'),
  };
}

/**
 * Check whether Priority Mode feature flag is enabled
 */
export function isPriorityModeEnabled(): boolean {
  const envVal = process.env.NEXT_PUBLIC_PRIORITY_MODE;
  if (!envVal) return false;
  const normalized = envVal.trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on';
}

/**
 * Path configuration for Priority Engine data artifacts
 */
export const PRIORITY_DATA_DIR = path.join(process.cwd(), 'public', 'data', 'priority');
export const CELLS_FILE = path.join(PRIORITY_DATA_DIR, 'cells.json');
export const ENSEMBLE_FILE = path.join(PRIORITY_DATA_DIR, 'ensemble_effects.bin');
export const MODEL_CARD_FILE = path.join(PRIORITY_DATA_DIR, 'model_card.json');
export const GREEN_LOSS_FILE = path.join(PRIORITY_DATA_DIR, 'green_loss.json');
export const SOLAR_MODEL_CARD_FILE = path.join(PRIORITY_DATA_DIR, 'solar_model_card.json');

/**
 * Number of Monte Carlo / physical ensemble members per 250m cell
 */
export const ENSEMBLE_MEMBERS_PER_CELL = 30;

// In-memory typed caches for high-throughput zero-copy reads (keyed by active version)
let cachedVersion: string | null = null;
let cachedCells: PriorityCell[] | null = null;
let cachedModelCard: PriorityModelCard | null = null;
let cachedEnsembleBuffer: Float32Array | null = null;
let cachedGreenLoss: GreenLossDataset | null = null;
let cachedSolarModelCard: SolarModelCard | null = null;

function ensureVersionCacheCoherence(): void {
  const active = getActiveModelVersion();
  if (cachedVersion && cachedVersion !== active) {
    clearPriorityCache();
  }
  cachedVersion = active;
}

/**
 * Reset server-side memory caches (useful during tests or hot-reloading)
 */
export function clearPriorityCache(): void {
  cachedVersion = null;
  cachedCells = null;
  cachedModelCard = null;
  cachedEnsembleBuffer = null;
  cachedGreenLoss = null;
  cachedSolarModelCard = null;
}

/**
 * Check whether all required Priority Engine artifact files exist on disk
 */
export function isPriorityDataAvailable(): boolean {
  try {
    const p = getPriorityArtifactPaths();
    return (
      fs.existsSync(p.cellsFile) &&
      fs.existsSync(p.ensembleFile) &&
      fs.existsSync(p.modelCardFile)
    );
  } catch {
    return false;
  }
}

/**
 * Synchronously load and parse 250m priority cells from cells.json
 */
export function getPriorityCellsSync(): PriorityCell[] {
  ensureVersionCacheCoherence();
  if (cachedCells) {
    return cachedCells;
  }

  const { cellsFile } = getPriorityArtifactPaths();
  if (!fs.existsSync(cellsFile)) {
    throw new Error(
      `Priority cells artifact not found at ${cellsFile}. Ensure cells.json exists.`
    );
  }

  const raw = fs.readFileSync(cellsFile, 'utf-8');
  const parsed = JSON.parse(raw);

  if (!Array.isArray(parsed)) {
    throw new Error(`Invalid cells.json format: expected an array of PriorityCell objects.`);
  }

  // Strictly enforce typed schema and preserve null for unknown metrics
  cachedCells = parsed.map((item: any, idx: number): PriorityCell => {
    if (!item.id || !Array.isArray(item.centroid) || item.centroid.length !== 2) {
      throw new Error(`Invalid PriorityCell at index ${idx}: missing valid id or centroid.`);
    }

    return {
      id: String(item.id),
      centroid: [Number(item.centroid[0]), Number(item.centroid[1])],
      ward: String(item.ward || 'Unknown Ward'),
      population: item.population !== null && item.population !== undefined ? Number(item.population) : null,
      lst_mean: item.lst_mean !== null && item.lst_mean !== undefined ? Number(item.lst_mean) : null,
      lst_std: item.lst_std !== null && item.lst_std !== undefined ? Number(item.lst_std) : null,
      n_obs: typeof item.n_obs === 'number' ? item.n_obs : 0,
      ndvi: item.ndvi !== null && item.ndvi !== undefined ? Number(item.ndvi) : null,
      built_frac: item.built_frac !== null && item.built_frac !== undefined ? Number(item.built_frac) : null,
      greenable_ha: item.greenable_ha !== null && item.greenable_ha !== undefined ? Number(item.greenable_ha) : null,
      burden: item.burden !== null && item.burden !== undefined ? Number(item.burden) : null,
      cooling_mean: item.cooling_mean !== null && item.cooling_mean !== undefined ? Number(item.cooling_mean) : null,
      cooling_p10: item.cooling_p10 !== null && item.cooling_p10 !== undefined ? Number(item.cooling_p10) : null,
      cooling_p90: item.cooling_p90 !== null && item.cooling_p90 !== undefined ? Number(item.cooling_p90) : null,
      heat_excess_celsius: item.heat_excess_celsius !== null && item.heat_excess_celsius !== undefined ? Number(item.heat_excess_celsius) : null,
      solar_penalty_mean: item.solar_penalty_mean !== null && item.solar_penalty_mean !== undefined ? Number(item.solar_penalty_mean) : null,
      solar_penalty_p10: item.solar_penalty_p10 !== null && item.solar_penalty_p10 !== undefined ? Number(item.solar_penalty_p10) : null,
      solar_penalty_p90: item.solar_penalty_p90 !== null && item.solar_penalty_p90 !== undefined ? Number(item.solar_penalty_p90) : null,
    };
  });

  return cachedCells;
}

/**
 * Asynchronously load 250m priority cells from cells.json
 */
export async function loadPriorityCells(): Promise<PriorityCell[]> {
  return getPriorityCellsSync();
}

/**
 * Synchronously load priority model card from model_card.json
 */
export function getPriorityModelCardSync(): PriorityModelCard {
  ensureVersionCacheCoherence();
  if (cachedModelCard) {
    return cachedModelCard;
  }

  const { modelCardFile } = getPriorityArtifactPaths();
  if (!fs.existsSync(modelCardFile)) {
    throw new Error(
      `Priority model card not found at ${modelCardFile}. Ensure model_card.json exists.`
    );
  }

  const raw = fs.readFileSync(modelCardFile, 'utf-8');
  cachedModelCard = JSON.parse(raw) as PriorityModelCard;
  return cachedModelCard;
}

/**
 * Asynchronously load priority model card from model_card.json
 */
export async function loadPriorityModelCard(): Promise<PriorityModelCard> {
  return getPriorityModelCardSync();
}

/**
 * Synchronously load binary Float32 ensemble cooling predictions
 * File format: IEEE 754 32-bit floats, length = num_cells * 30
 */
export function getEnsembleEffectsSync(): Float32Array {
  ensureVersionCacheCoherence();
  if (cachedEnsembleBuffer) {
    return cachedEnsembleBuffer;
  }

  const { ensembleFile } = getPriorityArtifactPaths();
  if (!fs.existsSync(ensembleFile)) {
    throw new Error(
      `Priority ensemble binary not found at ${ensembleFile}. Ensure ensemble_effects.bin exists.`
    );
  }

  const fileBuffer = fs.readFileSync(ensembleFile);

  // Validate byte length is divisible by 4 (Float32) and by 30 (members)
  if (fileBuffer.byteLength % (ENSEMBLE_MEMBERS_PER_CELL * 4) !== 0) {
    console.warn(
      `[PriorityLoader] Warning: ensemble_effects.bin length (${fileBuffer.byteLength} bytes) is not an exact multiple of 30 Float32s (120 bytes).`
    );
  }

  // Create Float32Array from Node Buffer
  cachedEnsembleBuffer = new Float32Array(
    fileBuffer.buffer,
    fileBuffer.byteOffset,
    Math.floor(fileBuffer.byteLength / 4)
  );

  return cachedEnsembleBuffer;
}

/**
 * Asynchronously load binary Float32 ensemble cooling predictions
 */
export async function loadEnsembleEffects(): Promise<Float32Array> {
  return getEnsembleEffectsSync();
}

/**
 * Retrieve the 30-member predicted cooling ensemble array for a specific cell index
 * 
 * @param cellIndex 0-indexed position corresponding to cell in cells.json
 * @returns Float32Array of length 30, or null if out of range or unsimulated
 */
export function getCellEnsemble(cellIndex: number): Float32Array | null {
  if (cellIndex < 0) return null;

  const buffer = getEnsembleEffectsSync();
  const startIndex = cellIndex * ENSEMBLE_MEMBERS_PER_CELL;
  const endIndex = startIndex + ENSEMBLE_MEMBERS_PER_CELL;

  if (endIndex > buffer.length) {
    return null;
  }

  // Extract subarray view (zero-copy)
  const cellSlice = buffer.subarray(startIndex, endIndex);

  // If the cell contains all NaNs, it indicates unmeasured/unsimulated cell
  let validCount = 0;
  for (let i = 0; i < cellSlice.length; i++) {
    if (!Number.isNaN(cellSlice[i])) {
      validCount++;
    }
  }

  if (validCount === 0) {
    return null;
  }

  return cellSlice;
}

/**
 * Calculate distribution statistics for a cell's 30-member ensemble
 */
export function getCellEnsembleStats(cellIndexOrId: number | string): EnsembleStats | null {
  const cells = getPriorityCellsSync();
  const cellIndex = typeof cellIndexOrId === 'string'
    ? cells.findIndex(c => c.id === cellIndexOrId)
    : cellIndexOrId;

  if (cellIndex < 0 || cellIndex >= cells.length) {
    return null;
  }

  const cell = cells[cellIndex];
  const ensemble = getCellEnsemble(cellIndex);

  if (!ensemble) {
    return {
      cellIndex,
      cellId: cell.id,
      memberCount: 0,
      mean: null,
      p10: null,
      p90: null,
      min: null,
      max: null,
      spread: null,
      values: []
    };
  }

  const values: number[] = [];
  let sum = 0;

  for (let i = 0; i < ensemble.length; i++) {
    const val = ensemble[i];
    if (!Number.isNaN(val)) {
      values.push(val);
      sum += val;
    }
  }

  if (values.length === 0) {
    return {
      cellIndex,
      cellId: cell.id,
      memberCount: 0,
      mean: null,
      p10: null,
      p90: null,
      min: null,
      max: null,
      spread: null,
      values: []
    };
  }

  values.sort((a, b) => a - b);
  const mean = Number((sum / values.length).toFixed(2));
  const min = values[0];
  const max = values[values.length - 1];

  // 10th and 90th percentile estimation
  const p10Index = Math.min(values.length - 1, Math.max(0, Math.floor(values.length * 0.1)));
  const p90Index = Math.min(values.length - 1, Math.max(0, Math.floor(values.length * 0.9)));
  const p10 = values[p10Index];
  const p90 = values[p90Index];
  const spread = Number((p90 - p10).toFixed(2));

  return {
    cellIndex,
    cellId: cell.id,
    memberCount: values.length,
    mean,
    p10,
    p90,
    min,
    max,
    spread,
    values
  };
}

/**
 * Query a priority cell by its unique ID
 */
export function getPriorityCellById(id: string): PriorityCell | null {
  const cells = getPriorityCellsSync();
  return cells.find(c => c.id === id) || null;
}

/**
 * Query priority cells by PMC administrative ward
 */
export function getPriorityCellsByWard(ward: string): PriorityCell[] {
  const cells = getPriorityCellsSync();
  const normalized = ward.trim().toLowerCase();
  return cells.filter(c => c.ward.trim().toLowerCase() === normalized);
}

// Convenient export aliases
export const getModelCardSync = getPriorityModelCardSync;
export const getPriorityCellByIdSync = getPriorityCellById;

/**
 * Check whether the Green Loss artifact file exists on disk
 */
export function isGreenLossDataAvailable(): boolean {
  try {
    return fs.existsSync(getPriorityArtifactPaths().greenLossFile);
  } catch {
    return false;
  }
}

/**
 * Synchronously load and cache the Green Loss Watch dataset
 */
export function getGreenLossDataSync(): GreenLossDataset {
  ensureVersionCacheCoherence();
  if (cachedGreenLoss) {
    return cachedGreenLoss;
  }

  const { greenLossFile } = getPriorityArtifactPaths();
  if (!fs.existsSync(greenLossFile)) {
    throw new Error(
      `Green Loss dataset not found at ${greenLossFile}. Please run scripts/pipeline/green_loss.py first.`
    );
  }

  try {
    const raw = fs.readFileSync(greenLossFile, 'utf-8');
    const parsed = JSON.parse(raw) as GreenLossDataset;
    cachedGreenLoss = parsed;
    return parsed;
  } catch (err: any) {
    throw new Error(`Failed to parse Green Loss dataset: ${err.message}`);
  }
}

/**
 * Query a green loss cell by its unique ID
 */
export function getGreenLossCellById(id: string): GreenLossCell | null {
  const data = getGreenLossDataSync();
  return data.cells.find((c: GreenLossCell) => c.id === id) || null;
}

/**
 * Get ward-level green loss aggregates sorted by total loss area descending
 */
export function getGreenLossWardAggregatesSync(): WardGreenLossAggregate[] {
  const data = getGreenLossDataSync();
  return data.ward_aggregates;
}

/**
 * Check whether solar model card artifact exists on disk
 */
export function isSolarModelCardAvailable(): boolean {
  return fs.existsSync(getPriorityArtifactPaths().solarModelCardFile);
}

/**
 * Synchronously load and cache the Solar Heat Penalty model card
 */
export function getSolarModelCardSync(): SolarModelCard | null {
  ensureVersionCacheCoherence();
  if (cachedSolarModelCard) {
    return cachedSolarModelCard;
  }

  const { solarModelCardFile } = getPriorityArtifactPaths();
  if (!fs.existsSync(solarModelCardFile)) {
    return null;
  }

  try {
    const raw = fs.readFileSync(solarModelCardFile, 'utf-8');
    const parsed = JSON.parse(raw) as SolarModelCard;
    cachedSolarModelCard = parsed;
    return parsed;
  } catch (err: any) {
    console.error(`Failed to parse Solar model card: ${err.message}`);
    return null;
  }
}
