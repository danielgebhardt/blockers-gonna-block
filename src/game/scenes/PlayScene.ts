import Phaser from 'phaser';
import {
  type IMove,
  type State,
  applyMove,
  arrowsAllow,
  blockColor,
  canMove,
  chargeLeft,
  dragPath,
  exitFrom,
  fillOccupancy,
  gateColor,
  iceLeft,
  isFinalLayer,
  closesIn,
  keyUsed,
  postUp,
  reachable,
  stateKey,
} from '../../core/engine';
import { Session, starsFor } from '../../core/session';
import type { LevelDef, Side } from '../../core/types';
import { sfx, unlockAudio } from '../audio';
import { batteryAt, centreCell, countdownAt, drawBlock, drawBoard, drawGate, drawHole, drawPlateRing, drawPost, drawPostMark, drawSetEmblem, drawStar, fillUnion } from '../draw';
import { solveFrom } from '../hints';
import { LEVELS, levelById, levelByIndex, nextLevel } from '../levels';
import { COLORS, UI, hex } from '../palette';
import { haptic } from '../platform';
import { persist, recordClear, save } from '../save';
import { SETS } from '../../core/sets';
import { type Button, type Layout, background, button, layout, modal, panelOf, text } from '../ui';

interface View {
  c: Phaser.GameObjects.Container;
  g: Phaser.GameObjects.Graphics;
  ice: Phaser.GameObjects.Text | null;
  anchor: number;
  layer: number;
  /** Paint shown (State.paint), to know when to redraw. */
  paint: number;
  iceShown: number;
  /** Moves left on the battery (null for blocks without one), and the number shown. */
  charge: Phaser.GameObjects.Text | null;
  chargeShown: number;
  alive: boolean;
  /**
   * The block's current position / scale tween. A block has at most one of each:
   * starting a new one removes the old, so an older tween (e.g. a bump that
   * yoyos back to a mid-slide position) can never finish last and leave the
   * block drawn between cells.
   */
  pos: Phaser.Tweens.Tween | null;
  scl: Phaser.Tweens.Tween | null;
  /** Date.now() when the current slide ends (a new tween isn't "playing" until the next frame). */
  posEnd: number;
}

interface Drag {
  i: number;
  start: number;
  cur: number;
  px0: number;
  py0: number;
  ax0: number;
  ay0: number;
  reach: Set<number>;
  exits: Map<number, number>;
  steps: number;
  lastBump: number;
}

const DIR: Record<Side, [number, number]> = { N: [0, -1], S: [0, 1], W: [-1, 0], E: [1, 0] };

export class PlayScene extends Phaser.Scene {
  private session!: Session;
  private level!: LevelDef;
  private L!: Layout;
  private cs = 0;
  private ox = 0;
  private oy = 0;
  private frame = 0;
  private views: View[] = [];
  private gatesG!: Phaser.GameObjects.Graphics;
  /** Collapsed cracks (holes), redrawn whenever the state changes. */
  private holesG!: Phaser.GameObjects.Graphics;
  private shownCrumbled = 0;
  /** Posts: standing or flush (below blocks), and markers on posts under blocks (above them). */
  private postsG!: Phaser.GameObjects.Graphics;
  private postMarksG!: Phaser.GameObjects.Graphics;
  /** How far each post is raised, as drawn (0..1), where it is heading, and the tween doing it. */
  private postLift: number[] = [];
  private postGoal: number[] = [];
  private postTween: Phaser.Tweens.Tween | null = null;
  /** Countdown numbers on closing gates' badges (null for other gates). */
  private closeTexts: (Phaser.GameObjects.Text | null)[] = [];
  private hintG!: Phaser.GameObjects.Graphics;
  private movesText!: Phaser.GameObjects.Text;
  private parText!: Phaser.GameObjects.Text;
  private starsG!: Phaser.GameObjects.Graphics;
  private undoBtn!: Button;
  private hintBtn!: Button;
  private toast: Phaser.GameObjects.Container | null = null;
  private drag: Drag | null = null;
  private busy = 0;
  private overlay: Phaser.GameObjects.Container | null = null;
  private hintCache = new Map<string, IMove[]>();
  private stuckToken = 0;
  private hintVisitUsed = false;
  private tipTimer: Phaser.Time.TimerEvent | null = null;

  constructor() {
    super('play');
  }

  init(data: { id?: string; index?: number; keepHint?: boolean }) {
    const lvl = (data.id ? levelById(data.id) : undefined) ?? (data.index ? levelByIndex(data.index) : undefined) ?? LEVELS[0];
    this.level = lvl;
    this.session = new Session(lvl);
    this.views = [];
    this.drag = null;
    this.busy = 0;
    this.overlay = null;
    this.toast = null;
    this.hintCache = new Map();
    if (!data.keepHint) this.hintVisitUsed = false;
    this.session.usedHint = this.hintVisitUsed;
    // seed the hint cache with the shipped optimal solution
    this.cacheSolution(this.session.state, lvl.solution.map((m) => ({ b: m.b, a: m.y * lvl.w + m.x, g: m.g ?? -1 })));
  }

  create() {
    this.build();
    const onRelayout = () => {
      // keep the session across a resize
      const s = this.session;
      this.build(true);
      this.session = s;
      this.syncViews(false);
      this.updateHud();
    };
    this.game.events.on('relayout', onRelayout);
    this.events.once('shutdown', () => this.game.events.off('relayout', onRelayout));
    (window as unknown as { __bgb: Record<string, unknown> }).__bgb.play = this.testApi();
  }

  // ------------------------------------------------------------------ layout

