import { WEAPONS, applyGate, improveGate } from './gates';
import type { GateOp, Spawn, Stage, WeaponId } from './types';

export const FIELD_WIDTH = 405;
export const FIELD_MID = FIELD_WIDTH / 2;
export const LINE_Y = 600; // where the squad stands
export const SPAWN_Y = -40;
export const X_MIN = 40;
export const X_MAX = FIELD_WIDTH - 40;
export const LANE_X = { left: 80, mid: 202, right: 325 } as const;
export const LANES = [LANE_X.left, LANE_X.mid, LANE_X.right];
export const SCROLL_SPEED = 95; // px per second for gates and pickups
export const ENEMY_SPEED = 135; // the enemy column pours in faster
export const BOSS_SPEED = 38;
export const LATERAL_SPEED = 650;
export const FIRE_RATE = 5; // volleys per second
export const ARROW_SPEED = 900;
/** Arrows fall short after this distance, so the enemy column is seen pouring in before it is cut down. */
export const ARROW_RANGE = 380;
export const STEP = 1 / 60; // fixed simulation step, so recorded times are fair
/** Seconds of the squad's full fire it takes to raise a gate's number by one. */
export const GATE_FIRE_SECONDS = 0.3;

export const SIZES = {
  gate: { w: 110, h: 40 },
  weapon: { w: 56, h: 44 },
  enemy: { w: 104, h: 18 },
  boss: { w: 180, h: 72 },
  barrier: { w: 112, h: 30 },
} as const;
export const SMALL_GATE_H = 22;

/** Time for something at normal speed to travel from the spawn line to the squad. */
export const TRAVEL_TIME = (LINE_Y - SPAWN_Y) / SCROLL_SPEED;

export type Phase = 'run' | 'won' | 'lost';

export interface Entity {
  id: number;
  type: Spawn['type'];
  x: number;
  y: number;
  w: number;
  h: number;
  hp: number;
  maxHp: number;
  op?: GateOp;
  progress: number;
  weapon?: WeaponId;
  final?: boolean;
  lock?: number;
  group?: number;
  small?: boolean;
}

export interface Arrow {
  x: number;
  y: number;
  w: number;
  damage: number;
  /** The weapon that fired it, so arrows already in the air keep their look after a swap. */
  weapon: WeaponId;
}

export type BattleEvent =
  | { kind: 'gate'; x: number; before: number; after: number }
  | { kind: 'weapon'; weapon: WeaponId }
  | { kind: 'breach'; x: number; lost: number }
  | { kind: 'kill'; x: number; y: number; boss: boolean }
  | { kind: 'open'; x: number; y: number }
  | { kind: 'end'; won: boolean };

export interface BattleOptions {
  startTroops: number;
  /** Damage multiplier on every arrow. */
  power: number;
  startWeapon: WeaponId;
}

export interface BattleState {
  stage: Stage;
  options: BattleOptions;
  phase: Phase;
  troops: number;
  weapon: WeaponId;
  x: number;
  targetX: number;
  time: number;
  nextSpawn: number;
  nextId: number;
  volleyTimer: number;
  entities: Entity[];
  arrows: Arrow[];
  events: BattleEvent[];
  /** Barrier groups that have been broken open. */
  opened: number[];
}

export function createBattle(stage: Stage, options: BattleOptions): BattleState {
  return {
    stage,
    options,
    phase: 'run',
    troops: options.startTroops,
    weapon: options.startWeapon,
    x: FIELD_MID,
    targetX: FIELD_MID,
    time: 0,
    nextSpawn: 0,
    nextId: 1,
    volleyTimer: 0,
    entities: [],
    arrows: [],
    events: [],
    opened: [],
  };
}

/** Total damage per second the squad deals right now. */
export function squadDps(troops: number, weapon: WeaponId, power: number): number {
  return Math.floor(troops) * WEAPONS[weapon].dps * power;
}

