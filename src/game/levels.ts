import { LANES, TRAVEL_TIME, createBattle, squadDps, step } from './battle';
import { chooseX } from './bot';
import { WEAPONS, applyGate } from './gates';
import { createRng, randInt } from './rng';
import type { GateOp, Spawn, Stage, WeaponId } from './types';

/**
 * Stages are generated from a fixed seed, so every player gets the same layout.
 * To tune difficulty, change the knobs below and run `npm test`: a bot must still clear every stage.
 */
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

/** Share of the squad's firepower the enemy column soaks up. Higher is harder. */
export function pressure(stageIndex: number): number {
  return 0.6 + (0.25 * stageIndex) / 11;
}

/** Share of the strongest enemy the bot can still beat that each stage uses. Closer to 1 is harder. */
export const HARDNESS = 0.9;

/** Seconds between soldiers in the middle column, and between bosses. */
export const STREAM_INTERVAL = 0.12;
export const BOSS_INTERVAL = 20;
const bossSeconds = (s: number) => 2 + 0.15 * s;
const finalBossSeconds = (s: number) => 4 + 0.35 * s;

/** Gates on the side lanes only ever help. */
function bonusOp(rng: () => number, s: number): GateOp {
  if (s >= 1 && rng() < 0.18) return { kind: 'mul', value: 2 };
  return { kind: 'add', value: randInt(rng, 2, 5 + s) };
}

/** Weapons offered behind a barrier, and when. */
function weaponTimes(s: number, length: number): [number, WeaponId][] {
  const list: [number, WeaponId][] = [];
  if (s >= 1) list.push([length * 0.15, 'crossbow']);
  if (s >= 4) list.push([length * 0.45, 'volley']);
  if (s >= 8) list.push([length * 0.7, 'fire']);
  return list;
}

export function generateStage(index: number): Stage {
  const s = index;
  const rng = createRng(7919 * (index + 1));
  const length = 36 + s * 3; // seconds of enemy column before the final boss
  const f = pressure(s);
  const spawns: Spawn[] = [];
  const [left, mid, right] = LANES;
  const side = () => (rng() < 0.5 ? left : right);

  // A first guess of a careful player's army; calibrate() replaces it with measured firepower.
  let troops = CHALLENGE_START_TROOPS;
  let weapon: WeaponId = 'bow';
  const dps = () => troops * WEAPONS[weapon].dps;
  let group = 0;

  // Middle lane: a steady column of soldiers, and a boss every BOSS_INTERVAL seconds.
  for (let t = 0; t < length; t += STREAM_INTERVAL) {
    spawns.push({ type: 'enemy', at: t, x: mid, hp: f * STREAM_INTERVAL });
  }
  for (let t = BOSS_INTERVAL; t < length - 6; t += BOSS_INTERVAL) {
    spawns.push({ type: 'boss', at: t, x: mid, hp: bossSeconds(s), final: false });
  }

  // Side lanes: only things that help, some of them locked behind a barrier.
  const weaponsAt = weaponTimes(s, length);
  for (let t = 0.6; t < length - 2; t += 2.6) {
    const x = side();
    const due = weaponsAt.find(([when]) => when <= t);
    if (due) {
      weaponsAt.splice(weaponsAt.indexOf(due), 1);
      const id = ++group;
      spawns.push({ type: 'barrier', at: t, x, hp: 0.9, group: id });
      spawns.push({ type: 'weapon', at: t + 0.5, x, weapon: due[1], lock: id });
      weapon = due[1];
      continue;
    }
    const r = rng();
    if (r < 0.4) {
      const op = bonusOp(rng, s);
      spawns.push({ type: 'gate', at: t, x, op });
      troops = applyGate(troops, op);
    } else if (r < 0.7) {
      const links = randInt(rng, 5, 9);
      for (let k = 0; k < links; k++) spawns.push({ type: 'gate', at: t + k * 0.24, x, op: { kind: 'add', value: 1 }, small: true });
      troops += links;
    } else {
      const bonus = Math.max(10, Math.round(troops * (0.3 + rng() * 0.2)));
      const id = ++group;
      spawns.push({ type: 'barrier', at: t, x, hp: 0.7, group: id });
      spawns.push({ type: 'gate', at: t + 0.5, x, op: { kind: 'add', value: bonus }, lock: id });
      troops += bonus;
    }
    // now and then both sides offer something, so you have to pick one
    if (rng() < 0.3) {
      const op = bonusOp(rng, s);
      spawns.push({ type: 'gate', at: t, x: x === left ? right : left, op });
    }
  }

  spawns.push({ type: 'boss', at: length + 1, x: mid, hp: finalBossSeconds(s), final: true });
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
  // Until calibrated, hp holds a load in seconds of full fire. Calibrating takes a few hundred
  // milliseconds of bot play, so it only happens the first time a stage's spawns are needed.
  const lastAt = spawns[spawns.length - 1].at;
  let calibrated: Spawn[] | undefined;
  return {
    ...layout,
    get spawns() {
      calibrated ??= calibrate(layout, () => dps()).spawns;
      return calibrated;
    },
    [LAST_AT]: lastAt,
  } as Stage;
}