  private build(rebuild = false) {
    if (rebuild) this.children.removeAll(true);
    this.views = [];
    const L = (this.L = layout(this));
    const u = L.u;
    background(this);
    const lvl = this.level;

    const headerH = 56 * u;
    const infoH = 46 * u;
    const bottomH = 92 * u;
    const top = L.y + headerH + infoH;
    const availH = L.h - headerH - infoH - bottomH;
    // frame + shifting-gate dots, in cells; closing gates' countdown badges sit a little further out
    const marg = 1.9 + (lvl.gates.some((g) => g.close !== undefined) ? 0.4 : 0);
    this.cs = Math.floor(Math.min(L.w / (lvl.w + marg), availH / (lvl.h + marg), 92 * u));
    const cs = this.cs;
    this.frame = cs * 0.48;
    this.ox = Math.round(L.x + (L.w - lvl.w * cs) / 2);
    this.oy = Math.round(top + (availH - lvl.h * cs) / 2);

    // header
    button(this, L.x + 34 * u, L.y + headerH / 2, 48 * u, 44 * u, { icon: 'back' }, () => this.scene.start('levels', { set: this.level.set }));
    button(this, L.x + L.w - 34 * u, L.y + headerH / 2, 48 * u, 44 * u, { icon: 'restart' }, () => this.restart());
    const title = text(this, L.x + L.w / 2, L.y + headerH * 0.36, `${lvl.index}. ${lvl.name}`, 19 * u);
    const titleRoom = L.w - 2 * 120 * u;
    if (title.width > titleRoom) title.setScale(titleRoom / title.width);
    text(this, L.x + L.w / 2, L.y + headerH * 0.78, `${SETS[lvl.set - 1].name} · ${lvl.pos}/${SETS[lvl.set - 1].size}`, 12 * u, UI.textDim, {
      bold: false,
    });
    if (this.tipFor()) button(this, L.x + 88 * u, L.y + headerH / 2, 40 * u, 40 * u, { label: '?' }, () => this.showTip());

    // info row
    const iy = L.y + headerH + infoH / 2;
    this.movesText = text(this, L.x + 20 * u, iy, '', 17 * u, UI.text, { origin: [0, 0.5] });
    this.parText = text(this, L.x + L.w / 2, iy, `Par ${lvl.par}`, 17 * u, UI.textDim);
    this.starsG = this.add.graphics();

    // board
    const bg = this.add.graphics();
    bg.setPosition(this.ox, this.oy);
    drawBoard(bg, lvl.w, lvl.h, lvl.grid, cs, this.frame, lvl.plates ?? [], lvl.tints ?? [], lvl.cracks ?? [], lvl.paints ?? [], lvl.flows ?? []);
    this.holesG = this.add.graphics().setPosition(this.ox, this.oy).setDepth(1);
    this.shownCrumbled = 0;
    this.drawHoles();
    this.postsG = this.add.graphics().setPosition(this.ox, this.oy).setDepth(1);
    this.postMarksG = this.add.graphics().setPosition(this.ox, this.oy).setDepth(12);
    this.postTween = null;
    this.drawPosts();
    this.gatesG = this.add.graphics().setPosition(this.ox, this.oy);
    this.closeTexts = lvl.gates.map((g) => {
      if (g.close === undefined) return null;
      const [px, py] = countdownAt({ ...g, current: 0 }, lvl.w, lvl.h, cs, this.frame);
      return text(this, this.ox + px, this.oy + py, String(g.close), cs * 0.3, UI.text);
    });
    this.hintG = this.add.graphics().setPosition(this.ox, this.oy).setDepth(30);
    // plate rings above resting blocks (depth 10), below a dragged block (20)
    if (lvl.plates?.length) {
      const pg = this.add.graphics().setPosition(this.ox, this.oy).setDepth(12);
      lvl.plates.forEach(([x, y], k) => drawPlateRing(pg, x, y, k, cs));
    }
    this.drawGates();

    // blocks
    this.session.c.blocks.forEach((b, i) => {
      const g = this.add.graphics();
      const c = this.add.container(0, 0, [g]).setDepth(10);
      g.setPosition((-b.bw * cs) / 2, (-b.bh * cs) / 2);
      const v: View = { c, g, ice: null, anchor: -1, layer: -1, paint: -1, iceShown: -1, charge: null, chargeShown: -1, alive: true, pos: null, scl: null, posEnd: 0 };
      this.views.push(v);
      this.placeView(i, this.session.state.pos[i]);
      this.redrawView(i);
    });

    // bottom bar
    const by = L.y + L.h - bottomH / 2;
    const bw = (L.w - 3 * 16 * u) / 2;
    this.undoBtn = button(this, L.x + 16 * u + bw / 2, by, bw, 62 * u, { icon: 'undo', label: 'Undo', sub: '' }, () => this.undo());
    this.hintBtn = button(this, L.x + L.w - 16 * u - bw / 2, by, bw, 62 * u, { icon: 'hint', label: 'Hint', sub: '' }, () =>
      this.hint(),
    );

    this.input.removeAllListeners();
    this.input.on('pointerdown', (p: Phaser.Input.Pointer) => this.onDown(p));
    this.input.on('pointermove', (p: Phaser.Input.Pointer) => this.onMove(p));
    this.input.on('pointerup', (p: Phaser.Input.Pointer) => this.onUp(p));
    this.input.on('pointerupoutside', (p: Phaser.Input.Pointer) => this.onUp(p));

    this.updateHud();
    if (!rebuild && lvl.tip && !save().tipsSeen.includes(lvl.id)) this.tipTimer = this.time.delayedCall(250, () => this.showTip());
  }

  private anchorCentre(i: number, a: number): [number, number] {
    const b = this.session.c.blocks[i];
    const x = a % this.level.w;
    const y = Math.floor(a / this.level.w);
    return [this.ox + (x + b.bw / 2) * this.cs, this.oy + (y + b.bh / 2) * this.cs];
  }

  private placeView(i: number, a: number) {
    const v = this.views[i];
    if (a < 0) {
      v.c.setVisible(false);
      v.alive = false;
      return;
    }
    const [x, y] = this.anchorCentre(i, a);
    v.c.setPosition(x, y).setVisible(true).setAlpha(1).setScale(1);
    v.anchor = a;
    v.alive = true;
  }

  private redrawView(i: number) {
    const v = this.views[i];
    const s = this.session.state;
    const b = this.session.c.blocks[i];
    const ice = iceLeft(this.session.c, s, i);
    const charge = chargeLeft(this.session.c, s, i);
    // a repainted block shows the paint as its current (outer) colour
    const colors = b.colors.slice();
    if (s.paint[i] >= 0) colors[s.layer[i]] = s.paint[i];
    drawBlock(v.g, { cells: b.def.cells, colors, layer: s.layer[i], axis: b.def.axis, ice, seed: i, charge: b.charge < 0 ? undefined : { left: charge, of: b.charge } }, this.cs);
    v.layer = s.layer[i];
    v.paint = s.paint[i];
    v.iceShown = ice;
    v.chargeShown = charge;
    if (b.charge >= 0) {
      const [bx, by] = batteryAt(b.def.cells);
      const tx = (bx - 0.02 - b.bw / 2) * this.cs;
      const ty = (by - b.bh / 2) * this.cs;
      if (!v.charge) {
        v.charge = text(this, tx, ty, '', this.cs * 0.25, 0xffffff);
        v.c.add(v.charge);
      }
      v.charge.setText(String(charge)).setPosition(tx, ty).setColor(hex(charge === 0 ? 0xff8a8e : 0xffffff));
    }
    if (ice > 0) {
      const [gx, gy] = centreCell(b.def.cells);
      const tx = (gx + 0.5) * this.cs - (b.bw * this.cs) / 2;
      const ty = (gy + 0.5) * this.cs - (b.bh * this.cs) / 2;
      if (!v.ice) {
        v.ice = text(this, tx, ty, '', this.cs * 0.34, 0x1d4f7a);
        v.c.add(v.ice);
      }
      v.ice.setText(String(ice)).setPosition(tx, ty).setVisible(true);
    } else if (v.ice) v.ice.setVisible(false);
  }

