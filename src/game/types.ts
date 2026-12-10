export interface GateOp {
  kind: 'add' | 'sub' | 'mul';
  value: number;
}

export type WeaponId = 'bow' | 'crossbow' | 'volley' | 'fire';

/** Something scheduled to come down the field toward the defence line. */
export type Spawn =
  /** small: one link of a +1 chain. lock: opens only once the barrier of that group is broken. */
  | { type: 'gate'; at: number; x: number; op: GateOp; small?: boolean; lock?: number }
  | { type: 'barrier'; at: number; x: number; hp: number; group: number }
  | { type: 'weapon'; at: number; x: number; weapon: WeaponId; lock?: number }
  | { type: 'enemy'; at: number; x: number; hp: number }
  | { type: 'boss'; at: number; x: number; hp: number; final: boolean };

export interface Stage {
  id: number;
  name: string;
  region: string;
  spawns: Spawn[];
  baseGold: number;
  incomePerHour: number;
}

export type BuildingId = 'barracks' | 'forge' | 'vault';
export type HeroId = 'knight' | 'archer' | 'merchant';
export type BattleMode = 'normal' | 'challenge';
