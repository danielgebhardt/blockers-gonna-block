/**
 * The play field: lawn, plate, trail and the anthill below ground. Owns a
 * Game, steps it on a fixed clock and animates everything in between.
 */
import { EMPTY, type Geometry, firstVisible } from '../core/board';
import { Game, type GameEvent, type Runner } from '../core/game';
import type { LevelDef } from '../core/types';
import { sfx as SFX } from './audio';
import { type Ctx, INK, crumb, daisy, drawAnt, drawCrumb, rrect, seeded } from './draw';
import { haptic as HAPTIC, readInsets } from './platform';

const STEP = 0.085; // seconds per station
const WALK_STEPS = 4; // steps from tunnel or chamber to the door

interface Pt {
  x: number;
  y: number;
}

interface Tween {
  pts: Pt[];
  t0: number;
  dur: number;
  kind: 'rest' | 'home';
}

interface Vis {
  x: number;
  y: number;
  angle: number;
  phase: number;
  tween?: Tween;
  /** Where it set off from when tapped, and when. */
  from?: Pt;
  sent?: number;
  /** Crumbs carried this trip: each one rides on a little follower ant. */
  carried?: number;
}

const MAX_FOLLOWERS = 3;

interface Flight {
  c: number;
  from: Pt;
  to: number; // runner id
  last: Pt;
  t0: number;
  dur: number;
}

interface Spark {
  x: number;
  y: number;
  vx: number;
  vy: number;
  t0: number;
  life: number;
  color: string;
  r: number;
}

export interface Layout {
  W: number;
  H: number;
  cs: number;
  ox: number;
  oy: number;
  groundY: number;
  antLen: number;
  slots: Pt[];
  slotR: number;
  tunnels: { x: number; top: number; w: number; rowH: number; rows: number }[];
  nestAnt: number;
  door: Pt;
}

export interface PlayHooks {
  onTap?: () => void;
  onWin?: () => void;
  onJam?: () => void;
  onStuck?: () => void;
}

const quiet = <T extends object>(o: T, on: () => boolean): T =>
  new Proxy(o, { get: (t, k) => (on() ? () => {} : (t as Record<string | symbol, unknown>)[k]) }) as T;

export class PlayView {
  private sfx = quiet(SFX, () => this.demo);
  private haptic = quiet(HAPTIC, () => this.demo);
  game: Game;
  L!: Layout;
  private ctx: Ctx;
  private dpr = 1;
  private bg: HTMLCanvasElement | null = null;
  private bgKey = '';
  private vis = new Map<number, Vis>();
  private leaving: { r: Runner; v: Vis }[] = [];
  private flights: Flight[] = [];
  private sparks: Spark[] = [];
  private shift: number[];
  private acc = 0;
  private now = 0;
  private shake = 0;
  private ended = false;
  private alive = true;
  hint: { kind: 't' | 'r'; i: number } | null = null;
  speed = 1;
  /** Title-screen mode: plays its own solution, takes no input. */
  demo = false;
  private demoMove = 0;
  private demoWait = 1.2;

  constructor(
    readonly canvas: HTMLCanvasElement,
    readonly level: LevelDef,
    readonly hooks: PlayHooks = {},
  ) {
    this.ctx = canvas.getContext('2d')!;
    this.game = new Game(level, WALK_STEPS);
    this.shift = level.columns.map(() => 0);
    this.resize();
  }

  /** Stop pending callbacks once this view is replaced. */
  dispose() {
    this.alive = false;
  }

  private later(ms: number, fn: () => void) {
    setTimeout(() => this.alive && fn(), ms);
  }

  get geo(): Geometry {
    return this.game.g;
  }

  resize() {
    this.dpr = Math.min(Math.max(window.devicePixelRatio || 1, 1), 3);
    const W = window.innerWidth;
    const H = window.innerHeight;
    this.canvas.width = Math.round(W * this.dpr);
    this.canvas.height = Math.round(H * this.dpr);
    this.L = this.computeLayout(W, H);
    this.bgKey = '';
  }

