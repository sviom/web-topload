import type { GateOp } from './types';

export function applyGate(troops: number, op: GateOp): number {
  const t = Math.floor(troops);
  switch (op.kind) {
    case 'add':
      return t + op.value;
    case 'sub':
      return Math.max(0, t - op.value);
    case 'mul':
      return t * op.value;
    case 'div':
      return Math.floor(t / op.value);
  }
}

export function gateLabel(op: GateOp): string {
  switch (op.kind) {
    case 'add':
      return `+${op.value}`;
    case 'sub':
      return `−${op.value}`;
    case 'mul':
      return `×${op.value}`;
    case 'div':
      return `÷${op.value}`;
  }
}

export function isGoodGate(op: GateOp): boolean {
  return op.kind === 'add' || op.kind === 'mul';
}
