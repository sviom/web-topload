import { describe, expect, it } from 'vitest';
import { applyGate } from './gates';
import { STAGES, bestTroops, CHALLENGE_START_TROOPS } from './levels';
import { autoplay } from './bot';
import { createBattle, step, clearTimeCs, formatTime } from './battle';
import { battleOptions, battleGold, offlineGold, starsFor, upgradeCost } from './economy';
import { addRecord, rankFor, topRecords, cleanName, type Board } from './ranking';
import { loadSave, newSave, writeSave, type KeyValueStore } from './save';

const challenge = { startTroops: CHALLENGE_START_TROOPS, power: 1, towerDamage: 1 };

function memoryStore(): KeyValueStore & { data: Record<string, string> } {
  const data: Record<string, string> = {};
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v) };
}

describe('gates', () => {
  it('applies each operation and never goes below zero', () => {
    expect(applyGate(10, { kind: 'add', value: 5 })).toBe(15);
    expect(applyGate(10, { kind: 'sub', value: 15 })).toBe(0);
    expect(applyGate(10, { kind: 'mul', value: 3 })).toBe(30);
    expect(applyGate(11, { kind: 'div', value: 2 })).toBe(5);
    expect(applyGate(10.7, { kind: 'add', value: 1 })).toBe(11);
  });
});

describe('stages', () => {
  it('has 12 stages with growing defenders and gold', () => {
    expect(STAGES).toHaveLength(12);
    STAGES.forEach((s, i) => {
      expect(s.id).toBe(i + 1);
      expect(s.defenders).toBeLessThan(bestTroops(s.rows, CHALLENGE_START_TROOPS));
    });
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
      while (state.phase === 'run' || state.phase === 'siege') step(state);
      return state.phase === 'lost';
    });
    expect(losses.length).toBeGreaterThan(6);
  });

  it('is deterministic, so recorded times are comparable', () => {
    const a = autoplay(STAGES[4], challenge);
    const b = autoplay(STAGES[4], challenge);
    expect(clearTimeCs(a)).toBe(clearTimeCs(b));
  });

  it('a bigger army breaks the wall faster', () => {
    const stage = STAGES[0];
    const small = autoplay(stage, challenge);
    const big = autoplay(stage, { ...challenge, startTroops: 40 });
    expect(big.time).toBeLessThan(small.time);
  });
});

describe('economy', () => {
  it('challenge mode ignores upgrades and heroes', () => {
    const save = { ...newSave(0), buildings: { barracks: 5, forge: 5, vault: 5 }, hero: 'archer' as const };
    expect(battleOptions(save, 'challenge')).toEqual(challenge);
    expect(battleOptions(save, 'normal')).toEqual({ startTroops: 20, power: 1.25, towerDamage: 0.7 });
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
    expect(starsFor(stage, stage.defenders)).toBe(3);
    expect(starsFor(stage, 1)).toBe(1);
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