  /** Locked / barred / closing state of every gate, for change detection (3 chars per gate). */
  private gateStates(): string {
    const c = this.session.c;
    const s = this.session.state;
    fillOccupancy(c, s);
    return this.level.gates
      .map((_, gi) => {
        const locked = c.gateLock[gi] >= 0 && !keyUsed(c, s, c.gateLock[gi]);
        const barred = c.gatePlate[gi] >= 0 && c.occ[c.gatePlate[gi]] === 0;
        const left = closesIn(c, s, gi);
        // closing: 'S' shut, else exits left (1-9), '-' for gates that never close
        const close = left === Infinity ? '-' : left === 0 ? 'S' : String(Math.min(9, left));
        return `${locked ? 'L' : '-'}${barred ? 'B' : '-'}${close}`;
      })
      .join('');
  }

  private lastGates = '';

  private drawGates(glowGate = -1, sound = false) {
    const s = this.session.state;
    const st = this.gateStates();
    if (sound && this.lastGates && st !== this.lastGates) {
      for (let i = 0; i < st.length; i += 3) {
        if (this.lastGates[i] === 'L' && st[i] === '-') sfx.unlock();
        if (this.lastGates[i + 1] !== st[i + 1]) sfx.plate(st[i + 1] === '-');
        if (this.lastGates[i + 2] !== 'S' && st[i + 2] === 'S') sfx.shut();
        else if (this.lastGates[i + 2] !== st[i + 2] && st[i + 2] === '1') sfx.lastCall();
      }
    }
    this.lastGates = st;
    this.gatesG.clear();
    this.closeTexts.forEach((t, gi) => {
      if (!t) return;
      const left = closesIn(this.session.c, s, gi);
      t.setText(String(left)).setVisible(left > 0).setColor(hex(left <= 1 ? UI.accent : UI.text));
    });
    this.level.gates.forEach((g, gi) => {
      drawGate(
        this.gatesG,
        {
          ...g,
          current: s.exits % g.colors.length,
          locked: st[gi * 3] === 'L',
          barred: st[gi * 3 + 1] === 'B',
          shut: st[gi * 3 + 2] === 'S',
          left: Math.max(0, closesIn(this.session.c, s, gi)),
        },
        this.level.w,
        this.level.h,
        this.cs,
        this.frame,
        gi === glowGate ? 1 : 0,
      );
    });
  }

  private updateHud() {
    const s = this.session;
    const u = this.L.u;
    this.movesText.setText(`Moves ${s.moves}`);
    const max = starsFor(s.moves, s.level.par, s.usedUndo, s.usedHint);
    this.starsG.clear();
    const r = 11 * u;
    const x0 = this.L.x + this.L.w - 20 * u - r * 5.2;
    const y = this.L.y + 56 * u + 23 * u;
    for (let k = 0; k < 3; k++) drawStar(this.starsG, x0 + k * r * 2.6, y, r, k < max);
    this.undoBtn.redraw({ sub: s.usedUndo ? 'free now' : s.moves ? '−1 ★' : '', disabled: s.moves === 0 });
    this.hintBtn.redraw({ sub: s.usedHint ? 'free now' : '−1 ★' });
  }

  // ------------------------------------------------------------------ input

  private cellAt(p: Phaser.Input.Pointer): [number, number] | null {
    const fx = (p.x - this.ox) / this.cs;
    const fy = (p.y - this.oy) / this.cs;
    const x = Math.floor(fx);
    const y = Math.floor(fy);
    if (x < 0 || y < 0 || x >= this.level.w || y >= this.level.h) return null;
    return [x, y];
  }

  private onDown(p: Phaser.Input.Pointer) {
    unlockAudio();
    if (this.busy || this.overlay || this.session.won) return;
    const cell = this.cellAt(p);
    if (!cell) return;
    const c = this.session.c;
    const occ = fillOccupancy(c, this.session.state);
    const i = occ[cell[1] * this.level.w + cell[0]] - 1;
    if (i < 0) return;
    // (a block put down with its last charge can still be carried on)
    const s = this.session.stateFor(i);
    if (!canMove(c, s, i)) {
      this.frozenFeedback(i);
      return;
    }
    const reach = reachable(c, s, i);
    const exits = new Map<number, number>();
    for (const a of reach) {
      const g = exitFrom(c, s, i, a);
      if (g >= 0) exits.set(a, g);
    }
    const a0 = s.pos[i];
    this.drag = {
      i,
      start: a0,
      cur: a0,
      px0: p.x,
      py0: p.y,
      ax0: a0 % this.level.w,
      ay0: Math.floor(a0 / this.level.w),
      reach: new Set(reach),
      exits,
      steps: 0,
      lastBump: 0,
    };
    const v = this.views[i];
    v.c.setDepth(20);
    this.tweens.killTweensOf(v.c);
    this.scaleTo(v, 1.06, 90);
    sfx.pick();
    haptic.light();
    this.clearHint();
  }

