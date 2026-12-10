import {
  STEP,
  TRACK_MID,
  TRACK_WIDTH,
  X_MAX,
  X_MIN,
  createBattle,
  formatTime,
  clearTimeCs,
  step,
  type BattleOptions,
  type BattleState,
} from '../game/battle';
import { gateLabel, isGoodGate } from '../game/gates';
import type { GateOp, Row, Stage } from '../game/types';

const W = TRACK_WIDTH;
const H = 720;
const ARMY_Y = 560;
const COUNTDOWN = 3;
const KEY_SPEED = 520;

const COLORS = {
  grass: '#86b96b',
  road: '#e3cf9c',
  roadEdge: '#b99c5f',
  good: '#2f6fe0',
  bad: '#d9443b',
  sprint: '#e8a317',
  army: '#2f6fe0',
  enemy: '#c2352c',
  wall: '#6b6f78',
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
): BattleView {
  const canvas = document.createElement('canvas');
  canvas.className = 'battle-canvas';
  host.appendChild(canvas);
  const pauseBtn = document.createElement('button');
  pauseBtn.className = 'pause-btn';
  pauseBtn.textContent = 'Ⅱ';
  pauseBtn.title = '일시정지 (Esc)';
  host.appendChild(pauseBtn);

  const ctx = canvas.getContext('2d')!;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = W * dpr;
  canvas.height = H * dpr;
  ctx.scale(dpr, dpr);

  const state = createBattle(stage, options);
  // handy for debugging and automated play-tests in the dev server only
  if (import.meta.env.DEV) (window as unknown as { __battle?: BattleState }).__battle = state;
  const floaters: Floater[] = [];
  const keys = { left: false, right: false };
  let seenEvents = 0;
  let countdown = COUNTDOWN;
  let paused = false;
  let ended = false;
  let endDelay = 1.2;
  let last = performance.now();
  let acc = 0;
  let shake = 0;
  let raf = 0;
  let destroyed = false;

  const toTrackX = (clientX: number) => {
    const rect = canvas.getBoundingClientRect();
    return ((clientX - rect.left) / rect.width) * W;
  };
  const onPointer = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' || e.buttons > 0) state.targetX = Math.min(X_MAX, Math.max(X_MIN, toTrackX(e.clientX)));
  };
  const setPaused = (p: boolean) => {
    if (ended) return;
    paused = p;
    last = performance.now();
    acc = 0;
  };
  const onKey = (e: KeyboardEvent, down: boolean) => {
    const k = e.key.toLowerCase();
    if (k === 'arrowleft' || k === 'a') keys.left = down;
    else if (k === 'arrowright' || k === 'd') keys.right = down;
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

  function addFloater(text: string, x: number, color: string) {
    floaters.push({ text, x, y: ARMY_Y - 60, life: 1, color });
  }

  function consumeEvents() {
    for (; seenEvents < state.events.length; seenEvents++) {
      const ev = state.events[seenEvents];
      if (ev.kind === 'gate') {
        const diff = ev.after - ev.before;
        addFloater(diff >= 0 ? `+${diff}` : `${diff}`, state.x, diff >= 0 ? COLORS.good : COLORS.bad);
      } else if (ev.kind === 'enemy') addFloater(`-${ev.lost}`, state.x, COLORS.bad);
      else if (ev.kind === 'sprint') addFloater('⚡ 질주!', state.x, COLORS.sprint);
      else if (ev.kind === 'wall') addFloater('공성!', TRACK_MID, COLORS.ink);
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
    if (keys.left !== keys.right) {
      const dir = keys.left ? -1 : 1;
      state.targetX = Math.min(X_MAX, Math.max(X_MIN, state.x + dir * KEY_SPEED * 0.15));
    }
    acc += dt;
    while (acc >= STEP && !ended) {
      step(state);
      acc -= STEP;
      if (state.phase === 'won' || state.phase === 'lost') ended = true;
    }
    consumeEvents();
    if (state.phase === 'siege') shake = 4;
    shake *= 0.9;
    for (const f of floaters) {
      f.y -= 60 * dt;
      f.life -= dt;
    }
    while (floaters.length && floaters[0].life <= 0) floaters.shift();
  }

  const worldY = (y: number) => ARMY_Y - (y - state.distance);

  function drawGate(x0: number, x1: number, y: number, op: GateOp | 'sprint', faded: boolean) {
    const color = op === 'sprint' ? COLORS.sprint : isGoodGate(op) ? COLORS.good : COLORS.bad;
    ctx.globalAlpha = faded ? 0.25 : 0.85;
    ctx.fillStyle = color;
    roundRect(x0, y - 22, x1 - x0, 44, 8);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.fillStyle = COLORS.text;
    ctx.font = 'bold 22px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(op === 'sprint' ? '⚡ 질주' : gateLabel(op), (x0 + x1) / 2, y + 1);
  }

  function halfRange(side: 'left' | 'right'): [number, number] {
    return side === 'left' ? [40, TRACK_MID - 6] : [TRACK_MID + 6, W - 40];
  }

  function drawRow(row: Row, index: number) {
    const y = worldY(row.y);
    const passed = index < state.nextRow;
    if (row.type === 'tower') {
      const top = worldY(row.y + row.range);
      const bottom = worldY(row.y - row.range);
      if (bottom < -20 || top > H + 20) return;
      const [x0, x1] = halfRange(row.side);
      ctx.fillStyle = 'rgba(217, 68, 59, 0.16)';
      ctx.fillRect(x0, top, x1 - x0, bottom - top);
      const tx = row.side === 'left' ? 16 : W - 16;
      ctx.fillStyle = '#3d3f45';
      ctx.fillRect(tx - 14, y - 22, 28, 44);
      ctx.font = '20px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('🏹', tx, y);
      return;
    }
    if (y < -40 || y > H + 40) return;
    if (row.type === 'gates') {
      drawGate(...halfRange('left'), y, row.left, passed);
      drawGate(...halfRange('right'), y, row.right, passed);
    } else if (row.type === 'sprint') {
      const otherSide = row.sprintSide === 'left' ? 'right' : 'left';
      drawGate(...halfRange(row.sprintSide), y, 'sprint', passed);
      drawGate(...halfRange(otherSide), y, row.other, passed);
    } else if (row.type === 'enemy' && !passed) {
      const [x0, x1] = halfRange(row.side);
      const cx = (x0 + x1) / 2;
      const n = Math.min(row.count, 40);
      ctx.fillStyle = COLORS.enemy;
      for (let i = 0; i < n; i++) {
        const a = i * 2.4;
        const r = Math.sqrt(i) * 7;
        ctx.beginPath();
        ctx.arc(cx + Math.cos(a) * r, y + Math.sin(a) * r * 0.6, 5, 0, Math.PI * 2);
        ctx.fill();
      }
      label(`적 ${row.count}`, cx, y - 34, COLORS.enemy);
    }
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

  function roundRect(x: number, y: number, w: number, h: number, r: number) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function draw() {
    ctx.save();
    if (shake > 0.3) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    ctx.fillStyle = COLORS.grass;
    ctx.fillRect(-10, -10, W + 20, H + 20);
    ctx.fillStyle = COLORS.road;
    ctx.fillRect(30, -10, W - 60, H + 20);
    ctx.fillStyle = COLORS.roadEdge;
    ctx.fillRect(28, -10, 3, H + 20);
    ctx.fillRect(W - 31, -10, 3, H + 20);
    // moving centre dashes show speed
    ctx.fillStyle = 'rgba(255,255,255,0.6)';
    const offset = state.distance % 60;
    for (let y = -60 + offset; y < H; y += 60) ctx.fillRect(TRACK_MID - 2, y, 4, 30);

    state.stage.rows.forEach((row, i) => drawRow(row, i));

    // wall
    const wallY = worldY(state.stage.length) - 40;
    if (wallY > -80) {
      ctx.fillStyle = COLORS.wall;
      ctx.fillRect(0, wallY - 40, W, 50);
      ctx.fillStyle = '#585c64';
      for (let x = 0; x < W; x += 30) ctx.fillRect(x, wallY - 56, 18, 18);
      label(`🏰 수비군 ${Math.ceil(state.defenders)}`, TRACK_MID, wallY - 15, COLORS.text, 20);
      ctx.fillStyle = COLORS.text;
    }

    // army
    const n = Math.min(Math.floor(state.troops), 150);
    ctx.fillStyle = COLORS.army;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    for (let i = 0; i < n; i++) {
      const a = i * 2.4;
      const r = Math.sqrt(i) * 6.5;
      ctx.beginPath();
      ctx.arc(state.x + Math.cos(a) * r, ARMY_Y + Math.sin(a) * r * 0.7, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    label(`${Math.floor(state.troops)}`, state.x, ARMY_Y - Math.sqrt(n) * 4.6 - 22, COLORS.army, 24);

    for (const f of floaters) {
      ctx.globalAlpha = Math.max(0, f.life);
      label(f.text, f.x, f.y, f.color, 26);
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // HUD
    ctx.fillStyle = 'rgba(31,35,40,0.72)';
    ctx.fillRect(0, 0, W, 44);
    ctx.fillStyle = COLORS.text;
    ctx.font = 'bold 16px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${stage.id}. ${stage.name}`, 12, 22);
    ctx.textAlign = 'right';
    ctx.font = 'bold 18px ui-monospace, monospace';
    ctx.fillText(formatTime(clearTimeCs(state)), W - 52, 22);
    const progress = Math.min(1, state.distance / state.stage.length);
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.fillRect(0, 44, W, 4);
    ctx.fillStyle = COLORS.sprint;
    ctx.fillRect(0, 44, W * progress, 4);
    if (state.sprintLeft > 0) label(`⚡ ${state.sprintLeft.toFixed(1)}`, 50, 68, COLORS.sprint, 16);

    if (paused) overlay('일시정지', '클릭하거나 Esc를 누르면 계속해요');
    else if (countdown > 0) overlay(`${Math.ceil(countdown)}`, '좌우로 움직여 관문을 고르세요');
    else if (ended) overlay(state.phase === 'won' ? '함락!' : '패배', '');
  }

  function overlay(title: string, sub: string) {
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(0, 0, W, H);
    label(title, W / 2, H / 2 - 20, COLORS.ink, 56);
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
