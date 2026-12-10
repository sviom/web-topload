import { applyGate } from './gates';
import type { Row, Side, Stage } from './types';

export const TRACK_WIDTH = 405;
export const TRACK_MID = TRACK_WIDTH / 2;
export const X_MIN = 50;
export const X_MAX = TRACK_WIDTH - 50;
export const FORWARD_SPEED = 240; // world units per second
export const LATERAL_SPEED = 700;
export const SPRINT_MULTIPLIER = 1.5;
export const SPRINT_SECONDS = 5;
export const SIEGE_RATE = 0.8; // share of the army that clashes with the wall each second
export const STEP = 1 / 60; // fixed simulation step, so recorded times are fair

export type Phase = 'run' | 'siege' | 'won' | 'lost';

export type BattleEvent =
  | { kind: 'gate'; row: number; side: Side; before: number; after: number }
  | { kind: 'enemy'; row: number; lost: number }
  | { kind: 'sprint'; row: number }
  | { kind: 'wall' }
  | { kind: 'end'; won: boolean };

export interface BattleOptions {
  startTroops: number;
  /** Defenders removed per clashing soldier at the wall (1 = one for one). */
  power: number;
  /** Multiplier on archer tower damage. */
  towerDamage: number;
}

export interface BattleState {
  stage: Stage;
  options: BattleOptions;
  phase: Phase;
  troops: number;
  peakTroops: number;
  defenders: number;
  x: number;
  targetX: number;
  distance: number;
  time: number;
  sprintLeft: number;
  nextRow: number;
  events: BattleEvent[];
}

export function sideOf(x: number): Side {
  return x < TRACK_MID ? 'left' : 'right';
}

export function sideCenter(side: Side): number {
  return side === 'left' ? (X_MIN + TRACK_MID) / 2 : (TRACK_MID + X_MAX) / 2;
}

export function createBattle(stage: Stage, options: BattleOptions): BattleState {
  return {
    stage,
    options,
    phase: 'run',
    troops: options.startTroops,
    peakTroops: options.startTroops,
    defenders: stage.defenders,
    x: TRACK_MID,
    targetX: TRACK_MID,
    distance: 0,
    time: 0,
    sprintLeft: 0,
    nextRow: 0,
    events: [],
  };
}

function crossRow(state: BattleState, row: Row, index: number): void {
  const side = sideOf(state.x);
  switch (row.type) {
    case 'gates': {
      const before = Math.floor(state.troops);
      state.troops = applyGate(state.troops, side === 'left' ? row.left : row.right);
      state.events.push({ kind: 'gate', row: index, side, before, after: state.troops });
      break;
    }
    case 'enemy':
      if (side === row.side) {
        const lost = Math.min(Math.floor(state.troops), row.count);
        state.troops -= lost;
        state.events.push({ kind: 'enemy', row: index, lost });
      }
      break;
    case 'sprint':
      if (side === row.sprintSide) {
        state.sprintLeft = SPRINT_SECONDS;
        state.events.push({ kind: 'sprint', row: index });
      } else {
        const before = Math.floor(state.troops);
        state.troops = applyGate(state.troops, row.other);
        state.events.push({ kind: 'gate', row: index, side, before, after: state.troops });
      }
      break;
    case 'tower':
      break; // towers act over a zone, see stepRun
  }
}

function finish(state: BattleState, won: boolean): void {
  state.phase = won ? 'won' : 'lost';
  if (!won) state.troops = 0;
  state.events.push({ kind: 'end', won });
}

function stepRun(state: BattleState, dt: number): void {
  const dx = state.targetX - state.x;
  const maxMove = LATERAL_SPEED * dt;
  state.x += Math.abs(dx) <= maxMove ? dx : Math.sign(dx) * maxMove;
  state.x = Math.min(X_MAX, Math.max(X_MIN, state.x));

  const speed = FORWARD_SPEED * (state.sprintLeft > 0 ? SPRINT_MULTIPLIER : 1);
  state.sprintLeft = Math.max(0, state.sprintLeft - dt);
  state.distance = Math.min(state.stage.length, state.distance + speed * dt);
  state.time += dt;

  const rows = state.stage.rows;
  while (state.nextRow < rows.length && rows[state.nextRow].y <= state.distance) {
    crossRow(state, rows[state.nextRow], state.nextRow);
    state.nextRow++;
  }

  const side = sideOf(state.x);
  for (const row of rows) {
    if (row.type === 'tower' && row.side === side && Math.abs(state.distance - row.y) <= row.range) {
      state.troops = Math.max(0, state.troops - row.dps * state.options.towerDamage * dt);
    }
  }

  state.peakTroops = Math.max(state.peakTroops, state.troops);
  if (state.troops < 1) {
    finish(state, false);
  } else if (state.distance >= state.stage.length) {
    state.phase = 'siege';
    state.events.push({ kind: 'wall' });
  }
}

function stepSiege(state: BattleState, dt: number): void {
  state.time += dt;
  const clash = state.troops * SIEGE_RATE * dt;
  const needed = state.defenders / state.options.power;
  if (clash >= needed) {
    state.troops -= needed;
    state.defenders = 0;
  } else {
    state.troops -= clash;
    state.defenders -= clash * state.options.power;
  }
  if (state.defenders <= 0) finish(state, state.troops >= 1);
  else if (state.troops < 1) finish(state, false);
}

/** Advance the battle by exactly one fixed step. */
export function step(state: BattleState): void {
  if (state.phase === 'run') stepRun(state, STEP);
  else if (state.phase === 'siege') stepSiege(state, STEP);
}

/** Recorded clear time in hundredths of a second. */
export function clearTimeCs(state: BattleState): number {
  return Math.round(state.time * 100);
}

export function formatTime(cs: number): string {
  const s = Math.floor(cs / 100);
  const m = Math.floor(s / 60);
  const rest = cs % 100;
  return `${m}:${String(s % 60).padStart(2, '0')}.${String(rest).padStart(2, '0')}`;
}