  private onMove(p: Phaser.Input.Pointer) {
    const d = this.drag;
    if (!d || !p.isDown) return;
    const W = this.level.w;
    const b = this.session.c.blocks[d.i];
    const tx = d.ax0 + (p.x - d.px0) / this.cs;
    const ty = d.ay0 + (p.y - d.py0) / this.cs;
    let moved = false;
    for (let it = 0; it < 64; it++) {
      const cx = d.cur % W;
      const cy = Math.floor(d.cur / W);
      const cand: number[] = [];
      if (b.axis !== 2) cand.push(d.cur - 1, d.cur + 1);
      if (b.axis !== 1) cand.push(d.cur - W, d.cur + W);
      const dist = (a: number) => {
        const x = a % W;
        const y = Math.floor(a / W);
        return (x - tx) ** 2 + (y - ty) ** 2;
      };
      let best = d.cur;
      let bd = (cx - tx) ** 2 + (cy - ty) ** 2;
      for (const a of cand) {
        if (!d.reach.has(a)) continue;
        // guard against row wrap for horizontal neighbours
        if ((a === d.cur - 1 || a === d.cur + 1) && Math.floor(a / W) !== cy) continue;
        // arrow floor: reachable some other way round, but not by this step
        if (!arrowsAllow(this.session.c, d.i, d.cur, a)) continue;
        const dd = dist(a);
        if (dd < bd - 1e-6) {
          bd = dd;
          best = a;
        }
      }
      if (best === d.cur) break;
      d.cur = best;
      d.steps++;
      moved = true;
      sfx.step(d.steps);
    }
    const v = this.views[d.i];
    if (moved) {
      haptic.tick();
      const [x, y] = this.anchorCentre(d.i, d.cur);
      this.slideTo(v, x, y, 55);
      v.anchor = d.cur;
    }
    // exit: keep pulling outward through a matching gate
    const cx = d.cur % W;
    const cy = Math.floor(d.cur / W);
    const g = d.exits.get(d.cur);
    if (g !== undefined) {
      const side = this.level.gates[g].side;
      const [dx, dy] = DIR[side];
      const over = (tx - cx) * dx + (ty - cy) * dy;
      if (over > 0.55) {
        this.drag = null;
        this.doExit(d.i, d.cur, g);
        return;
      }
    }
    // bump feedback when pulling against something
    const rx = tx - cx;
    const ry = ty - cy;
    const now = this.time.now;
    // (not while the block is still sliding: the bump must start and end on its cell)
    if (!moved && Math.max(Math.abs(rx), Math.abs(ry)) > 0.75 && now - d.lastBump > 350 && Date.now() >= v.posEnd) {
      d.lastBump = now;
      const [x, y] = this.anchorCentre(d.i, d.cur);
      const k = this.cs * 0.06;
      const n = Math.hypot(rx, ry);
      v.pos?.remove();
      v.pos = this.tweens.add({
        targets: v.c,
        x: { from: x, to: x + (rx / n) * k },
        y: { from: y, to: y + (ry / n) * k },
        duration: 60,
        yoyo: true,
        ease: 'Quad.easeOut',
      });
      sfx.bump();
    }
  }

