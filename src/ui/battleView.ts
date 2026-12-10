import {
    FIELD_WIDTH,
  GATE_FIRE_SECONDS,
  LANES,
  PICKUP_REACH,
  inPickupReach,
  LINE_Y,
  STEP,
  X_MAX,
  X_MIN,
  clearTimeCs,
  createBattle,
  formatTime,
  step,
  type BattleOptions,
  type BattleState,
  type Arrow,
  type Entity,
  isLocked,
  squadColumns,
  squadWidth,
} from '../game/battle';
import { WEAPONS, gateLabel, isGoodGate } from '../game/gates';
import type { Stage, WeaponId } from '../game/types';

const W = FIELD_WIDTH;
const H = 720;
const COUNTDOWN = 3;
/** How long the weapon swap banner stays up. */
const SWAP_SECONDS = 1.8;

/** Whether a Korean word ends in a final consonant, to pick 으로 or 로. */
function hasBatchim(word: string): boolean {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  if (code < 0 || code > 11171) return false;
  const final = code % 28;
  return final !== 0 && final !== 8; // ㄹ takes 로
}

const COLORS = {
  water: '#3f7fd0',
  stone: '#d8c9ad',
  stoneDark: '#cdbd9f',
  rail: '#a8977a',
  gold: '#f0b429',
  wood: '#8b5a2b',
  good: '#2f6fe0',
  bad: '#d9443b',
  weapon: '#e8a317',
  army: '#2f6fe0',
  enemy: '#c2352c',
  boss: '#7a1f1a',
  wall: '#8b6a43',
  text: '#ffffff',
  ink: '#1f2328',
};

interface Floater {
  text: string;
  x: number;
  y: number;
  life: number;
  color: string;
}

export interface BattleView {
  destroy(): void;
}

