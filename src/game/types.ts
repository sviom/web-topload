export interface GateOp {
  kind: 'add' | 'sub' | 'mul';
  value: number;
}

export type WeaponId = 'bow' | 'crossbow' | 'volley' | 'fire';

/** Something scheduled to come down the field toward the defence line. */
export type Spawn =
  | { type: 'gate'; at: number; x: number; op: GateOp }
  | { type: 'weapon'; at: number; x: number; weapon: WeaponId }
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
