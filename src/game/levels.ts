import { LANES, TRAVEL_TIME, createBattle, squadDps, step } from './battle';
import { chooseX } from './bot';
import { WEAPONS, applyGate } from './gates';
import { createRng, randInt } from './rng';
import type { GateOp, Spawn, Stage, WeaponId } from './types';

/**
 * Stages are generated from a fixed seed, so every player gets the same layout.
 * To tune difficulty, change the knobs below and run `npm test`: a bot must still clear every stage.
 */
export const ROW_INTERVAL = 2.6; // seconds between rows
export const CHALLENGE_START_TROOPS = 10;

const STAGE_META: { name: string; region: string }[] = [
  { name: '갈대마을', region: '초원 변경' },
  { name: '물레방앗간', region: '초원 변경' },
  { name: '바람언덕 성', region: '초원 변경' },
  { name: '초원 관문', region: '초원 변경' },
  { name: '나루터', region: '강줄기 계곡' },
  { name: '돌다리 요새', region: '강줄기 계곡' },
  { name: '안개 협곡', region: '강줄기 계곡' },
  { name: '계곡 망루', region: '강줄기 계곡' },
  { name: '잿빛 성채', region: '회색 요새' },
  { name: '철문 보루', region: '회색 요새' },
  { name: '북풍 탑', region: '회색 요새' },
  { name: '회색 군단 본성', region: '회색 요새' },
];

/** Share of the squad's firepower that each enemy row soaks up. Higher is harder. */
export function pressure(stageIndex: number): number {
  return 0.3 + (0.25 * stageIndex) / 11;
}

/** Seconds of full fire the bosses take to bring down. */
const midBossSeconds = (s: number) => 2 + 0.15 * s;
const finalBossSeconds = (s: number) => 4 + 0.35 * s;

function goodOp(rng: () => number, s: number): GateOp {
  if (s >= 1 && rng() < 0.22) return { kind: 'mul', value: 2 };
  return { kind: 'add', value: randInt(rng, 2, 5 + s) };
}

function badOp(rng: () => number, s: number): GateOp {
  return { kind: 'sub', value: randInt(rng, 2, 4 + s) };
}

/** The weapon pickups a stage offers, by row. */
function weaponRows(s: number, rows: number): Map<number, WeaponId> {
  const m = new Map<number, WeaponId>();
  if (s >= 1) m.set(3, 'crossbow');
  if (s >= 4) m.set(Math.floor(rows * 0.45) + 1, 'volley');
  if (s >= 8) m.set(Math.floor(rows * 0.75), 'fire');
  return m;
}

