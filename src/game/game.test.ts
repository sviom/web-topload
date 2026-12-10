import { describe, expect, it } from 'vitest';
import { applyGate, improveGate } from './gates';
import { STAGES, CHALLENGE_START_TROOPS } from './levels';
import { autoplay } from './bot';
import { LANE_X, createBattle, squadColumns, step, clearTimeCs, formatTime } from './battle';
import type { Spawn, Stage } from './types';
import { battleOptions, battleGold, offlineGold, starsFor, upgradeCost } from './economy';
import { addRecord, rankFor, topRecords, cleanName, type Board } from './ranking';
import { loadSave, newSave, writeSave, type KeyValueStore } from './save';

const challenge = { startTroops: CHALLENGE_START_TROOPS, power: 1, startWeapon: 'bow' as const };

function memoryStore(): KeyValueStore & { data: Record<string, string> } {
  const data: Record<string, string> = {};
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
}

describe('gates', () => {
  it('applies each operation and never goes below zero', () => {
    expect(applyGate(10, { kind: 'add', value: 5 })).toBe(15);
    expect(applyGate(10, { kind: 'sub', value: 15 })).toBe(0);
    expect(applyGate(10, { kind: 'mul', value: 2 })).toBe(20);
    expect(applyGate(10.7, { kind: 'add', value: 1 })).toBe(11);
  });

  it('shooting a gate makes it one better', () => {
    expect(improveGate({ kind: 'add', value: 3 })).toEqual({ kind: 'add', value: 4 });
    expect(improveGate({ kind: 'sub', value: 2 })).toEqual({ kind: 'sub', value: 1 });
    expect(improveGate({ kind: 'sub', value: 1 })).toEqual({ kind: 'add', value: 0 });
    expect(improveGate({ kind: 'mul', value: 2 })).toEqual({ kind: 'mul', value: 2 });
  });
});

describe('battle', () => {
  const stage = (spawns: Spawn[]): Stage => ({ id: 99, name: 't', region: 'r', spawns, baseGold: 0, incomePerHour: 0 });
  const boss: Spawn = { type: 'boss', at: 30, x: 202, hp: 1, final: true };

  it('arrows wear an enemy number down', () => {
    const state = createBattle(stage([{ type: 'enemy', at: 0, x: 202, hp: 12 }, boss]), challenge);
    for (let i = 0; i < 60 * 6; i++) step(state);
    expect(state.events.some((e) => e.kind === 'kill')).toBe(true);
    expect(state.troops).toBe(10);
  });

  it('an enemy that reaches the line takes its number from the squad', () => {
    const state = createBattle(stage([{ type: 'enemy', at: 0, x: 80, hp: 4 }, boss]), challenge);
    state.targetX = 330; // shoot the wrong lane
    for (let i = 0; i < 60 * 8; i++) step(state);
    expect(state.troops).toBe(6);
  });

  it('a gate only counts when the squad stands under it', () => {
    const gates: Spawn[] = [
      { type: 'gate', at: 0, x: LANE_X.left, op: { kind: 'mul', value: 2 } },
      { type: 'gate', at: 0, x: LANE_X.right, op: { kind: 'mul', value: 3 } },
    ];
    const state = createBattle(stage([...gates, boss]), challenge);
    state.targetX = LANE_X.left;
    for (let i = 0; i < 60 * 8; i++) step(state);
    expect(state.troops).toBe(20);
  });

  it('touching a gate edge is not enough, the squad must be in its lane', () => {
    const gate: Spawn = { type: 'gate', at: 0, x: LANE_X.left, op: { kind: 'mul', value: 2 } };
    const edge = createBattle(stage([gate, boss]), challenge);
    edge.targetX = LANE_X.left + 50; // still inside the gate's rectangle, at the lane's edge
    for (let i = 0; i < 60 * 8; i++) step(edge);
    expect(edge.troops).toBe(10);
    const centre = createBattle(stage([gate, boss]), challenge);
    centre.targetX = LANE_X.left + 20;
    for (let i = 0; i < 60 * 8; i++) step(centre);
    expect(centre.troops).toBe(20);
  });

  it('shooting a gate raises its number before you take it', () => {
    const state = createBattle(stage([{ type: 'gate', at: 0, x: LANE_X.left, op: { kind: 'add', value: 1 } }, boss]), challenge);
    state.targetX = LANE_X.left;
    for (let i = 0; i < 60 * 8; i++) step(state);
    expect(state.troops).toBeGreaterThan(11);
  });

  it('a gate behind a closed barrier gives nothing until the barrier is broken', () => {
    const locked = (hp: number): Spawn[] => [
      { type: 'barrier', at: 0, x: LANE_X.left, hp, group: 1 },
      { type: 'gate', at: 0.5, x: LANE_X.left, op: { kind: 'add', value: 50 }, lock: 1 },
    ];
    const closed = createBattle(stage([...locked(1e6), boss]), challenge);
    closed.targetX = LANE_X.left;
    for (let i = 0; i < 60 * 9; i++) step(closed);
    expect(closed.troops).toBe(10);

    const open = createBattle(stage([...locked(5), boss]), challenge);
    open.targetX = LANE_X.left;
    for (let i = 0; i < 60 * 9; i++) step(open);
    expect(open.events.some((e) => e.kind === 'open')).toBe(true);
    expect(open.troops).toBe(60);
  });

  it('a bigger squad shoots a wider spread', () => {
    expect(squadColumns(1)).toBe(1);
    expect(squadColumns(100)).toBeGreaterThan(squadColumns(10));
    expect(squadColumns(1e6)).toBe(5);
  });

  it('the final boss reaching the line loses the battle', () => {
    const state = createBattle(stage([{ type: 'boss', at: 0, x: 202, hp: 1e9, final: true }]), challenge);
    while (state.phase === 'run') step(state);
    expect(state.phase).toBe('lost');
  });
});