  private onUp(_p: Phaser.Input.Pointer) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    const v = this.views[d.i];
    v.c.setDepth(10);
    const [x, y] = this.anchorCentre(d.i, d.cur);
    // settle exactly on the cell, replacing any slide or bump still running
    this.slideTo(v, x, y, 90, () => v.c.setPosition(x, y));
    this.scaleTo(v, 1, 90, () => v.c.setScale(1));
    if (d.cur === d.start) return;
    const before = this.session.state;
    this.session.play({ b: d.i, a: d.cur, g: -1 });
    sfx.drop();
    if (this.session.state.paint[d.i] !== before.paint[d.i]) this.repainted(d.i);
    this.syncCharge(d.i, before);
    this.afterMove();
  }

  /** Block i's battery after a move from state `before`: redraw it, and sound a warning when it runs low. */
  private syncCharge(i: number, before: State) {
    const c = this.session.c;
    const left = chargeLeft(c, this.session.state, i);
    if (left === Infinity || left === this.views[i].chargeShown) return;
    this.redrawView(i);
    if (left >= chargeLeft(c, before, i)) return; // the move was cancelled: the charge came back
    if (left === 0) {
      sfx.flat();
      haptic.warn();
    } else if (left === 1) sfx.lowBattery();
  }

  /** Block i just stopped on a paint pot and changed colour: splash, then show the new coat. */
  private repainted(i: number) {
    const v = this.views[i];
    const s = this.session.state;
    const col = COLORS[blockColor(this.session.c, s, i)];
    const [x, y] = this.anchorCentre(i, s.pos[i]);
    sfx.paint();
    haptic.light();
    this.redrawView(i);
    this.scaleTo(v, 1.1, 110, () => this.scaleTo(v, 1, 140, () => v.c.setScale(1)));
    for (let k = 0; k < 12; k++) {
      const g = this.add.graphics().setDepth(40);
      const r = this.cs * (0.035 + Math.random() * 0.05);
      g.fillStyle(k % 3 ? col.base : col.light, 1);
      g.fillCircle(0, 0, r);
      g.setPosition(x, y);
      const a = (k / 12) * Math.PI * 2 + Math.random() * 0.4;
      const dist = this.cs * (0.45 + Math.random() * 0.4);
      this.tweens.add({
        targets: g,
        x: x + Math.cos(a) * dist,
        y: y + Math.sin(a) * dist,
        scale: 0.4,
        alpha: 0,
        duration: 320 + Math.random() * 160,
        ease: 'Quad.easeOut',
        onComplete: () => g.destroy(),
      });
    }
  }

  /** Slide a block, replacing its previous position tween. */
  private slideTo(v: View, x: number, y: number, duration: number, onComplete?: () => void) {
    v.pos?.remove();
    v.pos = this.tweens.add({ targets: v.c, x, y, duration, ease: 'Quad.easeOut', onComplete });
    v.posEnd = Date.now() + duration;
  }

  /** Scale a block, replacing its previous scale tween. */
  private scaleTo(v: View, scale: number, duration: number, onComplete?: () => void) {
    v.scl?.remove();
    v.scl = this.tweens.add({ targets: v.c, scale, duration, ease: 'Quad.easeOut', onComplete });
  }

  private frozenFeedback(i: number) {
    const v = this.views[i];
    const [x] = this.anchorCentre(i, this.session.state.pos[i]);
    this.tweens.killTweensOf(v.c);
    v.c.x = x;
    this.tweens.add({ targets: v.c, x: x + this.cs * 0.05, duration: 40, yoyo: true, repeat: 3 });
    sfx.frozen();
    haptic.warn();
    if (chargeLeft(this.session.c, this.session.state, i) === 0) {
      this.showToast('Flat battery: this block is stuck. Undo to get it out.', 0);
      return;
    }
    const n = iceLeft(this.session.c, this.session.state, i);
    this.showToast(`Frozen — ${n} more block${n === 1 ? '' : 's'} must leave first`, 1600);
  }

  // ------------------------------------------------------------------ moves

  private doExit(i: number, a: number, g: number) {
    const s0 = this.session.state;
    const final = isFinalLayer(this.session.c, s0, i);
    const shellColor = blockColor(this.session.c, s0, i);
    if (!this.session.play({ b: i, a, g })) {
      this.syncViews(true);
      return;
    }
    const v = this.views[i];
    const side = this.level.gates[g].side;
    const [dx, dy] = DIR[side];
    const b = this.session.c.blocks[i];
    const dist = ((dx ? b.bw : b.bh) + 0.8) * this.cs;
    const [x, y] = this.anchorCentre(i, a);
    this.busy++;
    this.drawGates(g);
    this.burst(x + dx * (dx ? b.bw : b.bh) * this.cs * 0.5, y + dy * (dy ? b.bh : b.bw) * this.cs * 0.5, shellColor, side);
    if (final) {
      sfx.exit(this.session.state.exits);
      haptic.medium();
      v.c.setDepth(25);
      this.tweens.killTweensOf(v.c);
      v.c.setPosition(x, y);
      this.tweens.add({
        targets: v.c,
        x: x + dx * dist,
        y: y + dy * dist,
        alpha: 0,
        scale: 0.9,
        duration: 260,
        ease: 'Cubic.easeIn',
        onComplete: () => {
          v.c.setVisible(false).setDepth(10);
          v.alive = false;
          this.busy--;
          this.afterMove(true);
        },
      });
    } else {
      // peel: the shell flies out, the core stays put
      sfx.peel();
      haptic.medium();
      const shell = this.add.graphics().setDepth(25);
      drawBlock(shell, { cells: b.def.cells, colors: [shellColor], layer: 0, ice: 0, seed: i }, this.cs);
      shell.setPosition(x - (b.bw * this.cs) / 2, y - (b.bh * this.cs) / 2);
      this.tweens.add({
        targets: shell,
        x: shell.x + dx * dist,
        y: shell.y + dy * dist,
        alpha: 0,
        duration: 300,
        ease: 'Cubic.easeIn',
        onComplete: () => shell.destroy(),
      });
      this.tweens.killTweensOf(v.c);
      v.c.setPosition(x, y).setDepth(10);
      v.anchor = a;
      this.syncCharge(i, s0);
      this.redrawView(i);
      // a core uncovered on a paint pot takes its colour at once
      if (this.session.state.paint[i] >= 0) sfx.paint();
      v.c.setScale(0.8);
      this.tweens.add({
        targets: v.c,
        scale: 1,
        duration: 260,
        ease: 'Back.easeOut',
        onComplete: () => {
          this.busy--;
          this.afterMove();
        },
      });
    }
  }

  /** Called after every committed move (and after exit animations). */
  private afterMove(exited = false) {
    this.clearHint();
    this.hideToast();
    if (exited) {
      // ice and shifting gates react to the exit
      const s = this.session.state;
      this.session.c.blocks.forEach((_, i) => {
        const v = this.views[i];
        if (s.pos[i] < 0 || v.iceShown <= 0) return;
        const now = iceLeft(this.session.c, s, i);
        if (now === v.iceShown) return;
        if (now === 0) {
          sfx.iceShatter();
          this.shards(v.c.x, v.c.y);
        } else sfx.iceCrack();
        this.redrawView(i);
        this.tweens.add({ targets: v.c, scale: 1.08, duration: 90, yoyo: true });
      });
      if (this.level.gates.some((g) => g.colors.length > 1)) {
        sfx.gateShift();
      }
    }
    this.drawGates(-1, true);
    this.drawHoles(true);
    this.drawPosts(true, exited);
    this.updateHud();
    if (this.session.won) {
      this.win();
      return;
    }
    this.checkStuck();
  }

  private undo() {
    if (this.busy || this.overlay || !this.session.moves) return;
    this.session.undo();
    sfx.undo();
    haptic.light();
    this.clearHint();
    this.hideToast();
    this.syncViews(true);
    this.drawGates();
    this.drawHoles();
    this.drawPosts(true);
    this.updateHud();
  }

  private restart() {
    if (this.busy) return;
    this.overlay?.destroy();
    this.overlay = null;
    this.session.restart();
    this.session.usedHint = this.hintVisitUsed;
    this.clearHint();
    this.hideToast();
    this.syncViews(true);
    this.drawGates();
    this.drawHoles();
    this.drawPosts(true);
    this.updateHud();
  }

  /**
   * Bring the posts in line with the state. A post under a block stays flush;
   * if it is meant to be up it springs up once the block has moved off. With
   * `animate` they slide (all together after an exit).
   */
  private drawPosts(animate = false, exited = false) {
    const posts = this.level.posts;
    if (!posts?.length) return;
    const s = this.session.state;
    const occ = fillOccupancy(this.session.c, s);
    this.postMarksG.clear();
    const goal = posts.map(([x, y, phase]) => {
      const up = postUp(s, phase);
      const under = occ[y * this.level.w + x] > 0;
      if (under) drawPostMark(this.postMarksG, x, y, up, this.cs);
      return up && !under ? 1 : 0;
    });
    const changed = goal.some((t, k) => t !== this.postGoal[k]);
    const rising = goal.some((t, k) => t > (this.postGoal[k] ?? 0));
    this.postGoal = goal;
    const paint = () => {
      this.postsG.clear();
      // top row first: a standing post is drawn a little up into its cell
      posts
        .map((p, k) => [p, k] as const)
        .sort((a, b) => a[0][1] - b[0][1])
        .forEach(([[x, y], k]) => drawPost(this.postsG, x, y, this.postLift[k], this.cs));
    };
    this.postTween?.remove();
    this.postTween = null;
    if (!animate || !changed) {
      this.postLift = goal.slice();
      paint();
      return;
    }
    if (exited) sfx.posts();
    else if (rising) sfx.postPop();
    haptic.light();
    const from = this.postLift.slice();
    const t = { k: 0 };
    this.postTween = this.tweens.add({
      targets: t,
      k: 1,
      duration: 200,
      ease: 'Back.easeOut',
      onUpdate: () => {
        this.postLift = goal.map((to, k) => Math.max(0, Math.min(1.12, from[k] + (to - from[k]) * t.k)));
        paint();
      },
      onComplete: () => {
        this.postLift = goal.slice();
        paint();
      },
    });
  }

  /**
   * Draw collapsed cracks as holes. With `animate`, cracks that just gave way
   * crumble in (debris, sound, buzz).
   */
  private drawHoles(animate = false) {
    const c = this.session.c;
    if (!c.hasCracks) return;
    const mask = this.session.state.crumbled;
    const fresh = mask & ~this.shownCrumbled;
    this.shownCrumbled = mask;
    this.holesG.clear();
    const W = this.level.w;
    const cs = this.cs;
    for (let k = 0; k < c.crackCells.length; k++) {
      if (!((mask >>> k) & 1)) continue;
      const x = c.crackCells[k] % W;
      const y = Math.floor(c.crackCells[k] / W);
      drawHole(this.holesG, x, y, cs);
      if (!(animate && (fresh >>> k) & 1)) continue;
      // chunks of floor tumbling into the hole
      const cx = this.ox + (x + 0.5) * cs;
      const cy = this.oy + (y + 0.5) * cs;
      for (let i = 0; i < 9; i++) {
        const g = this.add.graphics().setDepth(5);
        const s = cs * (0.1 + Math.random() * 0.12);
        g.fillStyle(i % 3 ? UI.floorAlt : UI.floorLine, 1);
        g.fillRect(-s / 2, -s / 2, s, s);
        const a = Math.random() * Math.PI * 2;
        const r = cs * (0.15 + Math.random() * 0.3);
        g.setPosition(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
        this.tweens.add({
          targets: g,
          x: cx + (Math.random() - 0.5) * cs * 0.2,
          y: cy + (Math.random() - 0.5) * cs * 0.2,
          scale: 0.1,
          angle: (Math.random() - 0.5) * 240,
          alpha: 0.2,
          duration: 380 + Math.random() * 160,
          ease: 'Quad.easeIn',
          onComplete: () => g.destroy(),
        });
      }
    }
    if (animate && fresh) {
      sfx.crumble();
      haptic.medium();
      this.cameras.main.shake(120, 0.003);
    }
  }

  /** Bring every view in line with the session state. */
  private syncViews(animate: boolean) {
    const s = this.session.state;
    this.views.forEach((v, i) => {
      const a = s.pos[i];
      this.tweens.killTweensOf(v.c);
      if (a < 0) {
        v.c.setVisible(false);
        v.alive = false;
        return;
      }
      const [x, y] = this.anchorCentre(i, a);
      const needRedraw = v.layer !== s.layer[i] || v.paint !== s.paint[i] || v.iceShown !== iceLeft(this.session.c, s, i) || v.chargeShown !== chargeLeft(this.session.c, s, i);
      if (needRedraw) this.redrawView(i);
      if (!v.alive || !v.c.visible) {
        v.c.setPosition(x, y).setVisible(true).setDepth(10);
        v.alive = true;
        v.anchor = a;
        if (animate) {
          v.c.setAlpha(0).setScale(0.6);
          this.tweens.add({ targets: v.c, alpha: 1, scale: 1, duration: 200, ease: 'Back.easeOut' });
        } else v.c.setAlpha(1).setScale(1);
        return;
      }
      v.c.setAlpha(1).setDepth(10);
      if (v.anchor !== a || v.c.x !== x || v.c.y !== y) {
        v.anchor = a;
        if (animate) this.tweens.add({ targets: v.c, x, y, scale: 1, duration: 160, ease: 'Quad.easeOut' });
        else v.c.setPosition(x, y).setScale(1);
      } else v.c.setScale(1);
    });
  }

  // ------------------------------------------------------------------ hints & stuck

  private cacheSolution(from: State, moves: IMove[]) {
    // remember the remaining plan at every state along it
    const c = this.session.c;
    let s = from;
    for (let k = 0; k < moves.length; k++) {
      this.hintCache.set(stateKey(c, s), moves.slice(k));
      s = applyMove(c, s, moves[k]);
    }
  }

  private async solveCurrent(): Promise<IMove[] | null | 'unknown'> {
    // carrying on the last drag of a battery block is free, which can save a position that is lost otherwise
    const free = this.session.freeBlock;
    const res = await this.solveState(this.session.state, free, free < 0 ? null : this.session.stateFor(free));
    if (res !== null || free < 0) return res;
    // so can dragging it back home, which gives the charge back
    const home = this.session.cancelMove();
    if (!home) return null;
    const back = await this.solveState(this.session.history[this.session.history.length - 1].before, -1, null);
    return Array.isArray(back) ? [home, ...back] : back;
  }

  /** Solve from s; `free` is a battery block whose drag can be carried on, seen from state `carry` (see Session.stateFor). */
  private async solveState(s: State, free: number, carry: State | null): Promise<IMove[] | null | 'unknown'> {
    const c = this.session.c;
    const plain = stateKey(c, s);
    const key = free < 0 ? plain : `${plain}|${free}`;
    const cached = this.hintCache.get(key) ?? this.hintCache.get(plain);
    if (cached) return cached;
    const r = await solveFrom(this.level.id, this.level, s, free);
    if (r.solvable === null) return 'unknown';
    if (!r.solvable) return null;
    if (carry && r.moves[0]?.b === free) {
      this.hintCache.set(key, r.moves);
      this.cacheSolution(applyMove(c, carry, r.moves[0]), r.moves.slice(1));
    } else this.cacheSolution(s, r.moves);
    return r.moves;
  }

  /**
   * Dead ends only exist with shifting gates, pressure plates, closing gates, posts,
   * cracked floor (holes cut you off), tinted floor (a peeled core can be
   * shut out), paint pots, arrow floor (no way back) or batteries (they run
   * out): otherwise every reposition can be walked back, exits only free
   * space, melt ice and open padlocks, and a peel's landing spot is reachable
   * from where the block started, so a solvable level stays solvable whatever you do.
   */
  private async checkStuck() {
    const token = ++this.stuckToken;
    if (!this.session.c.mayDeadEnd) return;
    const res = await this.solveCurrent();
    if (token !== this.stuckToken || this.session.won) return;
    if (res === null) {
      sfx.stuck();
      haptic.warn();
      this.showToast('No way out from here. Undo a few moves.', 0);
      this.tweens.add({ targets: this.undoBtn, scale: 1.08, duration: 260, yoyo: true, repeat: 3 });
    }
  }

  private async hint() {
    if (this.busy || this.overlay || this.session.won) return;
    this.hintBtn.redraw({ sub: 'thinking…' });
    const res = await this.solveCurrent();
    this.hintVisitUsed = true;
    this.session.usedHint = true;
    this.updateHud();
    if (res === 'unknown') {
      this.showToast('Too tangled to see from here. Try undoing a little.', 2200);
      return;
    }
    if (res === null) {
      sfx.stuck();
      this.showToast('No way out from here. Undo a few moves.', 0);
      return;
    }
    sfx.hint();
    this.showHint(res[0]);
  }

  private showHint(m: IMove) {
    const g = this.hintG;
    g.clear();
    const c = this.session.c;
    const s = this.session.state;
    const b = c.blocks[m.b];
    const cs = this.cs;
    const W = this.level.w;
    const from = s.pos[m.b];
    const fx = (from % W) * cs;
    const fy = Math.floor(from / W) * cs;
    const tx = (m.a % W) * cs;
    const ty = Math.floor(m.a / W) * cs;
    const col = COLORS[blockColor(c, s, m.b)];
    // glow on the block to move
    g.fillStyle(0xffffff, 0.35);
    fillUnion(g, b.def.cells, cs, -cs * 0.04, cs * 0.24, fx, fy);
    // ghost at the destination
    if (m.a !== from) {
      g.fillStyle(col.light, 0.45);
      fillUnion(g, b.def.cells, cs, cs * 0.08, cs * 0.2, tx, ty);
    }
    // route along the drag path, then out of the gate
    const path = dragPath(c, s, m.b, m.a) ?? [from, m.a];
    const pts = path.map((a) => [((a % W) + b.bw / 2) * cs, (Math.floor(a / W) + b.bh / 2) * cs]);
    if (m.g >= 0) {
      const [dx, dy] = DIR[this.level.gates[m.g].side];
      const last = pts[pts.length - 1];
      pts.push([last[0] + dx * ((dx ? b.bw : b.bh) / 2 + 0.9) * cs, last[1] + dy * ((dy ? b.bh : b.bw) / 2 + 0.9) * cs]);
    }
    g.lineStyle(cs * 0.09, 0xffffff, 0.9);
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    for (const p of pts.slice(1)) g.lineTo(p[0], p[1]);
    g.strokePath();
    if (pts.length >= 2) {
      const [ax, ay] = pts[pts.length - 1];
      const [bx, by] = pts[pts.length - 2];
      const ang = Math.atan2(ay - by, ax - bx);
      const L = cs * 0.28;
      g.fillStyle(0xffffff, 0.95);
      g.fillTriangle(
        ax + Math.cos(ang) * L * 0.4,
        ay + Math.sin(ang) * L * 0.4,
        ax + Math.cos(ang + 2.5) * L,
        ay + Math.sin(ang + 2.5) * L,
        ax + Math.cos(ang - 2.5) * L,
        ay + Math.sin(ang - 2.5) * L,
      );
    }
    g.setAlpha(0);
    this.tweens.add({ targets: g, alpha: 1, duration: 200 });
    this.tweens.add({ targets: g, alpha: 0.55, duration: 600, yoyo: true, repeat: -1, delay: 200 });
  }

  private clearHint() {
    this.tweens.killTweensOf(this.hintG);
    this.hintG.clear();
  }

  // ------------------------------------------------------------------ feedback

  private showToast(msg: string, ms: number) {
    this.hideToast();
    const L = this.L;
    const u = L.u;
    // just above the Undo/Hint bar, clear of the board and the gates' colour dots
    const c = this.add.container(L.x + L.w / 2, L.y + L.h - 92 * u - 34 * u).setDepth(60);
    const t = text(this, 0, 0, msg, 15 * u, UI.text, { wrap: L.w - 60 * u });
    const w = Math.min(L.w - 24 * u, t.width + 32 * u);
    const h = t.height + 18 * u;
    const g = this.add.graphics();
    g.fillStyle(0x000000, 0.45);
    g.fillRoundedRect(-w / 2, -h / 2 + 3 * u, w, h, 12 * u);
    g.fillStyle(0x3b2a55, 1);
    g.fillRoundedRect(-w / 2, -h / 2, w, h, 12 * u);
    c.add([g, t]);
    c.setAlpha(0);
    this.tweens.add({ targets: c, alpha: 1, duration: 160 });
    this.toast = c;
    if (ms) this.time.delayedCall(ms, () => this.toast === c && this.hideToast());
  }

  private hideToast() {
    if (!this.toast) return;
    const c = this.toast;
    this.toast = null;
    this.tweens.add({ targets: c, alpha: 0, duration: 150, onComplete: () => c.destroy() });
  }

  private burst(x: number, y: number, color: number, side: Side) {
    const col = COLORS[color];
    const [dx, dy] = DIR[side];
    for (let k = 0; k < 14; k++) {
      const g = this.add.graphics().setDepth(40);
      const s = this.cs * (0.05 + Math.random() * 0.07);
      g.fillStyle(k % 3 ? col.base : col.light, 1);
      g.fillRoundedRect(-s / 2, -s / 2, s, s, s * 0.3);
      g.setPosition(x, y);
      const spread = (Math.random() - 0.5) * 2;
      const dist = this.cs * (0.6 + Math.random() * 0.9);
      this.tweens.add({
        targets: g,
        x: x + (dx * 1 + (dy ? spread : 0) * 0.8) * dist,
        y: y + (dy * 1 + (dx ? spread : 0) * 0.8) * dist,
        angle: Math.random() * 360,
        alpha: 0,
        duration: 380 + Math.random() * 200,
        ease: 'Quad.easeOut',
        onComplete: () => g.destroy(),
      });
    }
  }

  private shards(x: number, y: number) {
    for (let k = 0; k < 12; k++) {
      const g = this.add.graphics().setDepth(40);
      const s = this.cs * (0.06 + Math.random() * 0.08);
      g.fillStyle(0xffffff, 0.9);
      g.fillTriangle(0, -s, s * 0.6, s * 0.5, -s * 0.6, s * 0.5);
      g.setPosition(x, y);
      const a = Math.random() * Math.PI * 2;
      const d = this.cs * (0.4 + Math.random() * 0.7);
      this.tweens.add({
        targets: g,
        x: x + Math.cos(a) * d,
        y: y + Math.sin(a) * d,
        angle: Math.random() * 360,
        alpha: 0,
        duration: 450,
        ease: 'Quad.easeOut',
        onComplete: () => g.destroy(),
      });
    }
  }

  // ------------------------------------------------------------------ overlays

  private tipFor(): string | undefined {
    if (this.level.tip) return this.level.tip;
    return LEVELS.find((l) => l.set === this.level.set && l.tip)?.tip;
  }

  private showTip() {
    if (this.overlay) return;
    const L = this.L;
    const u = L.u;
    const w = Math.min(L.w - 32 * u, 380 * u);
    const tipText = this.tipFor()!;
    const probe = text(this, 0, 0, tipText, 16 * u, UI.text, { wrap: w - 48 * u, bold: false });
    const h = probe.height + 190 * u;
    probe.destroy();
    const m = modal(this, L, w, h);
    const p = panelOf(m);
    p.add(text(this, 0, -h / 2 + 34 * u, `New: ${SETS[this.level.set - 1].name}`, 20 * u, UI.accent));
    const ex = this.add.graphics();
    const demoCs = 40 * u;
    // the set's emblem, as on the set overview (every set has one)
    const dw = drawSetEmblem(ex, this.level.set, demoCs);
    ex.setPosition(-dw / 2, -h / 2 + 62 * u);
    p.add(ex);
    if (this.level.set === 4) p.add(text(this, 0, -h / 2 + 62 * u + demoCs / 2, '2', demoCs * 0.42, 0x1d4f7a));
    p.add(text(this, 0, -h / 2 + 120 * u, tipText, 16 * u, UI.text, { wrap: w - 48 * u, bold: false, origin: [0.5, 0] }));
    p.add(
      button(this, 0, h / 2 - 40 * u, 160 * u, 50 * u, { label: 'Got it', fill: 0x2f9e6b, fillLight: 0x46c48a }, () => {
        const sv = save();
        if (!sv.tipsSeen.includes(this.level.id)) sv.tipsSeen.push(this.level.id);
        persist();
        m.destroy();
        this.overlay = null;
      }),
    );
    this.overlay = m;
  }

  private win() {
    const s = this.session;
    const stars = s.stars();
    recordClear(this.level.id, stars, s.moves);
    sfx.win();
    haptic.success();
    this.confetti();
    this.time.delayedCall(550, () => this.showWin(stars));
  }

  private showWin(stars: number) {
    const L = this.L;
    const u = L.u;
    const s = this.session;
    const w = Math.min(L.w - 32 * u, 360 * u);
    const h = 330 * u;
    const m = modal(this, L, w, h);
    this.overlay = m;
    const p = panelOf(m);
    p.add(text(this, 0, -h / 2 + 40 * u, 'Box cleared!', 26 * u, UI.text));
    const sg = this.add.graphics();
    p.add(sg);
    const r = 26 * u;
    for (let k = 0; k < 3; k++) {
      const one = this.add.graphics();
      drawStar(one, 0, 0, r, k < stars);
      one.setPosition((k - 1) * r * 2.6, -h / 2 + 104 * u - (k === 1 ? 10 * u : 0));
      one.setScale(0);
      p.add(one);
      this.tweens.add({
        targets: one,
        scale: 1,
        duration: 320,
        delay: 250 + k * 180,
        ease: 'Back.easeOut',
        onStart: () => k < stars && sfx.star(k),
      });
    }
    const par = s.level.par;
    let msg: string;
    if (stars === 3)
      msg = s.moves < par ? 'Better than par! How?!' : s.moves === par ? 'Perfect: matched par.' : `Three stars! Par is ${par}, if you can find it.`;
    else if (s.moves > par) msg = `Par is ${par}. Can you find a shorter way?`;
    else msg = 'Par matched, but help was used. Try it clean!';
    p.add(text(this, 0, -h / 2 + 158 * u, `${s.moves} moves · par ${par}`, 18 * u, UI.textDim));
    p.add(text(this, 0, -h / 2 + 190 * u, msg, 15 * u, UI.text, { wrap: w - 40 * u, bold: false }));
    const bw = (w - 64 * u) / 3;
    const by = h / 2 - 48 * u;
    p.add(button(this, -bw - 12 * u, by, bw, 54 * u, { icon: 'grid' }, () => this.scene.start('levels', { set: this.level.set })));
    p.add(button(this, 0, by, bw, 54 * u, { icon: 'restart' }, () => this.restart()));
    const next = nextLevel(this.level);
    if (next)
      p.add(
        button(this, bw + 12 * u, by, bw, 54 * u, { icon: 'next', fill: 0x2f9e6b, fillLight: 0x46c48a }, () =>
          this.scene.start('play', { id: next.id }),
        ),
      );
  }

  private confetti() {
    const L = this.L;
    for (let k = 0; k < 60; k++) {
      const g = this.add.graphics().setDepth(90);
      const col = COLORS[k % COLORS.length];
      const s = (6 + Math.random() * 8) * L.u;
      g.fillStyle(col.base, 1);
      g.fillRect(-s / 2, -s / 4, s, s / 2);
      const x = L.x + Math.random() * L.w;
      g.setPosition(x, L.y - 20 * L.u - Math.random() * 200 * L.u);
      this.tweens.add({
        targets: g,
        y: L.y + L.h + 40 * L.u,
        x: x + (Math.random() - 0.5) * 120 * L.u,
        angle: Math.random() * 720 - 360,
        duration: 1600 + Math.random() * 1200,
        ease: 'Sine.easeIn',
        onComplete: () => g.destroy(),
      });
    }
  }

  // ------------------------------------------------------------------ test hook

  private testApi() {
    return {
      /** Board geometry in CSS pixels. */
      info: () => {
        const dpr = this.L.dpr;
        return {
          index: this.level.index,
          id: this.level.id,
          w: this.level.w,
          h: this.level.h,
          cs: this.cs / dpr,
          ox: this.ox / dpr,
          oy: this.oy / dpr,
          moves: this.session.moves,
          won: this.session.won,
          busy: this.busy > 0,
          overlay: !!this.overlay,
          pos: Array.from(this.session.state.pos),
          layer: Array.from(this.session.state.layer),
          paint: Array.from(this.session.state.paint),
          posts: this.postGoal.slice(),
          used: Array.from(this.session.state.used),
          stars: starsFor(this.session.moves, this.level.par, this.session.usedUndo, this.session.usedHint),
          usedUndo: this.session.usedUndo,
          usedHint: this.session.usedHint,
          toast: this.toast ? ((this.toast.list[1] as Phaser.GameObjects.Text)?.text ?? '') : '',
          hintShown: this.hintG.commandBuffer.length > 0,
          buttons: {
            undo: [this.undoBtn.x / dpr, this.undoBtn.y / dpr, this.undoBtn.width / dpr, this.undoBtn.height / dpr],
            hint: [this.hintBtn.x / dpr, this.hintBtn.y / dpr, this.hintBtn.width / dpr, this.hintBtn.height / dpr],
          },
        };
      },
      /** Drag path (anchors) for a move from the current state. */
      path: (b: number, a: number) => dragPath(this.session.c, this.session.state, b, a),
      blockCells: (b: number) => this.session.c.blocks[b].def.cells,
      closeOverlay: () => {
        this.tipTimer?.remove();
        this.overlay?.destroy();
        this.overlay = null;
      },
      gateColor: (g: number) => gateColor(this.session.c, this.session.state, g),
    };
  }
}
