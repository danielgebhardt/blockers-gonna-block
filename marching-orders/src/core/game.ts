/**
 * The live game: squads march round the trail in lock-step, one station per
 * step. Pure and deterministic, so the UI, the tests and the e2e runner all
 * drive exactly the same rules.
 *
 * Rules
 * - Tap the front squad of a tunnel, or a resting squad, to send it out. It
 *   joins the queue at the anthill door and steps onto the trail when the
 *   ant ahead is at least GAP stations along.
 * - At every station a squad looks in along that row or column. If the first
 *   crumb it sees is its own colour (and it still has room), it takes it.
 * - A squad that has carried all its crumbs goes home for good.
 * - A squad that finishes a lap still hungry needs a free resting chamber. A
 *   resting squad gives up its chamber as soon as it is tapped. No free
 *   chamber means a traffic jam, and the level is lost (unless rescued).
 * - The level is won when the plate is empty.
 */
import { EMPTY, type Geometry, firstVisible, geometry, lap, parseArt } from './board';
import type { LevelDef, Squad } from './types';

export const GAP = 3;

export interface Runner {
  id: number;
  c: number;
  n: number;
  /** Crumbs it set out with on this lap (for the pitch of the pick-up sound). */
  start: number;
  /** Station index; -1 while queued at the door. */
  pos: number;
  /** Steps still needed to walk to the door before it can step out. */
  walk: number;
  from: 'tunnel' | 'rest';
}

export type GameEvent =
  | { t: 'enter'; id: number }
  | { t: 'take'; id: number; cell: number; c: number; station: number; left: number; k: number }
  | { t: 'home'; id: number; station: number }
  | { t: 'rest'; id: number; slot: number }
  | { t: 'jam'; id: number }
  | { t: 'stuck' }
  | { t: 'won' };

export type Status = 'play' | 'jam' | 'won';

export class Game {
  readonly g: Geometry;
  readonly cells: Int8Array;
  readonly tunnels: Squad[][];
  slots: (Runner | null)[];
  trail: Runner[] = [];
  queue: Runner[] = [];
  status: Status = 'play';
  taps = 0;
  rescues = 0;
  /** The squad that came home to a full anthill. */
  jammed: Runner | null = null;
  private nextId = 1;
  private left: number;

  /**
   * walkSteps: how many steps a tapped squad takes to reach the door (0 in
   * tests; the UI uses a few so the walk can be animated).
   */
  constructor(
    readonly level: LevelDef,
    readonly walkSteps = 0,
  ) {
    const { w, h, cells } = parseArt(level.art);
    this.g = geometry(w, h);
    this.cells = cells;
    this.left = cells.reduce((a, c) => a + (c !== EMPTY ? 1 : 0), 0);
    this.tunnels = level.columns.map((col) => col.map((s) => ({ ...s })));
    this.slots = Array.from({ length: level.slots }, () => null);
  }

  get crumbsLeft() {
    return this.left;
  }

  get busy() {
    return this.trail.length > 0 || this.queue.length > 0;
  }

  canSendTunnel(i: number) {
    return this.status === 'play' && (this.tunnels[i]?.length ?? 0) > 0;
  }

  sendTunnel(i: number): Runner | null {
    if (!this.canSendTunnel(i)) return null;
    const s = this.tunnels[i].shift()!;
    if (this.tunnels[i][0]) this.tunnels[i][0].hidden = false;
    const r: Runner = { id: this.nextId++, c: s.c, n: s.n, start: s.n, pos: -1, walk: this.walkSteps, from: 'tunnel' };
    this.queue.push(r);
    this.taps++;
    return r;
  }

  sendRest(slot: number): Runner | null {
    const r = this.slots[slot];
    if (this.status !== 'play' || !r) return null;
    this.slots[slot] = null;
    r.pos = -1;
    r.walk = this.walkSteps;
    r.start = r.n;
    r.from = 'rest';
    this.queue.push(r);
    this.taps++;
    return r;
  }

  /** Advance every squad one station. */
  step(): GameEvent[] {
    const ev: GameEvent[] = [];
    if (this.status !== 'play') return ev;
    const L = this.g.stations.length;
    // front-most first, so a squad ahead gets first pick
    this.trail.sort((a, b) => b.pos - a.pos);
    for (const r of [...this.trail]) {
      r.pos++;
      if (r.pos >= L) {
        this.trail.splice(this.trail.indexOf(r), 1);
        const slot = this.slots.indexOf(null);
        if (slot < 0) {
          this.status = 'jam';
          this.jammed = r;
          ev.push({ t: 'jam', id: r.id });
          return ev;
        }
        this.slots[slot] = r;
        ev.push({ t: 'rest', id: r.id, slot });
        continue;
      }
      this.act(r, ev);
    }
    for (const r of this.queue) if (r.walk > 0) r.walk--;
    if (this.queue.length && this.queue[0].walk === 0 && this.trail.every((r) => r.pos >= GAP)) {
      const r = this.queue.shift()!;
      r.pos = 0;
      this.trail.push(r);
      ev.push({ t: 'enter', id: r.id });
      this.act(r, ev);
    }
    if (this.left === 0) {
      this.status = 'won';
      ev.push({ t: 'won' });
    } else if (!this.busy && ev.length && this.isStuck()) {
      // a hint, not a loss: squads moving together can occasionally do what
      // no single squad can, so the player may keep trying
      ev.push({ t: 'stuck' });
    }
    return ev;
  }

  private act(r: Runner, ev: GameEvent[]) {
    const st = this.g.stations[r.pos];
    const i = firstVisible(this.cells, st);
    if (i < 0 || this.cells[i] !== r.c || r.n === 0) return;
    this.cells[i] = EMPTY;
    this.left--;
    r.n--;
    ev.push({ t: 'take', id: r.id, cell: i, c: r.c, station: r.pos, left: r.n, k: r.start - r.n - 1 });
    if (r.n === 0) {
      this.trail.splice(this.trail.indexOf(r), 1);
      ev.push({ t: 'home', id: r.id, station: r.pos });
    }
  }

  /**
   * Every chamber is full and nothing can help: no resting squad would take a
   * crumb on another lap, and every tunnel squad would come home hungry.
   */
  isStuck(): boolean {
    if (this.slots.includes(null)) return false;
    for (const r of this.slots) {
      if (r && lap(this.cells.slice(), this.g, r.c, r.n) < r.n) return false;
    }
    for (const t of this.tunnels) {
      const s = t[0];
      if (s && lap(this.cells.slice(), this.g, s.c, s.n) === 0) return false;
    }
    return true;
  }

  /** After a jam or at a dead end: dig one more chamber and carry on. */
  rescue() {
    if (this.status === 'won') return;
    this.slots.push(null);
    this.rescues++;
    if (this.jammed) {
      this.slots[this.slots.length - 1] = this.jammed;
      this.jammed = null;
    }
    this.status = 'play';
  }

  /** Run until nothing is moving (tests and the e2e runner). */
  settle(limit = 100000): GameEvent[] {
    const all: GameEvent[] = [];
    while (this.busy && this.status === 'play' && limit-- > 0) all.push(...this.step());
    return all;
  }
}

/** Stars: 3 at par, 2 within par + 2, else 1; each rescue costs one (min 1). */
export function stars(taps: number, par: number, rescues: number): number {
  const base = taps <= par ? 3 : taps <= par + 2 ? 2 : 1;
  return Math.max(1, base - rescues);
}
