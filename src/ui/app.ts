import { clearTimeCs, formatTime, type BattleState } from '../game/battle';
import {
  BUILDINGS,
  HEROES,
  MAX_BUILDING_LEVEL,
  OFFLINE_CAP_HOURS,
  battleGold,
  battleOptions,
  heroUnlocked,
  offlineGold,
  starsFor,
  upgradeCost,
} from '../game/economy';
import { CHALLENGE_START_TROOPS, STAGES } from '../game/levels';
import { NAME_MAX, addRecord, loadBoard, rankFor, topRecords, writeBoard, type Board } from '../game/ranking';
import { loadSave, writeSave, type SaveData } from '../game/save';
import type { BattleMode, BuildingId, HeroId } from '../game/types';
import { mountBattle, type BattleView } from './battleView';

interface ResultInfo {
  stageIndex: number;
  mode: BattleMode;
  won: boolean;
  timeCs: number;
  troops: number;
  gold: number;
  stars: number;
  newConquest: boolean;
  starBonus: number;
  rank: number | null;
  recorded: boolean;
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const starText = (n: number) => '★'.repeat(n) + '☆'.repeat(3 - n);
const fmtNum = (n: number) => Math.floor(n).toLocaleString('ko-KR');

export function startApp(root: HTMLElement): void {
  const store = window.localStorage;
  let save: SaveData = loadSave(store, Date.now());
  let board: Board = loadBoard(store);
  let battle: BattleView | null = null;
  let selected = Math.min(save.conquered, STAGES.length - 1);
  let rankingStage = 1;
  let offlineNotice = 0;

  const persist = () => {
    save.lastSeen = Date.now();
    writeSave(store, save);
  };

  const collectOffline = () => {
    const gained = offlineGold(STAGES, save.conquered, Date.now() - save.lastSeen);
    if (gained > 0) {
      save.gold += gained;
      offlineNotice += gained;
    }
    persist();
  };
  collectOffline();
  // keep lastSeen fresh so offline income only counts real time away
  window.setInterval(() => !battle && persist(), 30_000);

  function show(html: string) {
    battle?.destroy();
    battle = null;
    root.innerHTML = `<div class="screen">${html}</div>`;
  }

  function on(selector: string, handler: (el: HTMLElement) => void) {
    root.querySelectorAll<HTMLElement>(selector).forEach((el) => el.addEventListener('click', () => handler(el)));
  }

  const goldBar = () => `<div class="gold">💰 ${fmtNum(save.gold)}</div>`;

  // ---------- title ----------
  function title() {
    const notice = offlineNotice
      ? `<p class="notice">자리를 비운 동안 점령한 성에서 금화 ${fmtNum(offlineNotice)}개가 모였어요.</p>`
      : '';
    offlineNotice = 0;
    show(`
      <div class="title">
        <div class="logo">🏰</div>
        <h1>성문돌파</h1>
        <p class="sub">관문을 골라 군대를 불리고, 성벽을 무너뜨리세요.</p>
        ${notice}
        <div class="stack">
          <button class="primary" data-go="map">${save.conquered ? '이어하기' : '시작하기'}</button>
          <button data-go="ranking">랭킹</button>
          <button data-go="help">조작 방법</button>
        </div>
      </div>`);
    on('[data-go="map"]', () => map());
    on('[data-go="ranking"]', () => ranking());
    on('[data-go="help"]', () => help());
  }

  function help() {
    show(`
      <header><button data-back>←</button><h2>조작 방법</h2><span></span></header>
      <div class="panel prose">
        <p><b>이동</b>: 마우스를 좌우로 움직이거나, ←/→ 또는 A/D 키를 누르세요.</p>
        <p><b>관문</b>: 파란 관문은 병력을 늘리고, 빨간 관문은 줄여요. ⚡ 질주 관문은 5초 동안 1.5배 빨라져요.</p>
        <p><b>적 부대와 궁수탑</b>: 적 부대는 같은 수만큼 병력을 없애고, 궁수탑 옆 붉은 구역에서는 계속 병력이 줄어요. 반대편으로 피하세요.</p>
        <p><b>성벽</b>: 남은 병력이 수비군보다 많으면 함락해요. 병력이 많을수록 더 빨리 무너뜨려요.</p>
        <p><b>기록 도전</b>: 점령한 성에서 업그레이드와 영웅 없이 시작 병력 ${CHALLENGE_START_TROOPS}명으로 클리어 시간을 겨뤄요.</p>
        <p><b>일시정지</b>: Esc 또는 스페이스.</p>
      </div>`);
    on('[data-back]', () => title());
  }

  // ---------- map ----------
  function map() {
    const regions = [...new Set(STAGES.map((s) => s.region))];
    const nodes = regions
      .map((region) => {
        const items = STAGES.map((s, i) => ({ s, i }))
          .filter(({ s }) => s.region === region)
          .map(({ s, i }) => {
            const state = i < save.conquered ? 'done' : i === save.conquered ? 'next' : 'locked';
            const stars = save.stars[i] ?? 0;
            return `<button class="node ${state} ${i === selected ? 'sel' : ''}" data-stage="${i}" ${state === 'locked' ? 'disabled' : ''}>
              <span class="node-name">${s.id}. ${esc(s.name)}</span>
              <span class="node-meta">${state === 'done' ? starText(stars) : state === 'next' ? '도전 가능' : '🔒'}</span>
            </button>`;
          })
          .join('');
        return `<section class="region"><h3>${esc(region)}</h3><div class="nodes">${items}</div></section>`;
      })
      .join('');

    const s = STAGES[selected];
    const conquered = selected < save.conquered;
    const top = topRecords(board, s.id, 3);
    const records = top.length
      ? `<ol class="mini-rank">${top.map((r) => `<li><span>${esc(r.name)}</span><span>${formatTime(r.timeCs)}</span></li>`).join('')}</ol>`
      : '<p class="muted">아직 기록이 없어요.</p>';

    show(`
      <header><button data-back>←</button><h2>지도</h2>${goldBar()}</header>
      <div class="map">${nodes}</div>
      <div class="panel detail">
        <h3>${s.id}. ${esc(s.name)} ${conquered ? `<span class="stars">${starText(save.stars[selected] ?? 0)}</span>` : ''}</h3>
        <p class="muted">수비군 ${fmtNum(s.defenders)} · 보상 ${s.baseGold}+ 금화 · 점령 시 시간당 ${s.incomePerHour} 금화</p>
        <div class="row">
          <button class="primary" data-fight="normal">출전</button>
          <button data-fight="challenge" ${conquered ? '' : 'disabled'} title="${conquered ? '' : '점령한 성에서만 할 수 있어요'}">⏱ 기록 도전</button>
        </div>
        <h4>최고 기록</h4>
        ${records}
      </div>
      <div class="row bottom">
        <button data-go="domain">🏠 영지</button>
        <button data-go="ranking">🏆 랭킹</button>
      </div>`);
    on('[data-back]', () => title());
    on('[data-stage]', (el) => {
      selected = Number(el.dataset.stage);
      map();
    });
    on('[data-fight]', (el) => fight(selected, el.dataset.fight as BattleMode));
    on('[data-go="domain"]', () => domain());
    on('[data-go="ranking"]', () => {
      rankingStage = STAGES[selected].id;
      ranking();
    });
  }

  // ---------- domain ----------
  function domain() {
    const buildings = (Object.keys(BUILDINGS) as BuildingId[])
      .map((id) => {
        const b = BUILDINGS[id];
        const lv = save.buildings[id];
        const maxed = lv >= MAX_BUILDING_LEVEL;
        const cost = upgradeCost(id, lv);
        return `<div class="card">
          <div><b>${b.name}</b> <span class="muted">Lv.${lv}</span></div>
          <div class="muted">${b.effect(lv)}${maxed ? '' : ` → ${b.effect(lv + 1)}`}</div>
          <button data-up="${id}" ${maxed || save.gold < cost ? 'disabled' : ''}>${maxed ? '최대 레벨' : `업그레이드 💰${fmtNum(cost)}`}</button>
        </div>`;
      })
      .join('');
    const heroes = (Object.keys(HEROES) as HeroId[])
      .map((id) => {
        const h = HEROES[id];
        const unlocked = heroUnlocked(id, save.conquered);
        return `<button class="card hero ${save.hero === id ? 'sel' : ''}" data-hero="${id}" ${unlocked ? '' : 'disabled'}>
          <span class="hero-icon">${h.icon}</span><b>${h.name}</b>
          <span class="muted">${unlocked ? h.ability : `성 ${h.unlockAt}곳 점령 시 해금`}</span>
        </button>`;
      })
      .join('');
    show(`
      <header><button data-back>←</button><h2>영지</h2>${goldBar()}</header>
      <h3 class="section">건물</h3>
      <div class="cards">${buildings}</div>
      <h3 class="section">출전 영웅</h3>
      <div class="cards heroes">${heroes}</div>
      <p class="muted small">점령한 성은 시간당 금화를 만들어요. 자리를 비운 동안 최대 ${OFFLINE_CAP_HOURS}시간까지 쌓여요.</p>`);
    on('[data-back]', () => map());
    on('[data-up]', (el) => {
      const id = el.dataset.up as BuildingId;
      const cost = upgradeCost(id, save.buildings[id]);
      if (save.gold >= cost && save.buildings[id] < MAX_BUILDING_LEVEL) {
        save.gold -= cost;
        save.buildings[id]++;
        persist();
      }
      domain();
    });
    on('[data-hero]', (el) => {
      save.hero = el.dataset.hero as HeroId;
      persist();
      domain();
    });
  }

  // ---------- battle ----------
  function fight(stageIndex: number, mode: BattleMode) {
    const stage = STAGES[stageIndex];
    show(`<div class="battle-host">${mode === 'challenge' ? '<div class="badge">⏱ 기록 도전</div>' : ''}</div>`);
    const host = root.querySelector<HTMLElement>('.battle-host')!;
    battle = mountBattle(host, stage, battleOptions(save, mode), (state) => {
      battle = null;
      finishBattle(stageIndex, mode, state);
    });
  }

  function finishBattle(stageIndex: number, mode: BattleMode, state: BattleState) {
    const stage = STAGES[stageIndex];
    const won = state.phase === 'won';
    const info: ResultInfo = {
      stageIndex,
      mode,
      won,
      timeCs: clearTimeCs(state),
      troops: Math.floor(state.troops),
      gold: 0,
      stars: won ? starsFor(stage, state.troops) : 0,
      newConquest: false,
      starBonus: 0,
      rank: null,
      recorded: false,
    };
    if (mode === 'normal') {
      info.gold = battleGold(stage, won, state.troops, save);
      save.gold += info.gold;
      if (won) {
        if (stageIndex === save.conquered) {
          save.conquered++;
          info.newConquest = true;
        }
        const prev = save.stars[stageIndex] ?? 0;
        if (info.stars === 3 && prev < 3) {
          info.starBonus = Math.floor(stage.baseGold * 0.5);
          save.gold += info.starBonus;
        }
        save.stars[stageIndex] = Math.max(prev, info.stars);
        if (info.newConquest) selected = Math.min(save.conquered, STAGES.length - 1);
      }
      persist();
    } else if (won) {
      info.rank = rankFor(board, stage.id, info.timeCs);
    }
    result(info);
  }

  function result(info: ResultInfo) {
    const stage = STAGES[info.stageIndex];
    const lines: string[] = [];
    if (info.won) lines.push(`<div class="big-time">${formatTime(info.timeCs)}</div>`);
    if (info.mode === 'normal') {
      if (info.won) lines.push(`<p class="stars big">${starText(info.stars)}</p>`);
      lines.push(`<p>💰 금화 +${fmtNum(info.gold)}${info.starBonus ? ` (별 3개 보너스 +${info.starBonus})` : ''}</p>`);
      if (info.newConquest) lines.push(`<p class="notice">${esc(stage.name)}을(를) 점령했어요! 이제 이 성에서 기록 도전을 할 수 있어요.</p>`);
      if (!info.won) lines.push('<p class="muted">영지에서 병영과 대장간을 업그레이드하고 다시 도전해 보세요.</p>');
    } else if (info.won) {
      if (info.recorded) lines.push(`<p class="notice">${info.rank}위로 등록했어요!</p>`);
      else if (info.rank)
        lines.push(`
          <p class="notice">${info.rank}위 기록이에요! 이름을 남기세요.</p>
          <div class="row"><input id="name" maxlength="${NAME_MAX}" value="${esc(save.playerName)}" placeholder="이름 (최대 ${NAME_MAX}자)" /><button class="primary" data-record>등록</button></div>`);
      else lines.push('<p class="muted">10위 안에 들지 못했어요. 질주 관문을 노려 보세요.</p>');
    } else {
      lines.push('<p class="muted">기록 도전은 업그레이드 없이 겨뤄요. 관문 선택과 회피가 관건이에요.</p>');
    }

    show(`
      <div class="result ${info.won ? 'win' : 'lose'}">
        <h1>${info.won ? '함락 성공!' : '패배'}</h1>
        <p class="muted">${stage.id}. ${esc(stage.name)} · ${info.mode === 'challenge' ? '⏱ 기록 도전' : '일반 출전'}</p>
        ${lines.join('')}
        <div class="stack">
          <button class="primary" data-again>다시 하기</button>
          ${info.mode === 'challenge' ? '<button data-ranking>랭킹 보기</button>' : ''}
          <button data-map>지도로</button>
        </div>
      </div>`);
    on('[data-again]', () => fight(info.stageIndex, info.mode));
    on('[data-map]', () => map());
    on('[data-ranking]', () => {
      rankingStage = stage.id;
      ranking();
    });
    const input = root.querySelector<HTMLInputElement>('#name');
    const submit = () => {
      if (!input) return;
      save.playerName = input.value.trim().slice(0, NAME_MAX);
      persist();
      const added = addRecord(board, stage.id, { name: save.playerName, timeCs: info.timeCs, date: Date.now() });
      board = added.board;
      writeBoard(store, board);
      result({ ...info, rank: added.rank, recorded: true });
    };
    on('[data-record]', submit);
    input?.addEventListener('keydown', (e) => e.key === 'Enter' && submit());
    input?.focus();
    input?.select();
  }

  // ---------- ranking ----------
  function ranking() {
    const options = STAGES.map(
      (s) => `<option value="${s.id}" ${s.id === rankingStage ? 'selected' : ''}>${s.id}. ${esc(s.name)}</option>`,
    ).join('');
    const list = topRecords(board, rankingStage);
    const rows = list.length
      ? list
          .map(
            (r, i) =>
              `<tr><td>${i + 1}</td><td>${esc(r.name)}</td><td class="mono">${formatTime(r.timeCs)}</td><td class="muted">${new Date(r.date).toLocaleDateString('ko-KR')}</td></tr>`,
          )
          .join('')
      : '<tr><td colspan="4" class="muted">아직 기록이 없어요. 점령한 성에서 ⏱ 기록 도전을 해 보세요.</td></tr>';
    show(`
      <header><button data-back>←</button><h2>랭킹</h2><span></span></header>
      <div class="panel">
        <select id="stage-select">${options}</select>
        <p class="muted small">기록 도전 모드의 클리어 시간이에요. 모두 시작 병력 ${CHALLENGE_START_TROOPS}명, 업그레이드와 영웅 없이 겨뤄요. 이 브라우저에만 저장돼요.</p>
        <table class="rank"><thead><tr><th>#</th><th>이름</th><th>시간</th><th>날짜</th></tr></thead><tbody>${rows}</tbody></table>
      </div>`);
    on('[data-back]', () => (save.conquered ? map() : title()));
    root.querySelector<HTMLSelectElement>('#stage-select')!.addEventListener('change', (e) => {
      rankingStage = Number((e.target as HTMLSelectElement).value);
      ranking();
    });
  }

  title();
}
