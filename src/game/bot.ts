import { LINE_Y, createBattle, step, type BattleOptions, type BattleState, type Entity } from './battle';
import { WEAPON_RANK, applyGate } from './gates';
import type { Stage } from './types';

function pickupValue(state: BattleState, e: Entity): number {
  if (e.type === 'weapon') return WEAPON_RANK.indexOf(e.weapon!) > WEAPON_RANK.indexOf(state.weapon) ? Infinity : -1;
  return applyGate(state.troops, e.op!);
}

/** Where a careful player would stand right now. Uses only what is visible on the field. */
export function chooseX(state: BattleState, pickupWindow = 150): number {
  const pickups = state.entities.filter((e) => e.type === 'gate' || e.type === 'weapon');
  const threats = state.entities.filter((e) => (e.type === 'enemy' || e.type === 'boss') && e.hp > 0);

  // the row of pickups closest to the line
  const nearestY = Math.max(-Infinity, ...pickups.map((e) => e.y));
  const row = pickups.filter((e) => e.y >= nearestY - 10);
  const best = row.reduce<Entity | null>((b, e) => (!b || pickupValue(state, e) > pickupValue(state, b) ? e : b), null);

  const danger = threats.length ? threats.reduce((a, b) => (b.y > a.y ? b : a)) : null;
  const urgent = danger && LINE_Y - danger.y < 140 && !danger.final;
  if (best && LINE_Y - best.y <= pickupWindow && !urgent) return best.x;
  if (danger) return danger.x;
  if (best) return best.x;
  return state.x;
}

/** Plays a whole stage automatically. Used by tests to check every stage can be cleared. */
export function autoplay(stage: Stage, options: BattleOptions): BattleState {
  const state = createBattle(stage, options);
  let guard = 0;
  while (state.phase === 'run' && guard++ < 60 * 600) {
    state.targetX = chooseX(state);
    step(state);
  }
  return state;
}