/** When the final boss of a stage appears, known without calibrating it. */
const LAST_AT = Symbol('lastAt');

/**
 * Turns each enemy's load (seconds of full fire) into hit points, using the firepower a careful
 * player actually has when it appears. The bot plays the stage a few times to measure that.
 */
/** Column soldiers keep one decimal so a thin, fast stream stays beatable; the rest are whole numbers. */
function hpFor(sp: Spawn, raw: number): number {
  return sp.type === 'enemy' ? Math.max(0.1, Math.round(raw * 10) / 10) : Math.max(1, Math.round(raw));
}

/** The stage is split into this many stretches of time, and each one is made as hard as the bot can survive. */
const WINDOWS = 6;

function calibrate(layout: Stage, fallbackDps: () => number): Stage {
  const hasHp = (sp: Spawn) => sp.type === 'enemy' || sp.type === 'boss' || sp.type === 'barrier';
  const loads = layout.spawns.map((sp) => (hasHp(sp) ? (sp as { hp: number }).hp : 0));
  const end = layout.spawns[layout.spawns.length - 1].at;
  const windowOf = (sp: Spawn) => (sp.type === 'boss' && sp.final ? WINDOWS - 1 : Math.min(WINDOWS - 1, Math.floor((sp.at / end) * WINDOWS)));
  let dpsAt = (_t: number) => fallbackDps();
  let scale = 1;
  const mult = new Array<number>(WINDOWS).fill(1);
  const factor = (sp: Spawn) => (sp.type === 'barrier' ? Math.min(1, scale) : scale * mult[windowOf(sp)]);
  const build = (): Stage => ({
    ...layout,
    spawns: layout.spawns.map((sp, i) => (hasHp(sp) ? { ...sp, hp: hpFor(sp, loads[i] * factor(sp) * dpsAt(sp.at)) } : sp)),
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

  // Measure the firepower a careful player builds up, with enemies too weak to get in the way.
  scale = 1e-6;
  const { samples } = play(build());
  const lastSample = samples[samples.length - 1] ?? fallbackDps();
  // firepower when the enemy reaches mid-field, where most of the shooting happens
  dpsAt = (t) => Math.max(3, samples[Math.floor(((t + TRAVEL_TIME * 0.5) * 60) / 15)] ?? lastSample);

  // The opening, with only a handful of soldiers, sets the base: soften it until the bot clears the stage.
  scale = 1;
  while (scale > 0.05 && !play(build()).won) scale *= 0.88;
  // A careful player snowballs, so each later stretch is pushed up on its own as far as the bot survives.
  for (let k = 0; k < WINDOWS; k++) {
    while (mult[k] < 64) {
      mult[k] *= 1.25;
      if (!play(build()).won) {
        mult[k] /= 1.25;
        break;
      }
    }
  }
  // leave a little room for a human's mistakes
  for (let k = 0; k < WINDOWS; k++) mult[k] = Math.max(1, mult[k] * HARDNESS);
  let stage = build();
  while (!play(stage).won && scale > 0.05) {
    scale *= 0.92;
    stage = build();
  }
  return stage;
}

export const STAGES: Stage[] = STAGE_META.map((_, i) => generateStage(i));

/** Rough length of a stage in seconds, for display. */
export function stageSeconds(stage: Stage): number {
  const lastAt = (stage as Stage & { [LAST_AT]?: number })[LAST_AT] ?? stage.spawns[stage.spawns.length - 1].at;
  return Math.round(lastAt + TRAVEL_TIME * 0.6);
}