function spawnEntity(state: BattleState, s: Spawn): Entity {
  const size = SIZES[s.type];
  const base: Entity = { id: state.nextId++, type: s.type, x: s.x, y: SPAWN_Y, w: size.w, h: size.h, hp: 0, maxHp: 0, progress: 0 };
  switch (s.type) {
    case 'gate':
      return { ...base, op: s.op, lock: s.lock, small: s.small, h: s.small ? SMALL_GATE_H : size.h };
    case 'barrier':
      return { ...base, hp: s.hp, maxHp: s.hp, group: s.group };
    case 'weapon':
      return { ...base, weapon: s.weapon, lock: s.lock };
    case 'enemy':
      return { ...base, hp: s.hp, maxHp: s.hp };
    case 'boss':
      return { ...base, hp: s.hp, maxHp: s.hp, final: s.final, y: SPAWN_Y - 20 };
  }
}

/** How close to a side item's centre the squad must stand to pick it up. */
export const PICKUP_REACH = 36;

/** Pickups only count when the squad stands squarely in that item's lane, not merely touching its edge. */
export const inPickupReach = (x: number, e: { x: number }) => Math.abs(x - e.x) <= PICKUP_REACH;

export function isLocked(state: BattleState, e: Entity): boolean {
  return e.lock !== undefined && !state.opened.includes(e.lock);
}

function shootable(e: Entity): boolean {
  if (e.type === 'enemy' || e.type === 'boss' || e.type === 'barrier') return e.hp > 0;
  // chain links and gates behind a closed barrier let arrows through
  return e.type === 'gate' && e.op!.kind !== 'mul' && !e.small && e.lock === undefined;
}

/** How many soldiers shoot side by side: a bigger squad covers a wider stretch. */
export function squadColumns(troops: number): number {
  return Math.max(1, Math.min(5, 1 + Math.floor(Math.sqrt(Math.max(0, troops)) / 2.5)));
}

export function squadWidth(troops: number): number {
  return (squadColumns(troops) - 1) * 18;
}

function finish(state: BattleState, won: boolean) {
  state.phase = won ? 'won' : 'lost';
  if (!won) state.troops = 0;
  state.events.push({ kind: 'end', won });
}

function fire(state: BattleState) {
  const w = WEAPONS[state.weapon];
  const total = squadDps(state.troops, state.weapon, state.options.power) / FIRE_RATE;
  if (total <= 0) return;
  const cols = squadColumns(state.troops);
  const width = squadWidth(state.troops);
  const count = cols * w.shots;
  for (let c = 0; c < cols; c++) {
    const cx = state.x + (cols > 1 ? (c / (cols - 1) - 0.5) * width : 0);
    for (let k = 0; k < w.shots; k++) {
      const x = cx + (k - (w.shots - 1) / 2) * w.spread;
      state.arrows.push({ x, y: LINE_Y - 24, w: w.width, damage: total / count, weapon: state.weapon });
    }
  }
}

function hit(state: BattleState, e: Entity, damage: number) {
  if (e.type === 'gate') {
    // measured in seconds of fire, so a big army raises gates no faster than a small one
    e.progress += damage / Math.max(1, squadDps(state.troops, state.weapon, state.options.power));
    while (e.progress >= GATE_FIRE_SECONDS && e.op!.kind !== 'mul') {
      e.progress -= GATE_FIRE_SECONDS;
      e.op = improveGate(e.op!);
    }
    return;
  }
  e.hp -= damage;
  if (e.hp <= 0) {
    e.hp = 0;
    if (e.type === 'barrier') {
      state.opened.push(e.group!);
      state.events.push({ kind: 'open', x: e.x, y: e.y });
      return;
    }
    state.events.push({ kind: 'kill', x: e.x, y: e.y, boss: e.type === 'boss' });
    if (e.final) finish(state, true);
  }
}

