import { applyGate } from './gates';
import { createRng, randInt } from './rng';
import type { GateOp, Row, Side, Stage } from './types';

/**
 * Stages are generated from a fixed seed, so every player gets the same layout.
 * To tune difficulty, change the numbers in STAGE_META or the knobs below.
 */
export const ROW_SPACING = 420;
export const FIRST_ROW_Y = 500;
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


function goodOp(rng: () => number, s: number): GateOp {
  const r = rng();
  if (s >= 5 && r < 0.08) return { kind: 'mul', value: 3 };
  if (s >= 1 && r < 0.3) return { kind: 'mul', value: 2 };
  return { kind: 'add', value: randInt(rng, 5, 12 + s * 3) };
}

function badOp(rng: () => number, s: number): GateOp {
  if (s >= 3 && rng() < 0.25) return { kind: 'div', value: 2 };
  return { kind: 'sub', value: randInt(rng, 3, 8 + s * 2) };
}

function sameOp(a: GateOp, b: GateOp): boolean {
  return a.kind === b.kind && a.value === b.value;
}

/** Best troop count reachable by always picking the better gate and dodging every hazard. */
export function bestTroops(rows: Row[], start: number): number {
  let t = start;
  for (const row of rows) {
    if (row.type === 'gates') t = Math.max(applyGate(t, row.left), applyGate(t, row.right));
    else if (row.type === 'sprint') t = Math.max(t, applyGate(t, row.other));
  }
  return t;
}

export function generateStage(index: number): Stage {
  const s = index;
  const rng = createRng(1009 * (index + 1));
  const rowCount = 10 + s;
  const rows: Row[] = [];
  let best = CHALLENGE_START_TROOPS;

  for (let i = 0; i < rowCount; i++) {
    const y = FIRST_ROW_Y + i * ROW_SPACING;
    const side: Side = rng() < 0.5 ? 'left' : 'right';
    const r = rng();
    let row: Row;

    if (i === 0) {
      const good: GateOp = { kind: 'add', value: randInt(rng, 6, 10) };
      const bad: GateOp = { kind: 'sub', value: randInt(rng, 2, 5) };
      row = side === 'left' ? { type: 'gates', y, left: good, right: bad } : { type: 'gates', y, left: bad, right: good };
    } else if (i < rowCount - 1 && r < 0.12 + s * 0.01) {
      row = { type: 'enemy', y, side, count: Math.max(5, Math.round(best * 0.4)) };
    } else if (i < rowCount - 1 && s >= 2 && r < 0.24 + s * 0.015) {
      row = { type: 'tower', y, side, dps: Math.max(4, Math.round(best * 0.25)), range: 150 };
    } else if (i < rowCount - 1 && s >= 1 && r < 0.36 + s * 0.015) {
      row = { type: 'sprint', y, sprintSide: side, other: { kind: 'add', value: randInt(rng, 3, 6 + s) } };
    } else {
      const a = goodOp(rng, s);
      let b = rng() < 0.65 ? badOp(rng, s) : goodOp(rng, s);
      if (sameOp(a, b)) b = badOp(rng, s);
      row = side === 'left' ? { type: 'gates', y, left: a, right: b } : { type: 'gates', y, left: b, right: a };
    }

    rows.push(row);
    best = bestTroops([row], best);
  }

  // Defenders are a share of the best possible army when starting from the challenge-mode baseline,
  // so every stage is winnable with no upgrades, and upgrades make it faster and safer.
  const factor = 0.45 + (0.35 * s) / 11;
  const meta = STAGE_META[index];
  return {
    id: index + 1,
    name: meta.name,
    region: meta.region,
    length: FIRST_ROW_Y + (rowCount - 1) * ROW_SPACING + 500,
    rows,
    defenders: Math.max(5, Math.round(best * factor)),
    baseGold: 30 + s * 20,
    incomePerHour: 5 * (index + 1),
  };
}

export const STAGES: Stage[] = STAGE_META.map((_, i) => generateStage(i));

