import type { BattleOptions } from './battle';
import { CHALLENGE_START_TROOPS } from './levels';
import type { BattleMode, BuildingId, HeroId, Stage } from './types';
import type { SaveData } from './save';

export const MAX_BUILDING_LEVEL = 20;
export const OFFLINE_CAP_HOURS = 8;

export const BUILDINGS: Record<BuildingId, { name: string; baseCost: number; effect: (lv: number) => string }> = {
  barracks: { name: '병영', baseCost: 50, effect: (lv) => `시작 병력 +${lv * 2}` },
  forge: { name: '대장간', baseCost: 80, effect: (lv) => `성벽 공격력 +${lv * 5}%` },
  vault: { name: '금고', baseCost: 60, effect: (lv) => `전투 금화 +${lv * 5}%` },
};

export const HEROES: Record<HeroId, { name: string; icon: string; ability: string; unlockAt: number }> = {
  knight: { name: '기사', icon: '🛡️', ability: '시작 병력 +20%', unlockAt: 0 },
  archer: { name: '궁수대장', icon: '🏹', ability: '궁수탑 피해 −30%', unlockAt: 3 },
  merchant: { name: '상인', icon: '💰', ability: '전투 금화 +25%', unlockAt: 6 },
};

export function upgradeCost(building: BuildingId, level: number): number {
  return Math.round(BUILDINGS[building].baseCost * Math.pow(1.5, level));
}

export function heroUnlocked(hero: HeroId, conquered: number): boolean {
  return conquered >= HEROES[hero].unlockAt;
}

/** Challenge mode ignores upgrades and heroes so every record is set under the same conditions. */
export function battleOptions(save: SaveData, mode: BattleMode): BattleOptions {
  if (mode === 'challenge') return { startTroops: CHALLENGE_START_TROOPS, power: 1, towerDamage: 1 };
  const base = 10 + 2 * save.buildings.barracks;
  return {
    startTroops: Math.floor(base * (save.hero === 'knight' ? 1.2 : 1)),
    power: 1 + 0.05 * save.buildings.forge,
    towerDamage: save.hero === 'archer' ? 0.7 : 1,
  };
}

export function goldMultiplier(save: SaveData): number {
  return (1 + 0.05 * save.buildings.vault) * (save.hero === 'merchant' ? 1.25 : 1);
}

export function starsFor(stage: Stage, troopsLeft: number): number {
  if (troopsLeft >= stage.defenders * 0.5) return 3;
  if (troopsLeft >= stage.defenders * 0.2) return 2;
  return 1;
}

export function battleGold(stage: Stage, won: boolean, troopsLeft: number, save: SaveData): number {
  const raw = won ? stage.baseGold + Math.floor(troopsLeft) * 2 : stage.baseGold * 0.3;
  return Math.floor(raw * goldMultiplier(save));
}

/** Gold earned by conquered castles while away, capped at OFFLINE_CAP_HOURS. */
export function offlineGold(stages: Stage[], conquered: number, elapsedMs: number): number {
  const hours = Math.min(OFFLINE_CAP_HOURS, Math.max(0, elapsedMs) / 3_600_000);
  const perHour = stages.slice(0, conquered).reduce((sum, s) => sum + s.incomePerHour, 0);
  return Math.floor(perHour * hours);
}