  private computeLayout(W: number, H: number): Layout {
    const ins = readInsets();
    const { w, h } = this.geo;
    const nT = this.level.columns.length;
    const rows = 3;
    const rowH = Math.round(Math.min(58, Math.max(44, H * 0.064)));
    const nestH = rows * rowH + 14;
    const slotsH = rowH + 22;
    const bottom = H - ins.bottom - 8;
    const groundY = bottom - nestH - slotsH;
    const top = ins.top + (this.demo ? Math.min(230, H * 0.27) : 64 + (this.level.tip ? 66 : 0));
    const cs = Math.min((W - 14) / (w + 2.3), (groundY - top) / (h + 3.0), 46);
    const ox = W / 2 - (w / 2) * cs;
    const oy = groundY - (h + 2.0) * cs;
    const antLen = Math.max(26, Math.min(50, cs * 1.55));
    const tw = Math.min(74, (W - 20) / nT - 12);
    const tunnels = Array.from({ length: nT }, (_, i) => ({
      x: W / 2 + (i - (nT - 1) / 2) * (tw + 14),
      top: groundY + slotsH,
      w: tw,
      rowH,
      rows,
    }));
    const k = this.game.slots.length;
    const sp = Math.min(74, (W - 24) / k);
    const slotY = groundY + slotsH / 2 + 6;
    const slots = Array.from({ length: k }, (_, i) => ({ x: W / 2 + (i - (k - 1) / 2) * sp, y: slotY }));
    return {
      W,
      H,
      cs,
      ox,
      oy,
      groundY,
      antLen,
      slots,
      slotR: Math.min(sp * 0.42, rowH * 0.55),
      tunnels,
      nestAnt: Math.min(rowH * 1.02, tw * 0.8, 54),
      door: { x: ox + this.geo.door.x * cs, y: oy + this.geo.door.y * cs },
    };
  }

  // ---- geometry helpers (pixels)

  px(u: Pt): Pt {
    return { x: this.L.ox + u.x * this.L.cs, y: this.L.oy + u.y * this.L.cs };
  }

  cellPt(i: number): Pt {
    const { w } = this.geo;
    return this.px({ x: (i % w) + 0.5, y: Math.floor(i / w) + 0.5 });
  }