export function generateStage(index: number): Stage {
  const s = index;
  const rng = createRng(7919 * (index + 1));
  const rows = 14 + Math.round(s * 1.2);
  const midBoss = s >= 2 ? Math.floor(rows / 2) : -1;
  const weapons = weaponRows(s, rows);
  const f = pressure(s);
  const spawns: Spawn[] = [];

  // A first guess of a careful player's army; calibrate() replaces it with measured firepower.
  let troops = CHALLENGE_START_TROOPS;
  let weapon: WeaponId = 'bow';
  const dps = () => troops * WEAPONS[weapon].dps;

  let group = 0;
  const lanes = () => {
    const order = [...LANES];
    for (let k = order.length - 1; k > 0; k--) {
      const j = Math.floor(rng() * (k + 1));
      [order[k], order[j]] = [order[j], order[k]];
    }
    return order;
  };

  for (let i = 0; i < rows; i++) {
    const at = 0.6 + i * ROW_INTERVAL;
    const [laneA, laneB, laneC] = lanes();

    if (i === 0) {
      const good: GateOp = { kind: 'add', value: randInt(rng, 3, 5) };
      spawns.push({ type: 'gate', at, x: laneA, op: good });
      spawns.push({ type: 'gate', at, x: laneB, op: { kind: 'sub', value: 2 } });
      troops = applyGate(troops, good);
    } else if (weapons.has(i)) {
      const w = weapons.get(i)!;
      spawns.push({ type: 'weapon', at, x: laneA, weapon: w });
      spawns.push({ type: 'gate', at, x: laneB, op: { kind: 'add', value: randInt(rng, 2, 4) } });
      weapon = w;
    } else if (i === midBoss) {
      spawns.push({ type: 'boss', at, x: LANES[1], hp: midBossSeconds(s), final: false });
    } else {
      const r = rng();
      if (r < 0.25) {
        // two gates to choose from
        const a = goodOp(rng, s);
        const b = rng() < 0.7 ? badOp(rng, s) : goodOp(rng, s);
        spawns.push({ type: 'gate', at, x: laneA, op: a });
        spawns.push({ type: 'gate', at, x: laneB, op: b });
        if (s >= 3 && rng() < 0.5) spawns.push({ type: 'enemy', at, x: laneC, hp: f * ROW_INTERVAL * 0.4 });
        troops = Math.max(applyGate(troops, a), applyGate(troops, b));
      } else if (r < 0.45) {
        // a long chain of +1 gates in one lane while soldiers march down another
        const links = randInt(rng, 6, 10);
        for (let k = 0; k < links; k++) spawns.push({ type: 'gate', at: at + k * 0.24, x: laneA, op: { kind: 'add', value: 1 }, small: true });
        spawns.push({ type: 'enemy', at: at + 0.3, x: laneB, hp: f * ROW_INTERVAL * 0.7 });
        troops += links;
      } else if (r < 0.62) {
        // a big golden gate behind a barrier: break the door open in time to collect it
        const bonus = Math.max(10, Math.round(troops * (0.3 + rng() * 0.2)));
        const id = ++group;
        spawns.push({ type: 'barrier', at, x: laneA, hp: 0.7, group: id });
        spawns.push({ type: 'gate', at: at + 0.5, x: laneA, op: { kind: 'add', value: bonus }, lock: id });
        spawns.push({ type: 'enemy', at: at + 0.2, x: laneB, hp: f * ROW_INTERVAL * 0.5 });
        troops += bonus;
      } else {
        const count = randInt(rng, 1, Math.min(3, 1 + Math.floor(s / 3)));
        const xs = [laneA, laneB, laneC];
        for (let k = 0; k < count; k++) spawns.push({ type: 'enemy', at: at + k * 0.35, x: xs[k], hp: (f * ROW_INTERVAL) / count });
      }
    }
  }

  const finalAt = 0.6 + rows * ROW_INTERVAL + 0.5;
  spawns.push({ type: 'boss', at: finalAt, x: LANES[1], hp: finalBossSeconds(s), final: true });
  spawns.sort((a, b) => a.at - b.at);

  const meta = STAGE_META[index];
  const layout: Stage = {
    id: index + 1,
    name: meta.name,
    region: meta.region,
    spawns,
    baseGold: 30 + s * 20,
    incomePerHour: 5 * (index + 1),
  };
  // Until calibrated, an enemy's hp holds its load in seconds of fire; start from the greedy estimate.
  return calibrate(layout, () => dps());
}

/**
 * Turns each enemy's load (seconds of full fire) into hit points, using the firepower a careful
 * player actually has when it appears. The bot plays the stage a few times to measure that.
 */
function calibrate(layout: Stage, fallbackDps: () => number): Stage {
  const hasHp = (sp: Spawn) => sp.type === 'enemy' || sp.type === 'boss' || sp.type === 'barrier';
  const loads = layout.spawns.map((sp) => (hasHp(sp) ? (sp as { hp: number }).hp : 0));
  let dpsAt = (_t: number) => fallbackDps();
  let scale = 1;
  const build = (): Stage => ({
    ...layout,
    spawns: layout.spawns.map((sp, i) =>
      hasHp(sp) ? { ...sp, hp: Math.max(3, Math.round(loads[i] * (sp.type === 'barrier' ? 1 : scale) * dpsAt(sp.at))) } : sp,
    ),
  });
  const play = (stage: Stage) => {
    const samples: number[] = [];
    const state = createBattle(stage, { startTroops: CHALLENGE_START_TROOPS, power: 1, startWeapon: 'bow' });
    let guard = 0;
    while (state.phase === 'run' && guard++ < 60 * 300) {
      state.targetX = chooseX(state);
      step(state);
      if (guard % 15 === 0) samples.push(squadDps(state.troops, state.weapon, 1));
    }
    return { won: state.phase === 'won', samples };
  };

  for (let pass = 0; pass < 3; pass++) {
    const { samples } = play(build());
    const lastSample = samples[samples.length - 1] ?? fallbackDps();
    // firepower when the enemy reaches mid-field, where most of the shooting happens
    dpsAt = (t) => Math.max(3, samples[Math.floor(((t + TRAVEL_TIME * 0.5) * 60) / 15)] ?? lastSample);
  }
  // make sure careful play can always win; soften the stage until the bot clears it
  let stage = build();
  for (let tries = 0; tries < 8 && !play(stage).won; tries++) {
    scale *= 0.88;
    stage = build();
  }
  return stage;
}

export const STAGES: Stage[] = STAGE_META.map((_, i) => generateStage(i));

/** Rough length of a stage in seconds, for display. */
export function stageSeconds(stage: Stage): number {
  const last = stage.spawns[stage.spawns.length - 1];
  return Math.round(last.at + TRAVEL_TIME * 0.6);
}