/** Runs a battle on a canvas. Calls onEnd once the battle is decided. */
export function mountBattle(
  host: HTMLElement,
  stage: Stage,
  options: BattleOptions,
  onEnd: (state: BattleState) => void,
  /** Leaving from the pause menu: no reward and no record. */
  onExit: (to: 'title' | 'map' | 'retry') => void,
): BattleView {
  const canvas = document.createElement('canvas');
  canvas.className = 'battle-canvas';
  host.appendChild(canvas);
  const pauseBtn = document.createElement('button');
  pauseBtn.className = 'pause-btn';
  pauseBtn.textContent = 'Ⅱ';
  pauseBtn.title = '일시정지 (Esc)';
  host.appendChild(pauseBtn);
  const menu = document.createElement('div');
  menu.className = 'pause-menu';
  menu.hidden = true;
  menu.innerHTML = `
    <h2>일시정지</h2>
    <button class="primary" data-act="resume">계속하기</button>
    <button data-act="retry">처음부터 다시</button>
    <button data-act="map">지도로</button>
    <button data-act="title">메인 화면으로</button>
    <p>나가면 이번 전투의 보상과 기록은 남지 않아요.</p>`;
  host.appendChild(menu);

  const ctx = canvas.getContext('2d')!;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  ctx.scale(dpr, dpr);

  const state = createBattle(stage, options);
  // handy for debugging and automated play-tests in the dev server only
  if (import.meta.env.DEV) (window as unknown as { __battle?: BattleState }).__battle = state;

  const finalAt = stage.spawns[stage.spawns.length - 1].at;
  const floaters: Floater[] = [];
  /** Arrow keys jump between lane centres, so a key press always lands squarely in a lane. */
  const stepLane = (dir: -1 | 1) => {
    let cur = 0;
    LANES.forEach((x, i) => {
      if (Math.abs(x - state.targetX) < Math.abs(LANES[cur] - state.targetX)) cur = i;
    });
    state.targetX = LANES[Math.max(0, Math.min(LANES.length - 1, cur + dir))];
  };
  let seenEvents = 0;
  let countdown = COUNTDOWN;
  let paused = false;
  let ended = false;
  let endDelay = 1.2;
  let last = performance.now();
  let acc = 0;
  let shake = 0;
  /** Big banner shown for a moment after a weapon swap. */
  let swap: { from: WeaponId; to: WeaponId; life: number } | undefined;
  let raf = 0;
  let destroyed = false;

  const toFieldX = (clientX: number) => {
    const rect = canvas.getBoundingClientRect();
    return ((clientX - rect.left) / rect.width) * W;
  };
  const onPointer = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' || e.buttons > 0) state.targetX = Math.min(X_MAX, Math.max(X_MIN, toFieldX(e.clientX)));
  };
  const setPaused = (p: boolean) => {
    if (ended) return;
    paused = p;
    menu.hidden = !p;
    last = performance.now();
    acc = 0;
  };
  menu.addEventListener('click', (e) => {
    const act = (e.target as HTMLElement).closest<HTMLElement>('[data-act]')?.dataset.act;
    if (!act) return;
    if (act === 'resume') return setPaused(false);
    cancelAnimationFrame(raf);
    cleanup();
    onExit(act as 'title' | 'map' | 'retry');
  });
  const onKey = (e: KeyboardEvent, down: boolean) => {
    const k = e.key.toLowerCase();
    if (k === 'arrowleft' || k === 'a' || k === 'arrowright' || k === 'd') {
      if (down && !e.repeat && !paused) stepLane(k === 'arrowleft' || k === 'a' ? -1 : 1);
    }
    else if (down && (k === 'escape' || k === ' ' || k === 'p')) setPaused(!paused);
    else return;
    e.preventDefault();
  };
  const keydown = (e: KeyboardEvent) => onKey(e, true);
  const keyup = (e: KeyboardEvent) => onKey(e, false);
  const onVisibility = () => {
    if (document.hidden) setPaused(true);
  };

  canvas.addEventListener('pointermove', onPointer);
  canvas.addEventListener('pointerdown', (e) => {
    if (paused) setPaused(false);
    onPointer(e);
  });
  pauseBtn.addEventListener('click', () => setPaused(!paused));
  window.addEventListener('keydown', keydown);
  window.addEventListener('keyup', keyup);
  document.addEventListener('visibilitychange', onVisibility);

  let shownWeapon: WeaponId = state.weapon;
  const addFloater = (text: string, x: number, y: number, color: string) => floaters.push({ text, x, y, life: 1.1, color });

  function consumeEvents() {
    for (; seenEvents < state.events.length; seenEvents++) {
      const ev = state.events[seenEvents];
      if (ev.kind === 'gate') {
        const diff = ev.after - ev.before;
        addFloater(diff >= 0 ? `+${diff}` : `${diff}`, state.x, LINE_Y - 70, diff >= 0 ? COLORS.good : COLORS.bad);
      } else if (ev.kind === 'weapon') {
        swap = { from: swap && swap.life > 0 ? swap.to : shownWeapon, to: ev.weapon, life: SWAP_SECONDS };
        shownWeapon = ev.weapon;
      } else if (ev.kind === 'breach') {
        addFloater(`-${ev.lost}`, ev.x, LINE_Y - 30, COLORS.bad);
        shake = 10;
      } else if (ev.kind === 'kill' && ev.boss) addFloater('보스 격파!', ev.x, ev.y, COLORS.ink);
    }
  }

  function update(dt: number) {
    if (paused) return;
    if (countdown > 0) {
      countdown -= dt;
      return;
    }
    if (ended) {
      endDelay -= dt;
      if (endDelay <= 0) {
        cancelAnimationFrame(raf);
        cleanup();
        onEnd(state);
      }
      return;
    }
    acc += dt;
    while (acc >= STEP && !ended) {
      step(state);
      acc -= STEP;
      if (state.phase !== 'run') ended = true;
    }
    consumeEvents();
    shake *= 0.88;
    if (swap) swap.life -= dt;
    for (const f of floaters) {
      f.y -= 50 * dt;
      f.life -= dt;
    }
    while (floaters.length && floaters[0].life <= 0) floaters.shift();
  }

  function roundRect(x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function label(text: string, x: number, y: number, color: string, size = 18) {
    ctx.font = `bold ${size}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 4;
    ctx.strokeStyle = 'rgba(255,255,255,0.9)';
    ctx.strokeText(text, x, y);
    ctx.fillStyle = color;
    ctx.fillText(text, x, y);
  }

  /** Soldiers in neat rows, filling the given width. */
  function formation(cx: number, cy: number, n: number, color: string, width: number, perRow: number) {
    const cols = Math.min(n, perRow);
    const rows = Math.ceil(n / perRow);
    const gap = cols > 1 ? width / (cols - 1) : 0;
    ctx.fillStyle = color;
    ctx.strokeStyle = 'rgba(0,0,0,0.25)';
    ctx.lineWidth = 1;
    for (let i = 0; i < n; i++) {
      const r = Math.floor(i / perRow);
      const c = i % perRow;
      const x = cx - ((cols - 1) * gap) / 2 + c * gap;
      const y = cy - ((rows - 1) * 9) / 2 + r * 9;
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  function drawEntity(e: Entity) {
    const x0 = e.x - e.w / 2;
    const y0 = e.y - e.h / 2;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    if (e.type === 'gate') {
      const op = e.op!;
      const locked = isLocked(state, e);
      const golden = op.kind === 'add' && op.value >= 10 && !e.small;
      ctx.globalAlpha = locked ? 0.45 : 0.9;
      ctx.fillStyle = locked ? '#8a8f98' : golden ? COLORS.gold : isGoodGate(op) ? COLORS.good : COLORS.bad;
      roundRect(x0, y0, e.w, e.h, e.small ? 5 : 8);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = COLORS.text;
      ctx.font = `bold ${e.small ? 15 : 22}px system-ui, sans-serif`;
      ctx.fillText(locked ? `🔒 ${gateLabel(op)}` : gateLabel(op), e.x, e.y + 1);
      if (op.kind !== 'mul' && e.progress > 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.8)';
        ctx.fillRect(x0 + 8, y0 + e.h - 6, (e.w - 16) * Math.min(1, e.progress / GATE_FIRE_SECONDS), 3);
      }
    } else if (e.type === 'barrier') {
      ctx.fillStyle = COLORS.wood;
      roundRect(x0, y0, e.w, e.h, 4);
      ctx.fill();
      ctx.strokeStyle = '#5e3b1a';
      ctx.lineWidth = 2;
      for (let x = x0 + 14; x < x0 + e.w; x += 14) {
        ctx.beginPath();
        ctx.moveTo(x, y0 + 3);
        ctx.lineTo(x, y0 + e.h - 3);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(0,0,0,0.45)';
      roundRect(e.x - 26, e.y - 11, 52, 22, 6);
      ctx.fill();
      ctx.fillStyle = COLORS.text;
      ctx.font = 'bold 16px system-ui, sans-serif';
      ctx.fillText(`${Math.ceil(e.hp)}`, e.x, e.y + 1);
    } else if (e.type === 'weapon') {
      const w = WEAPONS[e.weapon!];
      const locked = isLocked(state, e);
      ctx.globalAlpha = locked ? 0.5 : 1;
      ctx.fillStyle = w.color;
      roundRect(x0, y0, e.w, e.h, 8);
      ctx.fill();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.font = '24px system-ui, sans-serif';
      ctx.fillText(w.icon, e.x, e.y + 1);
      label(w.name, e.x, y0 - 12, w.color, 14);
    } else if (e.type === 'enemy') {
      // the column is drawn as an unbroken carpet of soldiers that thins out as it is shot
      const n = Math.max(1, Math.round((16 * e.hp) / e.maxHp));
      formation(e.x, e.y, n, COLORS.enemy, e.w - 12, 8);
    } else {
      ctx.fillStyle = COLORS.boss;
      roundRect(x0, y0, e.w, e.h, 14);
      ctx.fill();
      ctx.font = '34px system-ui, sans-serif';
      ctx.fillText(e.final ? '👑' : '👹', x0 + 30, e.y);
      ctx.fillStyle = COLORS.text;
      ctx.font = 'bold 24px system-ui, sans-serif';
      ctx.fillText(`${Math.ceil(e.hp)}`, e.x + 18, e.y - 6);
      ctx.fillStyle = 'rgba(255,255,255,0.3)';
      ctx.fillRect(x0 + 60, e.y + 14, e.w - 72, 6);
      ctx.fillStyle = '#ffb4a8';
      ctx.fillRect(x0 + 60, e.y + 14, (e.w - 72) * (e.hp / e.maxHp), 6);
      label(e.final ? '적장' : '보스', e.x, y0 - 12, COLORS.boss, 15);
    }
  }

  function drawArrow(a: Arrow) {
    const color = WEAPONS[a.weapon].color;
    if (a.weapon === 'fire') {
      ctx.fillStyle = 'rgba(255,190,60,0.45)';
      ctx.beginPath();
      ctx.arc(a.x, a.y + 6, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(a.x, a.y + 6, 7, 0, Math.PI * 2);
      ctx.fill();
      return;
    }
    const bolt = a.weapon === 'crossbow';
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = bolt ? 4 : 2.5;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y + 4);
    ctx.lineTo(a.x, a.y + (bolt ? 18 : 14));
    ctx.stroke();
    // arrow head
    const head = bolt ? 5 : 3.5;
    ctx.beginPath();
    ctx.moveTo(a.x, a.y - 2);
    ctx.lineTo(a.x - head, a.y + 5);
    ctx.lineTo(a.x + head, a.y + 5);
    ctx.fill();
  }

  /** A banner across the field saying which weapon was swapped for which. */
  function drawSwap(sw: { from: WeaponId; to: WeaponId; life: number }) {
    const to = WEAPONS[sw.to];
    const from = WEAPONS[sw.from];
    const t = SWAP_SECONDS - sw.life;
    const alpha = Math.min(1, t * 6, sw.life * 2.5);
    // a flash of the new weapon's colour around the edges
    ctx.globalAlpha = Math.max(0, 0.35 - t * 0.5);
    ctx.fillStyle = to.color;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = alpha;
    const y = 250;
    ctx.fillStyle = to.color;
    ctx.fillRect(0, y - 46, W, 92);
    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.fillRect(0, y - 46, W, 3);
    ctx.fillRect(0, y + 43, W, 3);
    ctx.fillStyle = COLORS.text;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = 'bold 15px system-ui, sans-serif';
    ctx.fillText(`${from.icon} ${from.name}  →  ${to.icon} ${to.name}`, W / 2, y - 24);
    ctx.font = `bold ${Math.round(28 * Math.min(1.15, 0.8 + t * 2))}px system-ui, sans-serif`;
    ctx.fillText(`${to.icon} ${to.name}(으)로 교체!`.replace('(으)로', hasBatchim(to.name) ? '으로' : '로'), W / 2, y + 4);
    ctx.font = '14px system-ui, sans-serif';
    ctx.fillText(to.desc, W / 2, y + 30);
    ctx.globalAlpha = 1;
  }

  function draw() {
    ctx.save();
    if (shake > 0.3) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    ctx.fillStyle = COLORS.water;
    ctx.fillRect(-10, -10, W + 20, H + 20);
    ctx.fillStyle = COLORS.stone;
    ctx.fillRect(18, -10, W - 36, H + 20);
    // paving stripes scroll to show the enemy advancing
    ctx.fillStyle = COLORS.stoneDark;
    const offset = (state.time * 95) % 60;
    for (let y = -60 + offset; y < H; y += 60) ctx.fillRect(18, y, W - 36, 30);
    ctx.fillStyle = COLORS.rail;
    ctx.fillRect(14, -10, 8, H + 20);
    ctx.fillRect(W - 22, -10, 8, H + 20);
    ctx.fillStyle = 'rgba(120,104,80,0.45)';
    ctx.fillRect(139, 0, 4, LINE_Y);
    ctx.fillRect(262, 0, 4, LINE_Y);
    // pickup pads: the squad must stand on one to collect a side lane's gate or weapon
    for (const x of [LANES[0], LANES[2]]) {
      const on = inPickupReach(state.x, { x });
      ctx.fillStyle = on ? 'rgba(255,214,90,0.55)' : 'rgba(255,255,255,0.22)';
      roundRect(x - PICKUP_REACH, LINE_Y - 34, PICKUP_REACH * 2, 30, 6);
      ctx.fill();
    }

    for (const e of state.entities) drawEntity(e);
    // one count for the whole column, shown above its front
    const column = state.entities.filter((e) => e.type === 'enemy' && e.hp > 0);
    if (column.length) {
      const front = column.reduce((a, b) => (b.y > a.y ? b : a));
      const total = Math.ceil(column.reduce((sum, e) => sum + e.hp, 0));
      label(`${total}`, front.x + front.w / 2 + 22, front.y, COLORS.enemy, 18);
    }

    for (const a of state.arrows) drawArrow(a);

    // defence line
    ctx.fillStyle = '#d9c49b';
    ctx.fillRect(0, LINE_Y + 46, W, H - LINE_Y - 46);
    ctx.fillStyle = COLORS.wall;
    ctx.fillRect(0, LINE_Y + 34, W, 14);
    for (let x = 4; x < W; x += 22) ctx.fillRect(x, LINE_Y + 24, 12, 12);

    const n = Math.min(Math.floor(state.troops), 60);
    const perRow = Math.max(squadColumns(state.troops), Math.min(10, Math.ceil(Math.sqrt(n) * 1.4)));
    const rows = Math.ceil(n / perRow);
    // the squad grows upward from the wall
    formation(state.x, LINE_Y + 20 - ((rows - 1) * 9) / 2, n, COLORS.army, Math.max(squadWidth(state.troops), (Math.min(n, perRow) - 1) * 9), perRow);
    label(`${Math.floor(state.troops)}`, state.x, LINE_Y + 4 - rows * 9, COLORS.army, 24);
    // the squad carries a badge of its weapon, in that weapon's colour
    const badgeY = LINE_Y + 4 - rows * 9;
    const badgeX = state.x - 22 - String(Math.floor(state.troops)).length * 7;
    ctx.fillStyle = WEAPONS[state.weapon].color;
    ctx.beginPath();
    ctx.arc(badgeX, badgeY, 12, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.font = '14px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(WEAPONS[state.weapon].icon, badgeX, badgeY + 1);

    for (const f of floaters) {
      ctx.globalAlpha = Math.max(0, Math.min(1, f.life));
      label(f.text, f.x, f.y, f.color, 24);
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // HUD
    ctx.fillStyle = 'rgba(31,35,40,0.75)';
    ctx.fillRect(0, 0, W, 44);
    ctx.fillStyle = COLORS.text;
    ctx.font = 'bold 16px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${stage.id}. ${stage.name}`, 12, 22);
    ctx.textAlign = 'right';
    ctx.font = 'bold 18px ui-monospace, monospace';
    ctx.fillText(formatTime(clearTimeCs(state)), W - 52, 22);
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.fillRect(0, 44, W, 4);
    ctx.fillStyle = COLORS.weapon;
    ctx.fillRect(0, 44, W * Math.min(1, state.time / finalAt), 4);
    const w = WEAPONS[state.weapon];
    const pulse = swap && swap.life > 0 ? 1 + 0.12 * Math.abs(Math.sin(swap.life * 9)) : 1;
    ctx.save();
    ctx.translate(8 + 65, H - 25);
    ctx.scale(pulse, pulse);
    ctx.fillStyle = w.color;
    roundRect(-65, -15, 130, 30, 8);
    ctx.fill();
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = COLORS.text;
    ctx.font = 'bold 14px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${w.icon} ${w.name}`, 0, 1);
    ctx.restore();
    if (swap && swap.life > 0) drawSwap(swap);

    if (paused) overlay('', '');
    else if (countdown > 0) overlay(`${Math.ceil(countdown)}`, '가운데 적을 막으며, 양옆 보상을 챙기세요');
    else if (ended) overlay(state.phase === 'won' ? '승리!' : '패배', '');
  }

  function overlay(title: string, sub: string) {
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(0, 0, W, H);
    if (title) label(title, W / 2, H / 2 - 20, COLORS.ink, 56);
    if (sub) label(sub, W / 2, H / 2 + 30, COLORS.ink, 16);
  }

  function frame(now: number) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    update(dt);
    if (!destroyed) {
      draw();
      raf = requestAnimationFrame(frame);
    }
  }

  function cleanup() {
    destroyed = true;
    window.removeEventListener('keydown', keydown);
    window.removeEventListener('keyup', keyup);
    document.removeEventListener('visibilitychange', onVisibility);
  }

  raf = requestAnimationFrame(frame);
  return {
    destroy() {
      cancelAnimationFrame(raf);
      cleanup();
    },
  };
}
