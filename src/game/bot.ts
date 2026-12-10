import { applyGate } from './gates';
import { createBattle, sideCenter, step, type BattleOptions, type BattleState } from './battle';
import type { Row, Side, Stage } from './types';

const flip = (s: Side): Side => (s === 'left' ? 'right' : 'left');

/** Side a careful player would take for the next thing on the road. */
export function preferredSide(state: BattleState, takeSprints: boolean): Side | null {
  const d = state.distance;
  const next: Row | undefined = state.stage.rows.find((r) => (r.type === 'tower' ? r.y + r.range >= d : r.y >= d));
  if (!next) return null;
  switch (next.type) {
    case 'gates':
      return applyGate(state.troops, next.left) >= applyGate(state.troops, next.right) ? 'left' : 'right';
    case 'enemy':
    case 'tower':
      return flip(next.side);
    case 'sprint':
      return takeSprints ? next.sprintSide : flip(next.sprintSide);
  }
}

/** Plays a whole stage automatically. Used by tests to check every stage can be cleared. */
export function autoplay(stage: Stage, options: BattleOptions, takeSprints = false): BattleState {
  const state = createBattle(stage, options);
  let guard = 0;
  while ((state.phase === 'run' || state.phase === 'siege') && guard++ < 60 * 600) {
    const side = preferredSide(state, takeSprints);
    if (side) state.targetX = sideCenter(side);
    step(state);
  }
  return state;
}
