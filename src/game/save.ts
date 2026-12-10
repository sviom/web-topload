import type { BuildingId, HeroId } from './types';

export const SAVE_KEY = 'seongmun.save';
export const SAVE_VERSION = 1;

export interface SaveData {
  version: number;
  gold: number;
  buildings: Record<BuildingId, number>;
  hero: HeroId;
  /** Number of castles conquered, in order. */
  conquered: number;
  /** Best stars per stage, index = stage id − 1. */
  stars: number[];
  lastSeen: number;
  playerName: string;
}

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function newSave(now: number): SaveData {
  return {
    version: SAVE_VERSION,
    gold: 0,
    buildings: { barracks: 0, forge: 0, vault: 0 },
    hero: 'knight',
    conquered: 0,
    stars: [],
    lastSeen: now,
    playerName: '',
  };
}

/** Load a save, falling back to a fresh one when missing or unreadable. */
export function loadSave(store: KeyValueStore, now: number): SaveData {
  const raw = store.getItem(SAVE_KEY);
  if (!raw) return newSave(now);
  try {
    const data = JSON.parse(raw) as Partial<SaveData>;
    const base = newSave(now);
    // Version 1 is the only format so far; future versions migrate here.
    return {
      ...base,
      ...data,
      buildings: { ...base.buildings, ...(data.buildings ?? {}) },
      stars: Array.isArray(data.stars) ? data.stars : [],
      version: SAVE_VERSION,
    };
  } catch {
    return newSave(now);
  }
}

export function writeSave(store: KeyValueStore, save: SaveData): void {
  store.setItem(SAVE_KEY, JSON.stringify(save));
}
