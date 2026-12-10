import {
  FIELD_MID,
  FIELD_WIDTH,
  GATE_FIRE_SECONDS,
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
  type Entity,
} from '../game/battle';
import { WEAPONS, gateLabel, isGoodGate } from '../game/gates';
import type { Stage } from '../game/types';

const W = FIELD_WIDTH;
const H = 720;
const COUNTDOWN = 3;
const KEY_STEP = 80;

const COLORS = {
  grass: '#8fbf6f',
  grassDark: '#86b566',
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

  const finalAt = stage.spawns[stage.spawns.length - 1].at;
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

  const addFloater = (text: string, x: number, y: number, color: string) => floaters.push({ text, x, y, life: 1.1, color });

  function consumeEvents() {
    for (; seenEvents < state.events.length; seenEvents++) {
      const ev = state.events[seenEvents];
      if (ev.kind === 'gate') {
        const diff = ev.after - ev.before;
        addFloater(diff >= 0 ? `+${diff}` : `${diff}`, state.x, LINE_Y - 70, diff >= 0 ? COLORS.good : COLORS.bad);
      } else if (ev.kind === 'weapon') {
        addFloater(`${WEAPONS[ev.weapon].icon} ${WEAPONS[ev.weapon].name}!`, state.x, LINE_Y - 70, COLORS.weapon);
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
    if (keys.left !== keys.right) state.targetX = Math.min(X_MAX, Math.max(X_MIN, state.x + (keys.left ? -KEY_STEP : KEY_STEP)));
    acc += dt;
    while (acc >= STEP && !ended) {
      step(state);
      acc -= STEP;
      if (state.phase !== 'run') ended = true;
    }
    consumeEvents();
    shake *= 0.88;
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

  function blob(cx: number, cy: number, n: number, color: string, radius: number, spread: number) {
    ctx.fillStyle = color;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.2;
    for (let i = 0; i < n; i++) {
      const a = i * 2.4;
      const r = Math.sqrt(i / Math.max(1, n)) * spread;
      ctx.beginPath();
      ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.55, radius, 0, Math.PI * 2);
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
      ctx.globalAlpha = 0.88;
      ctx.fillStyle = isGoodGate(op) ? COLORS.good : COLORS.bad;
      roundRect(x0, y0, e.w, e.h, 8);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = COLORS.text;
      ctx.font = 'bold 22px system-ui, sans-serif';
      ctx.fillText(gateLabel(op), e.x, e.y + 1);
      if (op.kind !== 'mul' && e.progress > 0) {
        ctx.fillStyle = 'rgba(255,255,255,0.8)';
        ctx.fillRect(x0 + 8, y0 + e.h - 6, (e.w - 16) * Math.min(1, e.progress / GATE_FIRE_SECONDS), 3);
      }
    } else if (e.type === 'weapon') {
      const w = WEAPONS[e.weapon!];
      ctx.fillStyle = COLORS.weapon;
      roundRect(x0, y0, e.w, e.h, 8);
      ctx.fill();
      ctx.font = '24px system-ui, sans-serif';
      ctx.fillText(w.icon, e.x, e.y + 1);
      label(w.name, e.x, y0 - 12, COLORS.weapon, 14);
    } else if (e.type === 'enemy') {
      const n = Math.max(1, Math.min(30, Math.ceil((30 * e.hp) / e.maxHp)));
      blob(e.x, e.y, n, COLORS.enemy, 5, e.w / 2 - 6);
      label(`${Math.ceil(e.hp)}`, e.x, y0 - 10, COLORS.enemy, 18);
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

  function draw() {
    ctx.save();
    if (shake > 0.3) ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    ctx.fillStyle = COLORS.grass;
    ctx.fillRect(-10, -10, W + 20, H + 20);
    // scrolling stripes show the enemy advancing
    ctx.fillStyle = COLORS.grassDark;
    const offset = (state.time * 95) % 80;
    for (let y = -80 + offset; y < H; y += 80) ctx.fillRect(-10, y, W + 20, 40);
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(FIELD_MID - 1, 0, 2, LINE_Y);

    for (const e of state.entities) drawEntity(e);

    ctx.strokeStyle = 'rgba(31,35,40,0.85)';
    for (const a of state.arrows) {
      ctx.lineWidth = a.w > 20 ? 6 : 2.5;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(a.x, a.y + 14);
      ctx.stroke();
    }

    // defence line
    ctx.fillStyle = '#d9c49b';
    ctx.fillRect(0, LINE_Y + 46, W, H - LINE_Y - 46);
    ctx.fillStyle = COLORS.wall;
    ctx.fillRect(0, LINE_Y + 34, W, 14);
    for (let x = 4; x < W; x += 22) ctx.fillRect(x, LINE_Y + 24, 12, 12);

    const n = Math.min(Math.floor(state.troops), 120);
    blob(state.x, LINE_Y + 6, n, COLORS.army, 5, Math.min(60, 8 + Math.sqrt(n) * 5));
    label(`${Math.floor(state.troops)}`, state.x, LINE_Y - 30, COLORS.army, 24);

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
    ctx.fillStyle = 'rgba(31,35,40,0.75)';
    roundRect(8, H - 40, 130, 30, 8);
    ctx.fill();
    ctx.fillStyle = COLORS.text;
    ctx.font = 'bold 14px system-ui, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(`${w.icon} ${w.name}`, 18, H - 25);

    if (paused) overlay('일시정지', '클릭하거나 Esc를 누르면 계속해요');
    else if (countdown > 0) overlay(`${Math.ceil(countdown)}`, '좌우로 움직여 쏘고, 관문을 받으세요');
    else if (ended) overlay(state.phase === 'won' ? '승리!' : '패배', '');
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