describe('stages', () => {
  it('has 12 stages, each ending with a final boss', () => {
    expect(STAGES).toHaveLength(12);
    STAGES.forEach((s, i) => {
      expect(s.id).toBe(i + 1);
      const last = s.spawns[s.spawns.length - 1];
      expect(last.type === 'boss' && last.final).toBe(true);
    });
  });

  it('the middle lane only holds enemies, the side lanes only hold help', () => {
    for (const stage of STAGES) {
      for (const sp of stage.spawns) {
        if (sp.type === 'enemy' || sp.type === 'boss') expect(sp.x).toBe(LANE_X.mid);
        else expect(sp.x).not.toBe(LANE_X.mid);
        if (sp.type === 'gate') expect(sp.op.kind).not.toBe('sub');
      }
    }
  });

  it('enemies keep coming and a boss arrives every 20 seconds', () => {
    const stage = STAGES[5];
    const times = stage.spawns.filter((s) => s.type === 'enemy').map((s) => s.at);
    const gaps = times.slice(1).map((t, i) => t - times[i]);
    expect(Math.max(...gaps)).toBeLessThan(0.5);
    const bosses = stage.spawns.filter((s) => s.type === 'boss' && !s.final).map((s) => s.at);
    expect(bosses).toEqual([20, 40]);
  });

  it('every stage can be cleared in challenge mode by careful play', () => {
    for (const stage of STAGES) {
      const result = autoplay(stage, challenge);
      expect(result.phase, stage.name).toBe('won');
    }
  });

  it('standing still in the middle loses most stages', () => {
    const losses = STAGES.filter((stage) => {
      const state = createBattle(stage, challenge);
      while (state.phase === 'run') step(state);
      return state.phase === 'lost';
    });
    expect(losses.length).toBeGreaterThan(6);
  });

  it('is deterministic, so recorded times are comparable', () => {
    const a = autoplay(STAGES[4], challenge);
    const b = autoplay(STAGES[4], challenge);
    expect(clearTimeCs(a)).toBe(clearTimeCs(b));
  });

  it('a stronger squad beats the final boss sooner', () => {
    const stage = STAGES[0];
    const small = autoplay(stage, challenge);
    const big = autoplay(stage, { ...challenge, power: 2 });
    expect(big.time).toBeLessThan(small.time);
  });
});

describe('economy', () => {
  it('challenge mode ignores upgrades and heroes', () => {
    const save = { ...newSave(0), buildings: { barracks: 5, forge: 5, vault: 5 }, hero: 'archer' as const };
    expect(battleOptions(save, 'challenge')).toEqual(challenge);
    expect(battleOptions(save, 'normal')).toEqual({ startTroops: 20, power: 1.25, startWeapon: 'crossbow' });
  });

  it('knight adds 20% starting troops', () => {
    const save = { ...newSave(0), buildings: { barracks: 5, forge: 0, vault: 0 } };
    expect(battleOptions(save, 'normal').startTroops).toBe(24);
  });

  it('upgrade cost grows by 1.5x per level', () => {
    expect(upgradeCost('barracks', 0)).toBe(50);
    expect(upgradeCost('barracks', 2)).toBe(113);
  });

  it('gold, stars and offline income', () => {
    const stage = STAGES[0];
    const save = newSave(0);
    expect(battleGold(stage, true, 10, save)).toBe(stage.baseGold + 20);
    expect(battleGold(stage, false, 0, save)).toBe(Math.floor(stage.baseGold * 0.3));
    expect(starsFor(0)).toBe(3);
    expect(starsFor(2)).toBe(2);
    expect(starsFor(5)).toBe(1);
    expect(offlineGold(STAGES, 2, 2 * 3_600_000)).toBe((5 + 10) * 2);
    expect(offlineGold(STAGES, 1, 100 * 3_600_000)).toBe(5 * 8);
  });
});

describe('ranking', () => {
  it('keeps the 10 fastest records, oldest first on ties', () => {
    let board: Board = {};
    for (let i = 0; i < 12; i++) board = addRecord(board, 1, { name: `p${i}`, timeCs: 3000 - i * 10, date: i }).board;
    const top = topRecords(board, 1);
    expect(top).toHaveLength(10);
    expect(top[0].timeCs).toBe(2890);
    expect(rankFor(board, 1, 1000)).toBe(1);
    expect(rankFor(board, 1, 9999)).toBeNull();
    const tie = addRecord(board, 1, { name: 'late', timeCs: 2890, date: 99 });
    expect(tie.rank).toBe(2);
  });

  it('cleans names', () => {
    expect(cleanName('  ')).toBe('익명');
    expect(cleanName('가나다라마바사아자차')).toBe('가나다라마바사아');
  });
});

describe('save', () => {
  it('round-trips and survives broken data', () => {
    const store = memoryStore();
    const save = { ...newSave(5), gold: 123 };
    writeSave(store, save);
    expect(loadSave(store, 9).gold).toBe(123);
    store.data['seongmun.save'] = '{broken';
    expect(loadSave(store, 9).gold).toBe(0);
  });
});

describe('time format', () => {
  it('formats hundredths', () => {
    expect(formatTime(6543)).toBe('1:05.43');
  });
});