  /** A point on the trail for a fractional station index in [-1, L-1]. */
  trailPt(p: number): Pt {
    const st = this.geo.stations;
    if (p < 0) {
      const a = this.L.door;
      const b = this.px(st[0]);
      const t = p + 1;
      return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    }
    const k = Math.min(Math.floor(p), st.length - 1);
    const t = p - k;
    const a = st[k];
    const b = st[k + 1] ?? { x: this.geo.door.x, y: this.geo.door.y, side: 'bottom' };
    if (b.side !== a.side && t > 0) {
      // round the corner: go to the corner point first
      const c = { x: a.side === 'top' || a.side === 'bottom' ? b.x : a.x, y: a.side === 'top' || a.side === 'bottom' ? a.y : b.y };
      const d1 = Math.hypot(c.x - a.x, c.y - a.y);
      const d2 = Math.hypot(b.x - c.x, b.y - c.y);
      const d = t * (d1 + d2);
      const u = d <= d1 ? { x: a.x + ((c.x - a.x) * d) / d1, y: a.y + ((c.y - a.y) * d) / d1 } : { x: c.x + ((b.x - c.x) * (d - d1)) / d2, y: c.y + ((b.y - c.y) * (d - d1)) / d2 };
      return this.px(u);
    }
    if (k === st.length - 1) {
      const pa = this.px(a);
      const pb = this.L.door;
      return { x: pa.x + (pb.x - pa.x) * t, y: pa.y + (pb.y - pa.y) * t };
    }
    return this.px({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }

  tunnelSlotPt(i: number, j: number): Pt {
    const t = this.L.tunnels[i];
    return { x: t.x, y: t.top + (j + 0.5 + this.shift[i]) * t.rowH };
  }

  // ---- input

  /** Tap at CSS pixel (x, y). Returns true if something was sent. */
  tap(x: number, y: number): boolean {
    if (this.demo || this.game.status !== 'play') return false;
    const L = this.L;
    for (let i = 0; i < L.slots.length; i++) {
      const s = L.slots[i];
      if (Math.hypot(x - s.x, y - s.y) <= Math.max(L.slotR, 24) + 4) {
        if (this.game.slots[i]) return this.sendRest(i);
        return false;
      }
    }
    for (let i = 0; i < L.tunnels.length; i++) {
      const t = L.tunnels[i];
      if (Math.abs(x - t.x) <= t.w / 2 + 5 && y >= t.top - 6 && y <= t.top + t.rows * t.rowH + 10) return this.sendTunnel(i);
    }
    return false;
  }

  sendTunnel(i: number): boolean {
    const from = this.tunnelSlotPt(i, 0);
    const r = this.game.sendTunnel(i);
    if (!r) {
      this.sfx.nope();
      return false;
    }
    this.shift[i] = 1;
    this.vis.set(r.id, { ...from, angle: -Math.PI / 2, phase: 0, from, sent: this.now });
    this.afterSend();
    return true;
  }

  sendRest(i: number): boolean {
    const from = { ...this.L.slots[i] };
    const r = this.game.sendRest(i);
    if (!r) return false;
    const v = this.vis.get(r.id) ?? { ...from, angle: -Math.PI / 2, phase: 0 };
    v.from = from;
    v.sent = this.now;
    v.tween = undefined;
    this.vis.set(r.id, v);
    this.afterSend();
    return true;
  }

  private afterSend() {
    this.sfx.send();
    this.haptic.tap();
    this.hint = null;
    this.hooks.onTap?.();
  }

  // ---- clock

  update(dt: number) {
    dt = Math.min(dt, 0.1) * this.speed;
    this.now += dt;
    for (let i = 0; i < this.shift.length; i++) this.shift[i] = Math.max(0, this.shift[i] - dt / 0.22);
    this.shake = Math.max(0, this.shake - dt * 2.5);
    if (this.demo) this.demoTick(dt);
    if (this.game.status === 'play') {
      this.acc += dt;
      while (this.acc >= STEP && this.game.status === 'play') {
        this.acc -= STEP;
        if (this.game.busy) this.handle(this.game.step());
        else this.acc = 0;
      }
      if (this.game.trail.length) this.sfx.patter();
    }
  }

  private demoTick(dt: number) {
    if (this.game.status === 'won') {
      this.demoWait -= dt;
      if (this.demoWait <= 0) this.restart();
      return;
    }
    if (this.game.busy) return;
    this.demoWait -= dt;
    if (this.demoWait > 0) return;
    this.demoWait = 0.5;
    const mv = this.level.solution[this.demoMove++];
    if (!mv) return;
    if (mv[0] === 't') this.sendTunnel(Number(mv.slice(1)));
    else {
      const [c, n] = mv.slice(1).split(':').map(Number);
      const i = this.game.slots.findIndex((r) => r && r.c === c && r.n === n);
      if (i >= 0) this.sendRest(i);
    }
  }

  restart() {
    this.game = new Game(this.level, WALK_STEPS);
    this.shift = this.level.columns.map(() => 0);
    this.vis.clear();
    this.leaving = [];
    this.flights = [];
    this.sparks = [];
    this.hint = null;
    this.ended = false;
    this.acc = 0;
    this.demoMove = 0;
    this.demoWait = 1.2;
    this.L = this.computeLayout(this.L.W, this.L.H);
    this.bgKey = '';
  }

  /** Dig an extra chamber (after a jam or at a dead end). */
  rescue() {
    this.game.rescue();
    this.L = this.computeLayout(this.L.W, this.L.H);
    this.bgKey = '';
    this.sfx.dig();
    this.haptic.thud();
    const k = this.game.slots.length - 1;
    const r = this.game.slots[k];
    if (r) {
      const v = this.vis.get(r.id);
      if (v) v.tween = { pts: [{ x: v.x, y: v.y }, this.L.slots[k]], t0: this.now, dur: 0.35, kind: 'rest' };
    }
  }

  private handle(events: GameEvent[]) {
    for (const e of events) {
      switch (e.t) {
        case 'take': {
          const from = this.cellPt(e.cell);
          this.flights.push({ c: e.c, from, to: e.id, last: from, t0: this.now, dur: 0.22 });
          this.sfx.take(e.k);
          this.haptic.take();
          break;
        }
        case 'home': {
          const v = this.vis.get(e.id);
          const st = this.geo.stations[e.station];
          if (v) {
            const out = this.outward(st.side);
            const d = this.L.cs * 0.9;
            v.tween = { pts: [{ x: v.x, y: v.y }, { x: v.x + out.x * d, y: v.y + out.y * d }], t0: this.now + 0.12, dur: 0.45, kind: 'home' };
            this.leaving.push({ r: { id: e.id, c: this.findColour(e.id), n: 0 } as Runner, v });
            this.vis.delete(e.id);
          }
          this.sfx.home();
          break;
        }
        case 'rest': {
          const v = this.vis.get(e.id);
          if (v) {
            v.carried = 0; // unloads at home before resting
            const p = this.L.slots[e.slot];
            v.tween = { pts: [{ x: v.x, y: v.y }, this.L.door, { x: p.x, y: p.y }], t0: this.now, dur: 0.45, kind: 'rest' };
          }
          this.sfx.rest();
          this.haptic.thud();
          break;
        }
        case 'jam': {
          this.shake = 1;
          this.sfx.jam();
          this.haptic.warn();
          const v = this.vis.get(e.id);
          if (v) v.tween = { pts: [{ x: v.x, y: v.y }, this.L.door], t0: this.now, dur: 0.2, kind: 'rest' };
          this.later(700, () => this.hooks.onJam?.());
          break;
        }
        case 'stuck':
          this.later(500, () => this.hooks.onStuck?.());
          break;
        case 'won':
          if (!this.ended) {
            this.ended = true;
            this.later(350, () => this.celebrate());
            if (!this.demo) this.later(1300, () => this.hooks.onWin?.());
            else this.demoWait = 2.5;
          }
          break;
      }
    }
  }

  private colours = new Map<number, number>();
  private findColour(id: number) {
    return this.colours.get(id) ?? 0;
  }

  private outward(side: string): Pt {
    return side === 'bottom' ? { x: 0, y: 1 } : side === 'top' ? { x: 0, y: -1 } : side === 'left' ? { x: -1, y: 0 } : { x: 1, y: 0 };
  }

  private celebrate() {
    const { w, h } = this.geo;
    const c = this.px({ x: w / 2, y: h / 2 });
    const r = seeded(Math.floor(this.now * 1000));
    const cols = ['#E5383B', '#FFD23F', '#4CBF56', '#3A86FF', '#FF8FC7', '#F7882F', '#9B5DE5'];
    for (let i = 0; i < 70; i++) {
      const a = r() * Math.PI * 2;
      const sp = 120 + r() * 320;
      this.sparks.push({ x: c.x, y: c.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 160, t0: this.now, life: 1 + r() * 0.8, color: cols[i % cols.length], r: 3 + r() * 4 });
    }
    this.sfx.win();
    this.haptic.win();
  }

  private burst(p: Pt, color: string, n = 10) {
    const r = seeded(Math.floor(this.now * 997) + n);
    for (let i = 0; i < n; i++) {
      const a = r() * Math.PI * 2;
      const sp = 40 + r() * 90;
      this.sparks.push({ x: p.x, y: p.y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 40, t0: this.now, life: 0.5 + r() * 0.3, color, r: 2 + r() * 2.5 });
    }
  }

  // ---- drawing

  render() {
    const { ctx, L } = this;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const key = `${L.W}x${L.H}:${this.game.slots.length}:${this.dpr}`;
    if (key !== this.bgKey) {
      this.bg = this.paintBackground();
      this.bgKey = key;
    }
    ctx.save();
    if (this.shake > 0) ctx.translate(Math.sin(this.now * 60) * 6 * this.shake, 0);
    ctx.drawImage(this.bg!, 0, 0, L.W, L.H);
    this.drawSight();
    this.drawCrumbs();
    this.drawNest();
    this.drawSlots();
    this.drawRunners();
    this.drawFlights();
    this.drawSparks();
    this.drawHint();
    ctx.restore();
  }

  private paintBackground(): HTMLCanvasElement {
    const L = this.L;
    const c = document.createElement('canvas');
    c.width = Math.round(L.W * this.dpr);
    c.height = Math.round(L.H * this.dpr);
    const ctx = c.getContext('2d')!;
    ctx.scale(this.dpr, this.dpr);
    const rnd = seeded(42);
    // lawn
    ctx.fillStyle = '#5E9F45';
    ctx.fillRect(0, 0, L.W, L.groundY);
    ctx.fillStyle = '#66A94C';
    for (let y = 0; y < L.groundY; y += 56) ctx.fillRect(0, y, L.W, 28);
    for (let i = 0; i < 26; i++) {
      const x = rnd() * L.W;
      const y = rnd() * (L.groundY - 20);
      ctx.strokeStyle = 'rgba(40,90,30,0.5)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - 3, y - 8);
      ctx.moveTo(x + 3, y);
      ctx.lineTo(x + 5, y - 7);
      ctx.stroke();
    }
    for (let i = 0; i < 9; i++) daisy(ctx, rnd() * L.W, 20 + rnd() * (L.groundY - 40), 3 + rnd() * 2);

    // soil
    const gy = L.groundY;
    ctx.fillStyle = '#7A5235';
    ctx.fillRect(0, gy, L.W, L.H - gy);
    ctx.fillStyle = '#6B4529';
    for (let i = 0; i < 90; i++) {
      ctx.beginPath();
      ctx.ellipse(rnd() * L.W, gy + 8 + rnd() * (L.H - gy), 2 + rnd() * 5, 1.5 + rnd() * 3, rnd() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#8C6343';
    for (let i = 0; i < 40; i++) {
      ctx.beginPath();
      ctx.arc(rnd() * L.W, gy + 10 + rnd() * (L.H - gy), 1 + rnd() * 2, 0, Math.PI * 2);
      ctx.fill();
    }
    // grass fringe over the soil
    ctx.fillStyle = '#5E9F45';
    ctx.beginPath();
    ctx.moveTo(0, gy - 2);
    for (let x = 0; x <= L.W + 12; x += 12) ctx.quadraticCurveTo(x + 6, gy + 9 + rnd() * 4, x + 12, gy - 2);
    ctx.lineTo(L.W, 0);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fill();

    // tunnels
    for (const t of L.tunnels) {
      const y0 = t.top - 4;
      const y1 = L.H + 20;
      ctx.fillStyle = '#4A2F1D';
      rrect(ctx, t.x - t.w / 2, y0, t.w, y1 - y0, t.w / 2);
      ctx.fill();
      // the lit spot where the next squad waits
      ctx.fillStyle = 'rgba(255,225,170,0.10)';
      ctx.beginPath();
      ctx.arc(t.x, t.top + t.rowH / 2, t.w / 2 - 3, 0, Math.PI * 2);
      ctx.fill();
    }
    // chambers
    for (const s of L.slots) {
      ctx.fillStyle = '#4A2F1D';
      ctx.beginPath();
      ctx.ellipse(s.x, s.y, L.slotR, L.slotR * 0.82, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(0,0,0,0.2)';
      ctx.beginPath();
      ctx.ellipse(s.x, s.y - L.slotR * 0.25, L.slotR * 0.9, L.slotR * 0.5, 0, Math.PI, 0);
      ctx.fill();
    }
    // a little passage from the door down into the chambers
    ctx.strokeStyle = '#4A2F1D';
    ctx.lineWidth = Math.max(8, L.cs * 0.45);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(L.door.x, gy - 2);
    ctx.lineTo(L.door.x, L.slots[0].y - L.slotR * 0.6);
    ctx.stroke();

    this.paintPlate(ctx);
    return c;
  }

  private paintPlate(ctx: Ctx) {
    const { cs } = this.L;
    const { w, h } = this.geo;
    const tl = this.px({ x: -1, y: -1 });
    const br = this.px({ x: w + 1, y: h + 1 });
    // trail ring
    ctx.fillStyle = 'rgba(40,60,20,0.25)';
    rrect(ctx, tl.x - 2, tl.y + 3, br.x - tl.x + 4, br.y - tl.y + 2, cs * 0.9);
    ctx.fill();
    ctx.fillStyle = '#D9B47C';
    rrect(ctx, tl.x, tl.y, br.x - tl.x, br.y - tl.y, cs * 0.9);
    ctx.fill();
    ctx.strokeStyle = '#C29A62';
    ctx.lineWidth = 2;
    ctx.stroke();
    const rnd = seeded(7);
    ctx.fillStyle = 'rgba(150,110,60,0.35)';
    const per = 2 * (w + h + 4);
    for (let i = 0; i < per * 2; i++) {
      const t = rnd() * per;
      let x: number;
      let y: number;
      if (t < w + 2) [x, y] = [t - 1, -1 + rnd() * 0.9];
      else if (t < 2 * (w + 2)) [x, y] = [t - (w + 2) - 1, h + 0.1 + rnd() * 0.9];
      else if (t < 2 * (w + 2) + h + 2) [x, y] = [-1 + rnd() * 0.9, t - 2 * (w + 2) - 1];
      else [x, y] = [w + 0.1 + rnd() * 0.9, t - 2 * (w + 2) - (h + 2) - 1];
      const p = this.px({ x, y });
      ctx.beginPath();
      ctx.arc(p.x, p.y, 0.6 + rnd() * 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
    // the plate: a gingham picnic cloth
    const p0 = this.px({ x: -0.08, y: -0.08 });
    const p1 = this.px({ x: w + 0.08, y: h + 0.08 });
    ctx.fillStyle = 'rgba(80,50,20,0.25)';
    rrect(ctx, p0.x, p0.y + 3, p1.x - p0.x, p1.y - p0.y, cs * 0.3);
    ctx.fill();
    ctx.fillStyle = '#F4F8FC';
    rrect(ctx, p0.x, p0.y, p1.x - p0.x, p1.y - p0.y, cs * 0.3);
    ctx.fill();
    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(58,134,255,0.13)';
    for (let x = 0; x < w; x += 2) {
      const a = this.px({ x, y: 0 });
      ctx.fillRect(a.x, p0.y, cs, p1.y - p0.y);
    }
    for (let y = 0; y < h; y += 2) {
      const a = this.px({ x: 0, y });
      ctx.fillRect(p0.x, a.y, p1.x - p0.x, cs);
    }
    ctx.restore();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 3;
    rrect(ctx, p0.x, p0.y, p1.x - p0.x, p1.y - p0.y, cs * 0.3);
    ctx.stroke();
    // anthill mound at the door
    const d = this.L.door;
    const mw = Math.max(cs * 1.5, 30);
    ctx.fillStyle = '#C99A63';
    ctx.beginPath();
    ctx.ellipse(d.x, d.y + mw * 0.12, mw * 0.8, mw * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#B5874F';
    ctx.beginPath();
    ctx.ellipse(d.x, d.y + mw * 0.2, mw * 0.62, mw * 0.25, 0, 0, Math.PI);
    ctx.fill();
    ctx.fillStyle = '#3A2414';
    ctx.beginPath();
    ctx.ellipse(d.x, d.y + mw * 0.05, mw * 0.3, mw * 0.17, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  /** Each marching squad's line of sight, from the trail to the first crumb. */
  private drawSight() {
    const { ctx } = this;
    const { cs } = this.L;
    const frac = Math.min(1, this.acc / STEP);
    const st = this.geo.stations;
    for (const r of this.game.trail) {
      const k = Math.round(r.pos - 1 + frac);
      if (k < 0 || k >= st.length) continue;
      const s = st[k];
      const i = firstVisible(this.game.cells, s);
      const far = i >= 0 ? this.cellPt(i) : this.cellPt(s.line[s.line.length - 1]);
      const near = this.cellPt(s.line[0]);
      const col = crumb(r.c);
      const x0 = Math.min(near.x, far.x) - cs * 0.42;
      const y0 = Math.min(near.y, far.y) - cs * 0.42;
      const x1 = Math.max(near.x, far.x) + cs * 0.42;
      const y1 = Math.max(near.y, far.y) + cs * 0.42;
      ctx.globalAlpha = 0.22;
      ctx.fillStyle = col.base;
      rrect(ctx, x0, y0, x1 - x0, y1 - y0, cs * 0.3);
      ctx.fill();
      ctx.globalAlpha = 1;
      if (i >= 0 && this.game.cells[i] === r.c) {
        ctx.strokeStyle = col.light;
        ctx.lineWidth = 3;
        rrect(ctx, far.x - cs * 0.5, far.y - cs * 0.5, cs, cs, cs * 0.25);
        ctx.stroke();
      }
    }
  }

  private drawCrumbs() {
    const { ctx } = this;
    const { cs } = this.L;
    const cells = this.game.cells;
    for (let i = 0; i < cells.length; i++) {
      if (cells[i] === EMPTY) continue;
      const p = this.cellPt(i);
      drawCrumb(ctx, p.x - cs / 2, p.y - cs / 2, cs, crumb(cells[i]));
    }
  }

  private drawNest() {
    const { ctx, L } = this;
    L.tunnels.forEach((t, i) => {
      const squads = this.game.tunnels[i];
      const shown = Math.min(squads.length, t.rows + (this.shift[i] > 0 ? 1 : 0));
      for (let j = shown - 1; j >= 0; j--) {
        const s = squads[j];
        const p = this.tunnelSlotPt(i, j);
        if (p.y > L.H + L.nestAnt) continue;
        const front = j === 0;
        const label = s.hidden ? '?' : String(s.n);
        const bob = front ? Math.sin(this.now * 5 + i) * 1.2 : 0;
        ctx.globalAlpha = front ? 1 : 0.92;
        drawAnt(ctx, p.x, p.y + bob, -Math.PI / 2, L.nestAnt * (front ? 1 : 0.84), crumb(s.c, s.hidden), front ? this.now * 6 + i : 0, label);
        ctx.globalAlpha = 1;
      }
      if (squads.length > t.rows) {
        // a little tag in the tunnel wall: how many more are queued below
        const more = squads.length - t.rows;
        const x = t.x + t.w / 2 - 4;
        const y = t.top + (t.rows - 0.5) * t.rowH + 6;
        ctx.font = '800 12px ui-rounded, system-ui, sans-serif';
        const tw = ctx.measureText(`+${more}`).width + 10;
        ctx.fillStyle = 'rgba(255,240,210,0.92)';
        rrect(ctx, x - tw / 2, y - 9, tw, 18, 9);
        ctx.fill();
        ctx.fillStyle = INK;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`+${more}`, x, y + 0.5);
      }
      if (!squads.length) {
        ctx.font = '800 13px ui-rounded, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = 'rgba(255,240,210,0.45)';
        ctx.fillText('empty', t.x, t.top + t.rowH * 0.6);
      }
    });
  }

  private drawSlots() {
    const { ctx, L } = this;
    this.game.slots.forEach((r, i) => {
      if (!r) return;
      const v = this.vis.get(r.id);
      if (v?.tween) return; // drawn while moving
      const p = L.slots[i];
      drawAnt(ctx, p.x, p.y + Math.sin(this.now * 3 + i) * 1, -Math.PI / 2, L.slotR * 1.6, crumb(r.c), this.now * 2 + i, String(r.n));
      if (v) Object.assign(v, p);
    });
  }

  private drawRunners() {
    const { ctx, L } = this;
    const frac = Math.min(1, this.acc / STEP);
    const walkDur = WALK_STEPS * STEP;
    const draw = (r: Runner, v: Vis, len: number, alpha = 1, scale = 1) => {
      ctx.globalAlpha = alpha;
      drawAnt(ctx, v.x, v.y, v.angle, len * scale, crumb(r.c), v.phase, r.n > 0 ? String(r.n) : undefined);
      ctx.globalAlpha = 1;
    };
    const face = (v: Vis, nx: number, ny: number) => {
      const dx = nx - v.x;
      const dy = ny - v.y;
      if (Math.hypot(dx, dy) > 0.3) v.angle = Math.atan2(dy, dx);
      v.phase += Math.hypot(dx, dy) * 0.45;
      v.x = nx;
      v.y = ny;
    };
    // queued: walking to the door, or waiting there
    this.game.queue.forEach((r, qi) => {
      const v = this.vis.get(r.id);
      if (!v) return;
      this.colours.set(r.id, r.c);
      const t = Math.min(1, (this.now - (v.sent ?? 0)) / walkDur);
      const a = v.from ?? L.door;
      const e = t * t * (3 - 2 * t);
      const tgt = { x: a.x + (L.door.x - a.x) * e, y: a.y + (L.door.y - a.y) * e + (t >= 1 ? qi * 4 : 0) };
      face(v, tgt.x, tgt.y);
      draw(r, v, Math.min(L.antLen * 1.1, L.nestAnt));
    });
    // resting squads on their way to a chamber
    for (const r of this.game.slots) {
      if (!r) continue;
      const v = this.vis.get(r.id);
      if (!v?.tween) continue;
      const done = this.tweenTo(v);
      draw(r, v, L.antLen + (L.slotR * 1.6 - L.antLen) * (done ? 1 : 0));
      if (done) v.tween = undefined;
    }
    if (this.game.jammed) {
      const v = this.vis.get(this.game.jammed.id);
      if (v) {
        if (v.tween && this.tweenTo(v)) v.tween = undefined;
        draw(this.game.jammed, v, L.antLen * (1 + 0.15 * Math.sin(this.now * 20)));
      }
    }
    // marching
    for (const r of this.game.trail) {
      let v = this.vis.get(r.id);
      if (!v) {
        v = { ...L.door, angle: 0, phase: 0 };
        this.vis.set(r.id, v);
      }
      this.colours.set(r.id, r.c);
      const p = this.trailPt(r.pos - 1 + frac);
      face(v, p.x, p.y);
      const m = Math.min(v.carried ?? 0, MAX_FOLLOWERS);
      for (let k = m; k >= 1; k--) {
        const q = r.pos - 1 + frac - this.followGap(k) / L.cs;
        if (q < -1) continue;
        const a = this.trailPt(q);
        const b = this.trailPt(Math.min(q + 0.05, this.geo.stations.length - 1));
        this.drawFollower(a.x, a.y, Math.atan2(b.y - a.y, b.x - a.x) || v.angle, r.c, v.phase - k * 1.7);
      }
      draw(r, v, L.antLen);
    }
    // full squads leaving for home
    this.leaving = this.leaving.filter(({ r, v }) => {
      const t = v.tween!;
      const k = (this.now - t.t0) / t.dur;
      if (k < 0) {
        draw(r, v, L.antLen);
        return true;
      }
      if (k >= 1) {
        this.burst({ x: v.x, y: v.y }, crumb(this.findColour(r.id)).base, 8);
        return false;
      }
      this.tweenTo(v);
      r.c = this.findColour(r.id);
      const m = Math.min(v.carried ?? 0, MAX_FOLLOWERS);
      ctx.globalAlpha = 1 - k * k;
      for (let j = m; j >= 1; j--) {
        const d = this.followGap(j);
        this.drawFollower(v.x - Math.cos(v.angle) * d, v.y - Math.sin(v.angle) * d, v.angle, r.c, v.phase - j * 1.7);
      }
      ctx.globalAlpha = 1;
      draw(r, v, L.antLen, 1 - k * k, 1 + 0.4 * Math.sin(k * Math.PI));
      return true;
    });
  }

  /** Pixels from the leader to its k-th follower. */
  private followGap(k: number) {
    const f = this.L.antLen * 0.62;
    return this.L.antLen * 0.5 + f * 0.45 + (k - 1) * f * 0.9;
  }

  /** A small worker ant carrying one crumb on its back. */
  private drawFollower(x: number, y: number, angle: number, c: number, phase: number) {
    const { ctx, L } = this;
    const len = L.antLen * 0.62;
    drawAnt(ctx, x, y, angle, len, crumb(c), phase);
    const s = Math.max(7, L.cs * 0.46);
    drawCrumb(ctx, x - Math.cos(angle) * len * 0.18 - s / 2, y - Math.sin(angle) * len * 0.18 - s / 2 - 2, s, crumb(c));
  }

  /** Move v along its tween; true when finished. */
  private tweenTo(v: Vis): boolean {
    const t = v.tween!;
    const k = Math.max(0, Math.min(1, (this.now - t.t0) / t.dur));
    const e = k * k * (3 - 2 * k);
    const segs = t.pts.length - 1;
    const s = Math.min(segs - 1, Math.floor(e * segs));
    const u = e * segs - s;
    const a = t.pts[s];
    const b = t.pts[s + 1];
    const nx = a.x + (b.x - a.x) * u;
    const ny = a.y + (b.y - a.y) * u;
    const dx = nx - v.x;
    const dy = ny - v.y;
    if (Math.hypot(dx, dy) > 0.3) v.angle = Math.atan2(dy, dx);
    v.phase += Math.hypot(dx, dy) * 0.45;
    v.x = nx;
    v.y = ny;
    if (k >= 1 && t.kind === 'rest') v.angle = -Math.PI / 2;
    return k >= 1;
  }

  private drawFlights() {
    const { ctx, L } = this;
    this.flights = this.flights.filter((f) => {
      const k = (this.now - f.t0) / f.dur;
      const v = this.vis.get(f.to) ?? this.leaving.find((l) => l.r.id === f.to)?.v;
      if (v) f.last = { x: v.x, y: v.y };
      if (k >= 1) {
        if (v) v.carried = (v.carried ?? 0) + 1;
        return false;
      }
      const e = k * k;
      const x = f.from.x + (f.last.x - f.from.x) * e;
      const y = f.from.y + (f.last.y - f.from.y) * e - Math.sin(k * Math.PI) * L.cs * 0.6;
      const s = L.cs * (1 - 0.55 * k);
      drawCrumb(ctx, x - s / 2, y - s / 2, s, crumb(f.c));
      return true;
    });
  }

  private drawSparks() {
    const { ctx } = this;
    this.sparks = this.sparks.filter((s) => {
      const t = this.now - s.t0;
      if (t > s.life) return false;
      const x = s.x + s.vx * t;
      const y = s.y + s.vy * t + 380 * t * t;
      ctx.globalAlpha = 1 - t / s.life;
      ctx.fillStyle = s.color;
      ctx.beginPath();
      ctx.arc(x, y, s.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;
      return true;
    });
  }

  private drawHint() {
    if (!this.hint) return;
    const { ctx, L } = this;
    const p = this.hint.kind === 't' ? this.tunnelSlotPt(this.hint.i, 0) : L.slots[this.hint.i];
    if (!p) return;
    const pulse = 0.5 + 0.5 * Math.sin(this.now * 7);
    ctx.strokeStyle = `rgba(255,236,120,${0.6 + 0.4 * pulse})`;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(p.x, p.y, L.nestAnt * 0.62 + pulse * 4, 0, Math.PI * 2);
    ctx.stroke();
    // a pointing hand: a simple arrow
    const y = p.y - L.nestAnt * 0.75 - 8 - pulse * 6;
    ctx.fillStyle = '#FFEC78';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(p.x, y + 12);
    ctx.lineTo(p.x - 11, y);
    ctx.lineTo(p.x - 5, y);
    ctx.lineTo(p.x - 5, y - 12);
    ctx.lineTo(p.x + 5, y - 12);
    ctx.lineTo(p.x + 5, y);
    ctx.lineTo(p.x + 11, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  /** For the e2e runner: where to tap, in CSS pixels. */
  targets() {
    return {
      tunnels: this.L.tunnels.map((t, i) => ({ ...this.tunnelSlotPt(i, 0), x: t.x })),
      slots: this.L.slots.map((s, i) => ({ ...s, squad: this.game.slots[i] ? { c: this.game.slots[i]!.c, n: this.game.slots[i]!.n } : null })),
      busy: this.game.busy,
      status: this.game.status,
      taps: this.game.taps,
      left: this.game.crumbsLeft,
    };
  }
}
