import type { HeroId } from './types';
import type { KeyValueStore } from './save';

export const RANKING_KEY = 'seongmun.ranking';
export const RANKING_SIZE = 10;
export const NAME_MAX = 8;

export interface RankRecord {
  name: string;
  /** Clear time in hundredths of a second. */
  timeCs: number;
  date: number;
  hero?: HeroId;
}

export type Board = Record<number, RankRecord[]>;

function compare(a: RankRecord, b: RankRecord): number {
  return a.timeCs - b.timeCs || a.date - b.date;
}

export function topRecords(board: Board, stageId: number, count = RANKING_SIZE): RankRecord[] {
  return (board[stageId] ?? []).slice().sort(compare).slice(0, count);
}

/** 1-based rank a time would take, or null when it would not make the top list. */
export function rankFor(board: Board, stageId: number, timeCs: number): number | null {
  const list = topRecords(board, stageId);
  const rank = list.filter((r) => r.timeCs <= timeCs).length + 1;
  return rank <= RANKING_SIZE ? rank : null;
}

export function cleanName(name: string): string {
  const trimmed = name.trim().slice(0, NAME_MAX);
  return trimmed || '익명';
}

export function addRecord(board: Board, stageId: number, record: RankRecord): { board: Board; rank: number | null } {
  const entry = { ...record, name: cleanName(record.name) };
  const list = [...(board[stageId] ?? []), entry].sort(compare).slice(0, RANKING_SIZE);
  const index = list.indexOf(entry);
  return { board: { ...board, [stageId]: list }, rank: index >= 0 ? index + 1 : null };
}

export function loadBoard(store: KeyValueStore): Board {
  try {
    const raw = store.getItem(RANKING_KEY);
    const data = raw ? (JSON.parse(raw) as { version?: number; records?: Board }) : null;
    return data?.records ?? {};
  } catch {
    return {};
  }
}

export function writeBoard(store: KeyValueStore, board: Board): void {
  store.setItem(RANKING_KEY, JSON.stringify({ version: 1, records: board }));
}
