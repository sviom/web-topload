import { LANE_X, LINE_Y, SCROLL_SPEED, createBattle, isLocked, squadDps, step, type BattleOptions, type BattleState, type Entity } from './battle';
import { WEAPON_RANK, applyGate } from './gates';
import type { Stage } from './types';

function worth(state: BattleState, e: Entity): number {
  if (e.type === 'weapon') return WEAPON_RANK.indexOf(e.weapon!) > WEAPON_RANK.indexOf(state.weapon) ? Infinity : -1;
  return applyGate(state.troops, e.op!) - state.troops;
}

/** Where a careful player would stand right now. Uses only what is visible on the field. */
export function chooseX(state: BattleState): number {
  const dps = Math.max(1, squadDps(state.troops, state.weapon, state.options.power));
  const alive = (e: Entity) => e.hp > 0;

  // a boss close to the line always comes first
  const boss = state.entities.find((e) => e.type === 'boss' && alive(e) && LINE_Y - e.y < 260);
  if (boss) return boss.x;

  // break open a barrier when what it guards is worth it and there is time to do it
  for (const b of state.entities) {
    if (b.type !== 'barrier' || !alive(b)) continue;
    const prize = state.entities.find((e) => e.lock === b.group);
    const timeLeft = (LINE_Y - b.y) / SCROLL_SPEED;
    if (prize && worth(state, prize) > 0 && b.hp / dps < timeLeft - 0.4 && LINE_Y - b.y < 420) return b.x;
  }

  // step aside for a pickup that is about to arrive
  const pickups = state.entities.filter(
    (e) => (e.type === 'gate' || e.type === 'weapon') && !isLocked(state, e) && LINE_Y - e.y < 110 && worth(state, e) > 0,
  );
  const best = pickups.reduce<Entity | null>((b, e) => (!b || worth(state, e) > worth(state, b) ? e : b), null);
  if (best) return best.x;

  return LANE_X.mid;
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