function moveArrows(state: BattleState, dt: number) {
  const dy = ARROW_SPEED * dt;
  const kept: Arrow[] = [];
  for (const a of state.arrows) {
    const top = a.y - dy;
    let target: Entity | null = null;
    for (const e of state.entities) {
      if (!shootable(e) || Math.abs(a.x - e.x) > e.w / 2 + a.w / 2) continue;
      // swept test: did the arrow pass the entity's bottom edge during this step?
      const bottom = e.y + e.h / 2;
      if (bottom >= top && e.y - e.h / 2 <= a.y && (!target || e.y > target.y)) target = e;
    }
    if (target && (target.type === 'enemy' || target.type === 'boss') && target.hp < a.damage) {
      // an arrow that kills a soldier flies on with what is left of its damage
      const left = a.damage - target.hp;
      hit(state, target, target.hp);
      if (top > LINE_Y - 24 - ARROW_RANGE) kept.push({ ...a, y: target.y - target.h / 2 - 1, damage: left });
    } else if (target) hit(state, target, a.damage);
    else if (top > LINE_Y - 24 - ARROW_RANGE) kept.push({ ...a, y: top });
    if (state.phase !== 'run') return;
  }
  state.arrows = kept;
}

function reachLine(state: BattleState, e: Entity) {
  switch (e.type) {
    case 'barrier':
      break;
    case 'gate':
      if (inPickupReach(state.x, e) && !isLocked(state, e)) {
        const before = Math.floor(state.troops);
        state.troops = applyGate(state.troops, e.op!);
        state.events.push({ kind: 'gate', x: e.x, before, after: state.troops });
      }
      break;
    case 'weapon':
      if (inPickupReach(state.x, e) && !isLocked(state, e)) {
        state.weapon = e.weapon!;
        state.events.push({ kind: 'weapon', weapon: e.weapon! });
      }
      break;
    case 'enemy':
    case 'boss': {
      if (e.hp <= 0) break;
      if (e.final) {
        state.events.push({ kind: 'breach', x: e.x, lost: Math.floor(state.troops) });
        finish(state, false);
        return;
      }
      const lost = Math.ceil(e.hp);
      state.troops = Math.max(0, state.troops - lost);
      state.events.push({ kind: 'breach', x: e.x, lost });
      break;
    }
  }
}

/** Advance the battle by exactly one fixed step. */
export function step(state: BattleState): void {
  if (state.phase !== 'run') return;
  const dt = STEP;
  state.time += dt;

  const spawns = state.stage.spawns;
  while (state.nextSpawn < spawns.length && spawns[state.nextSpawn].at <= state.time) {
    state.entities.push(spawnEntity(state, spawns[state.nextSpawn++]));
  }

  const dx = state.targetX - state.x;
  const maxMove = LATERAL_SPEED * dt;
  state.x = Math.min(X_MAX, Math.max(X_MIN, state.x + (Math.abs(dx) <= maxMove ? dx : Math.sign(dx) * maxMove)));

  state.volleyTimer -= dt;
  if (state.volleyTimer <= 0) {
    fire(state);
    state.volleyTimer += 1 / FIRE_RATE;
  }
  moveArrows(state, dt);
  if (state.phase !== 'run') return;

  const kept: Entity[] = [];
  for (const e of state.entities) {
    if ((e.type === 'enemy' || e.type === 'boss' || e.type === 'barrier') && e.hp <= 0) continue;
    e.y += (e.type === 'boss' ? BOSS_SPEED : e.type === 'enemy' ? ENEMY_SPEED : SCROLL_SPEED) * dt;
    if (e.y >= LINE_Y) {
      reachLine(state, e);
      if (state.phase !== 'run') return;
    } else kept.push(e);
  }
  state.entities = kept;

  if (state.troops < 1) finish(state, false);
}

/** Recorded clear time in hundredths of a second. */
export function clearTimeCs(state: BattleState): number {
  return Math.round(state.time * 100);
}

export function formatTime(cs: number): string {
  const s = Math.floor(cs / 100);
  const m = Math.floor(s / 60);
  return `${m}:${String(s % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}
