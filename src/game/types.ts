export type Side = 'left' | 'right';

export interface GateOp {
  kind: 'add' | 'sub' | 'mul' | 'div';
  value: number;
}

export type Row =
  | { type: 'gates'; y: number; left: GateOp; right: GateOp }
  | { type: 'enemy'; y: number; side: Side; count: number }
  | { type: 'tower'; y: number; side: Side; dps: number; range: number }
  | { type: 'sprint'; y: number; sprintSide: Side; other: GateOp };

export interface Stage {
  id: number;
  name: string;
  region: string;
  length: number;
  rows: Row[];
  defenders: number;
  baseGold: number;
  incomePerHour: number;
}

export type BuildingId = 'barracks' | 'forge' | 'vault';
export type HeroId = 'knight' | 'archer' | 'merchant';
export type BattleMode = 'normal' | 'challenge';
