import { isCitySave, type CitySave } from './CitySaveFormat';

const MANUAL_KEY = 'aktau-save';
const HISTORY_KEY = 'aktau-checkpoints';
export const CHECKPOINT_LIMIT = 3;
export const CHECKPOINT_INTERVAL = 5;

export interface SavePoint {
  id: string;
  source: 'manual' | 'checkpoint';
  day: number;
  population: number;
  campaignWon: boolean;
  savedAt: number;
  waterRepairDays: number | null;
  heatRepairDays: number | null;
  manualFingerprint?: number;
}

interface Checkpoint {
  id: string;
  city: CitySave;
}

export interface CheckpointHistory {
  cityId: string;
  updatedAt: number;
  entries: Checkpoint[];
}

export function newSaveId(): string {
  return globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
}

function readJSON(raw: string | null): unknown {
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

export function readManualSave(): CitySave | null {
  try {
    const data = readJSON(localStorage.getItem(MANUAL_KEY));
    return isCitySave(data) ? data : null;
  } catch { return null; }
}

export function writeManualSave(data: CitySave): void {
  localStorage.setItem(MANUAL_KEY, JSON.stringify(data));
}

export function deleteManualSave(): void {
  localStorage.removeItem(MANUAL_KEY);
}

export function readHistory(): { raw: string | null; history: CheckpointHistory | null } {
  const raw = localStorage.getItem(HISTORY_KEY);
  const value = readJSON(raw);
  if (!value || typeof value !== 'object') return { raw, history: null };
  const { cityId, updatedAt, entries } = value as Partial<CheckpointHistory>;
  if (!cityId || typeof cityId !== 'string' || typeof updatedAt !== 'number' ||
      !Number.isSafeInteger(updatedAt) || updatedAt < 0 || !Array.isArray(entries)) return { raw, history: null };
  const valid: Checkpoint[] = [];
  for (const entry of entries.slice(0, CHECKPOINT_LIMIT)) {
    if (entry && typeof entry.id === 'string' && entry.id && !valid.some(e => e.id === entry.id) &&
      isCitySave(entry.city) && entry.city.cityId === cityId) valid.push(entry);
  }
  return { raw, history: { cityId, updatedAt, entries: valid } };
}

// Keep the index and its three snapshots in one atomic storage write. Compare the last
// observed value so a tab that was left running won't replace a newer city's history.
export function writeHistory(history: CheckpointHistory, expected: string | null): string | null {
  if (localStorage.getItem(HISTORY_KEY) !== expected) return null;
  const raw = JSON.stringify(history);
  localStorage.setItem(HISTORY_KEY, raw);
  return raw;
}

export function withCheckpoint(entries: Checkpoint[], city: CitySave): Checkpoint[] {
  const eligible = entries.filter(entry => entry.city.day < city.day);
  const next = [{ id: newSaveId(), city }, ...eligible].slice(0, CHECKPOINT_LIMIT);
  // Keep a way back before overlapping water and heating emergencies until both clear.
  if ((city.waterRepairDays != null || city.heatRepairDays != null) &&
      next.every(entry => entry.city.waterRepairDays != null || entry.city.heatRepairDays != null)) {
    const healthy = eligible.find(entry => entry.city.waterRepairDays == null && entry.city.heatRepairDays == null);
    if (healthy) next[next.length - 1] = healthy;
  }
  return next;
}

function point(source: SavePoint['source'], id: string, city: CitySave): SavePoint {
  return {
    source, id, day: city.day, population: city.resources.population, savedAt: city.savedAt ?? 0,
    campaignWon: city.districtEstablished === true,
    waterRepairDays: city.waterRepairDays ?? null, heatRepairDays: city.heatRepairDays ?? null,
    manualFingerprint: source === 'manual' ? manualFingerprint(city) : undefined
  };
}

// Legacy manual saves have no timestamp or city ID. Identify the selected snapshot
// without retaining a full city in the title or leaving a stale picker pointed at a new run.
export function manualFingerprint(city: CitySave): number {
  const text = JSON.stringify(city);
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return hash >>> 0;
}

export function getManualSavePoint(): SavePoint | null {
  const manual = readManualSave();
  return manual ? point('manual', 'manual', manual) : null;
}

export function checkpointPoints(history: CheckpointHistory | null): SavePoint[] {
  return history?.entries.map(({ id, city }) => point('checkpoint', id, city)) ?? [];
}

function storedHistory(): CheckpointHistory | null {
  try { return readHistory().history; } catch { return null; }
}

export function listSavePoints(): SavePoint[] {
  const points = checkpointPoints(storedHistory());
  const manual = getManualSavePoint();
  if (manual) points.unshift(manual);
  return points.sort((a, b) => b.savedAt - a.savedAt);
}

export function resumeCandidates(): SavePoint[] {
  const history = storedHistory();
  const points = checkpointPoints(history);
  const manual = readManualSave();
  if (manual) {
    const saved = point('manual', 'manual', manual);
    if (!points.length || (history && manual.cityId === history.cityId && saved.savedAt >= history.updatedAt)) {
      points.unshift(saved);
    } else {
      points.push(saved);
    }
  }
  return points;
}

export function getResumePoint(): SavePoint | null {
  return resumeCandidates()[0] ?? null;
}
