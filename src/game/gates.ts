import type { GateOp, WeaponId } from './types';

export function applyGate(troops: number, op: GateOp): number {
  const t = Math.floor(troops);
  switch (op.kind) {
    case 'add':
      return t + op.value;
    case 'sub':
      return Math.max(0, t - op.value);
    case 'mul':
      return t * op.value;
  }
}

/** Shooting a gate makes it one better: +3 → +4, −2 → −1, −1 → +0. Multiply gates do not change. */
export function improveGate(op: GateOp): GateOp {
  if (op.kind === 'add') return { kind: 'add', value: op.value + 1 };
  if (op.kind === 'sub') return op.value <= 1 ? { kind: 'add', value: 0 } : { kind: 'sub', value: op.value - 1 };
  return op;
}

export function gateLabel(op: GateOp): string {
  switch (op.kind) {
    case 'add':
      return `+${op.value}`;
    case 'sub':
      return `−${op.value}`;
    case 'mul':
      return `×${op.value}`;
  }
}

export function isGoodGate(op: GateOp): boolean {
  return op.kind !== 'sub';
}

export interface Weapon {
  name: string;
  icon: string;
  /** Damage per second each soldier adds. */
  dps: number;
  /** Arrows per volley, spread side by side. */
  shots: number;
  spread: number;
  /** Width of each arrow's hit box. */
  width: number;
}

export const WEAPONS: Record<WeaponId, Weapon> = {
  bow: { name: '활', icon: '🏹', dps: 0.4, shots: 1, spread: 0, width: 10 },
  crossbow: { name: '석궁', icon: '🎯', dps: 0.6, shots: 1, spread: 0, width: 10 },
  volley: { name: '연발 화살', icon: '🪶', dps: 0.55, shots: 3, spread: 46, width: 10 },
  fire: { name: '화염탄', icon: '🔥', dps: 0.75, shots: 1, spread: 0, width: 44 },
};

export const WEAPON_RANK: WeaponId[] = ['bow', 'crossbow', 'volley', 'fire'];
