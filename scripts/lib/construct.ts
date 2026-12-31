/**
 * Random construction and mutation of candidate puzzles. Nothing here judges
 * quality; that is evaluate.ts's job.
 */
import { compile } from '../../src/core/engine';
import { FAMILIES, family, type Cells } from '../../src/core/shapes';
import type { Rng } from '../../src/core/rng';
import type { Axis, BlockDef, GateDef, Puzzle, Side } from '../../src/core/types';

export interface Spec {
  index: number;
  w: number;
  h: number;
  colors: number;
  blocks: [number, number];
  /** Shape family weights. */
  shapes: Record<string, number>;
  /** Interior wall cells to scatter (count range). */
  walls?: [number, number];
  /** Void cells carved from the border/corners (count range). */
  voids?: [number, number];
  oneway?: [number, number];
  ice?: [number, number];
  layered?: [number, number];
  shifting?: [number, number];
  /** Padlocked gates. */
  locks?: [number, number];
  /** Pressure plates (each linked to at least one gate). */
  plates?: [number, number];
  /** Closing gates (shut for good after a number of exits). */
  closing?: [number, number];
  /** Tinted floor cells (only blocks of that colour may enter). */
  tints?: [number, number];
  /** Cracked floor cells (collapse once a resting block moves off). */
  cracks?: [number, number];
  /** Paint pot cells (a block that stops on one takes its colour). */
  paints?: [number, number];
  /** Blocks in a colour no gate has: they must be repainted to leave (needs paints). */
  orphans?: [number, number];
  /** Arrow floor cells (enter only in the arrow's direction). */
  flows?: [number, number];
  /** Blocks with a battery (a limited number of moves). */
  charged?: [number, number];
  /** Posts that swap between up and down on every exit. */
  posts?: [number, number];
  /** Extra gates beyond one per colour. */
  extraGates?: [number, number];
  maxGateLen?: number;
}

export const randInt = (rng: Rng, lo: number, hi: number) => lo + Math.floor(rng() * (hi - lo + 1));
export const pick = <T>(rng: Rng, a: T[]): T => a[Math.floor(rng() * a.length)];
export function shuffle<T>(rng: Rng, a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const clone = (p: Puzzle): Puzzle => JSON.parse(JSON.stringify(p));

function weighted(rng: Rng, w: Record<string, number>): string {
  const tot = Object.values(w).reduce((a, b) => a + b, 0);
  let r = rng() * tot;
  for (const [k, v] of Object.entries(w)) {
    r -= v;
    if (r < 0) return k;
  }
  return Object.keys(w)[0];
}

export function randomShape(rng: Rng, spec: Spec): Cells {
  return pick(rng, family(weighted(rng, spec.shapes)).variants);
}

export function occupancy(p: Puzzle, skip = -1): Set<string> {
  const s = new Set<string>();
  p.blocks.forEach((b, i) => {
    if (i === skip) return;
    for (const [dx, dy] of b.cells) s.add(`${b.x + dx},${b.y + dy}`);
  });
  return s;
}

const isFloor = (p: Puzzle, x: number, y: number) => x >= 0 && y >= 0 && x < p.w && y < p.h && p.grid[y][x] === '.';

export function fitsAt(p: Puzzle, cells: Cells, x: number, y: number, occ: Set<string>): boolean {
  return cells.every(([dx, dy]) => isFloor(p, x + dx, y + dy) && !occ.has(`${x + dx},${y + dy}`));
}

function setCell(p: Puzzle, x: number, y: number, ch: string) {
  p.grid[y] = p.grid[y].slice(0, x) + ch + p.grid[y].slice(x + 1);
}

const sideLen = (p: Puzzle, s: Side) => (s === 'N' || s === 'S' ? p.w : p.h);

/** Border cell inward of gate position k on side s. */
function borderCell(p: Puzzle, s: Side, k: number): [number, number] {
  if (s === 'N') return [k, 0];
  if (s === 'S') return [k, p.h - 1];
  if (s === 'W') return [0, k];
  return [p.w - 1, k];
}

export function gateOk(p: Puzzle, g: GateDef, others: GateDef[]): boolean {
  if (g.start < 0 || g.len < 1 || g.start + g.len > sideLen(p, g.side)) return false;
  for (let k = g.start; k < g.start + g.len; k++) {
    const [x, y] = borderCell(p, g.side, k);
    if (!isFloor(p, x, y)) return false;
  }
  for (const o of others) {
    if (o === g || o.side !== g.side) continue;
    // keep at least one wall cell between gates on the same side
    if (g.start <= o.start + o.len && o.start <= g.start + g.len) return false;
  }
  return true;
}

export function randomGate(rng: Rng, p: Puzzle, colors: number[], others: GateDef[], maxLen: number): GateDef | null {
  for (let t = 0; t < 60; t++) {
    const side = pick(rng, ['N', 'E', 'S', 'W'] as Side[]);
    const len = randInt(rng, 1, Math.min(maxLen, sideLen(p, side) - 1));
    const start = randInt(rng, 0, sideLen(p, side) - len);
    const g = { side, start, len, colors };
    if (gateOk(p, g, others)) return g;
  }
  return null;
}

function carveVoids(rng: Rng, p: Puzzle, n: number) {
  // bite cells from the border, growing from corners/edges so the box stays connected
  let made = 0;
  for (let t = 0; t < 200 && made < n; t++) {
    const onEdge = rng() < 0.5;
    let x: number, y: number;
    if (onEdge) {
      x = pick(rng, [0, p.w - 1]);
      y = randInt(rng, 0, p.h - 1);
      if (rng() < 0.5) [x, y] = [randInt(rng, 0, p.w - 1), pick(rng, [0, p.h - 1])];
    } else {
      // grow an existing void inward
      const voids: [number, number][] = [];
      for (let yy = 0; yy < p.h; yy++) for (let xx = 0; xx < p.w; xx++) if (p.grid[yy][xx] === ' ') voids.push([xx, yy]);
      if (!voids.length) continue;
      const [vx, vy] = pick(rng, voids);
      const [ox, oy] = pick(rng, [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]);
      x = vx + ox;
      y = vy + oy;
    }
    if (!isFloor(p, x, y)) continue;
    setCell(p, x, y, ' ');
    if (!connected(p)) {
      setCell(p, x, y, '.');
      continue;
    }
    made++;
  }
}

function addWalls(rng: Rng, p: Puzzle, n: number) {
  let made = 0;
  for (let t = 0; t < 200 && made < n; t++) {
    const x = randInt(rng, 0, p.w - 1);
    const y = randInt(rng, 0, p.h - 1);
    if (!isFloor(p, x, y)) continue;
    setCell(p, x, y, '#');
    if (!connected(p)) {
      setCell(p, x, y, '.');
      continue;
    }
    made++;
  }
}

export function connected(p: Puzzle): boolean {
  const cells: [number, number][] = [];
  for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) if (p.grid[y][x] === '.') cells.push([x, y]);
  if (!cells.length) return false;
  const seen = new Set([cells[0].join(',')]);
  const st = [cells[0]];
  while (st.length) {
    const [x, y] = st.pop()!;
    for (const [nx, ny] of [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ]) {
      const k = `${nx},${ny}`;
      if (!seen.has(k) && isFloor(p, nx, ny)) {
        seen.add(k);
        st.push([nx, ny]);
      }
    }
  }
  return seen.size === cells.length;
}

/** Colours a block of colour `color` could ever leave as: its own, or any paint pot's. */
export const reachableColors = (p: Puzzle, color: number) => [color, ...(p.paints ?? []).map((t) => t[2])];

/** Can a block of these cells/colour leave through some gate geometrically (after repainting, if pots exist)? */
export function hasFittingGate(p: Puzzle, cells: Cells, color: number, axis?: Axis): boolean {
  const bw = Math.max(...cells.map((c) => c[0])) + 1;
  const bh = Math.max(...cells.map((c) => c[1])) + 1;
  const cols = reachableColors(p, color);
  return p.gates.some((g) => {
    if (!g.colors.some((c) => cols.includes(c))) return false;
    const vertical = g.side === 'N' || g.side === 'S';
    if (vertical && axis === 'h') return false;
    if (!vertical && axis === 'v') return false;
    return g.len >= (vertical ? bw : bh);
  });
}

/**
 * Static feasibility: every colour layer of every block has a gate it could
 * ever leave through. One-way blocks never change their perpendicular
 * coordinate, so the gate must also lie on their line.
 */
export function staticOk(p: Puzzle): boolean {
  return p.blocks.every((b) => {
    const bw = Math.max(...b.cells.map((c) => c[0])) + 1;
    const bh = Math.max(...b.cells.map((c) => c[1])) + 1;
    return b.colors.every((col) =>
      p.gates.some((g) => {
        if (!g.colors.some((c) => reachableColors(p, col).includes(c))) return false;
        const vertical = g.side === 'N' || g.side === 'S';
        if (vertical) {
          if (b.axis === 'h' || g.len < bw) return false;
          if (b.axis === 'v') return b.x >= g.start && b.x + bw <= g.start + g.len;
          return true;
        }
        if (b.axis === 'v' || g.len < bh) return false;
        if (b.axis === 'h') return b.y >= g.start && b.y + bh <= g.start + g.len;
        return true;
      }),
    );
  });
}

export function placeBlock(rng: Rng, p: Puzzle, cells: Cells, color: number[]): BlockDef | null {
  const occ = occupancy(p);
  const spots: [number, number][] = [];
  for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) if (fitsAt(p, cells, x, y, occ)) spots.push([x, y]);
  if (!spots.length) return null;
  const [x, y] = pick(rng, spots);
  return { cells, x, y, colors: color };
}

/** Build a random candidate for a spec. */
export function construct(rng: Rng, spec: Spec, sparse = false): Puzzle {
  for (let attempt = 0; ; attempt++) {
    const p: Puzzle = {
      w: spec.w,
      h: spec.h,
      grid: Array.from({ length: spec.h }, () => '.'.repeat(spec.w)),
      blocks: [],
      gates: [],
    };
    if (spec.voids) carveVoids(rng, p, randInt(rng, ...spec.voids));
    if (spec.walls) addWalls(rng, p, randInt(rng, ...spec.walls));
    const colors = shuffle(rng, [0, 1, 2, 3, 4, 5]).slice(0, spec.colors);
    const maxLen = spec.maxGateLen ?? 3;
    let ok = true;
    for (const c of colors) {
      const g = randomGate(rng, p, [c], p.gates, maxLen);
      if (!g) ok = false;
      else p.gates.push(g);
    }
    const extra = spec.extraGates ? randInt(rng, ...spec.extraGates) : 0;
    for (let i = 0; i < extra; i++) {
      const g = randomGate(rng, p, [pick(rng, colors)], p.gates, maxLen);
      if (g) p.gates.push(g);
    }
    if (spec.shifting) {
      const n = randInt(rng, ...spec.shifting);
      shuffle(rng, p.gates.slice())
        .slice(0, n)
        .forEach((g) => {
          const cyc = randInt(rng, 2, Math.min(3, colors.length));
          const others = shuffle(rng, colors.filter((c) => c !== g.colors[0])).slice(0, cyc - 1);
          g.colors = [g.colors[0], ...others];
        });
    }
    if (!ok) continue;
    const nBlocks = sparse ? Math.max(4, spec.blocks[0] - randInt(rng, 2, 3)) : randInt(rng, ...spec.blocks);
    for (let i = 0; i < nBlocks * 4 && p.blocks.length < nBlocks; i++) {
      const cells = randomShape(rng, spec);
      const color = pick(rng, colors);
      if (!hasFittingGate(p, cells, color)) continue;
      const b = placeBlock(rng, p, cells, [color]);
      if (b) p.blocks.push(b);
    }
    if (p.blocks.length < (sparse ? 4 : spec.blocks[0])) continue;
    decorate(rng, p, spec, colors);
    normalisePlatesLocks(p);
    if (!staticOk(p) || !tintsOk(p) || !paintsOk(p) || !flowsOk(p) || !chargesOk(p)) continue;
    try {
      compile(p);
    } catch {
      continue;
    }
    return p;
  }
}

/** Add one-way / ice / layers per spec. */
export function decorate(rng: Rng, p: Puzzle, spec: Spec, colors: number[]) {
  const idx = shuffle(
    rng,
    p.blocks.map((_, i) => i),
  );
  let k = 0;
  const take = (r?: [number, number]) => {
    const n = r ? randInt(rng, ...r) : 0;
    const out = idx.slice(k, k + n);
    k += n;
    return out;
  };
  for (const i of take(spec.oneway)) {
    const b = p.blocks[i];
    const first: Axis = rng() < 0.5 ? 'h' : 'v';
    for (const axis of [first, first === 'h' ? 'v' : 'h'] as Axis[]) {
      b.axis = axis;
      if (staticOk(p)) break;
      delete b.axis;
    }
  }
  for (const i of take(spec.ice)) p.blocks[i].ice = randInt(rng, 1, Math.max(1, Math.min(4, p.blocks.length - 2)));
  for (const i of take(spec.layered)) {
    const b = p.blocks[i];
    const shells = colors.filter((c) => c !== b.colors[0] && hasFittingGate(p, b.cells, c, b.axis));
    if (shells.length) {
      b.colors = [pick(rng, shells), b.colors[0]];
      if (!staticOk(p)) b.colors = [b.colors[1]];
    }
  }
  for (const i of take(spec.charged)) p.blocks[i].charge = randomCharge(rng, p.blocks[i]);
  if (spec.locks) {
    const n = randInt(rng, ...spec.locks);
    for (const g of shuffle(rng, p.gates.slice()).slice(0, n)) addLock(rng, p, g);
  }
  if (spec.plates) {
    const n = randInt(rng, ...spec.plates);
    for (let k = 0; k < n; k++) addPlate(rng, p);
  }
  if (spec.closing) {
    const n = randInt(rng, ...spec.closing);
    for (const g of shuffle(rng, p.gates.filter((x) => x.close === undefined)).slice(0, n)) addClose(rng, p, g);
  }
  if (spec.tints) {
    const n = randInt(rng, ...spec.tints);
    for (let t = 0; t < 20 && (p.tints?.length ?? 0) < n; t++) addTint(rng, p, n - (p.tints?.length ?? 0));
  }
  if (spec.cracks) {
    const n = randInt(rng, ...spec.cracks);
    for (let t = 0; t < 20 && (p.cracks?.length ?? 0) < n; t++) addCrack(rng, p);
  }
  if (spec.paints) {
    const n = randInt(rng, ...spec.paints);
    for (let t = 0; t < 20 && (p.paints?.length ?? 0) < n; t++) addPaint(rng, p, n - (p.paints?.length ?? 0));
  }
  if (spec.posts) {
    const n = randInt(rng, ...spec.posts);
    for (let t = 0; t < 20 && (p.posts?.length ?? 0) < n; t++) addPost(rng, p);
  }
  if (spec.orphans && p.paints?.length) {
    const n = randInt(rng, ...spec.orphans);
    for (const i of shuffle(rng, p.blocks.map((_, k) => k)).slice(0, n)) orphan(rng, p, i);
  }
  if (spec.flows) {
    const n = randInt(rng, ...spec.flows);
    for (let t = 0; t < 20 && (p.flows?.length ?? 0) < n; t++) addFlow(rng, p, n - (p.flows?.length ?? 0));
  }
}

/** A battery that lets the block leave with 1-2 moves to spare (more hardly ever matters). */
export const randomCharge = (rng: Rng, b: BlockDef) => b.colors.length + randInt(rng, 1, 2);

/**
 * How many batteries have a move to spare, and how many only pay for leaving.
 * The second kind is just a block that can't be moved aside: the climber
 * drifts to it (less charge is always harder), but the obstacle is about
 * spending moves, so a level has at most one, and at least one with a spare.
 */
export const batteries = (p: Puzzle) => {
  const on = p.blocks.filter((b) => b.charge !== undefined);
  const spare = on.filter((b) => b.charge! > b.colors.length).length;
  return { spare, bare: on.length - spare };
};

/** Batteries can pay for every layer, and never share a block with ice (both draw a counter). */
export const chargesOk = (p: Puzzle) =>
  p.blocks.every((b) => b.charge === undefined || (b.charge >= b.colors.length && !b.ice)) && batteries(p).bare <= 1;

const key = (x: number, y: number) => `${x},${y}`;

/** Outer colour of the block covering each cell. */
function outerAt(p: Puzzle): Map<string, number> {
  const m = new Map<string, number>();
  for (const b of p.blocks) for (const [dx, dy] of b.cells) m.set(key(b.x + dx, b.y + dy), b.colors[0]);
  return m;
}

/** Can cell (x, y) take a tint of `col` (floor, not cracked or tinted, no block of another colour on it)? */
export function tintable(p: Puzzle, x: number, y: number, col: number, under = outerAt(p)): boolean {
  if (x < 0 || y < 0 || x >= p.w || y >= p.h || p.grid[y][x] !== '.') return false;
  if (p.tints?.some(([a, b]) => a === x && b === y)) return false;
  if (p.cracks?.some(([a, b]) => a === x && b === y)) return false;
  const o = under.get(key(x, y));
  return o === undefined || o === col;
}

/**
 * Tint a short strip (1..max(1, room) cells, at most 3) of floor in a colour
 * some gate uses.
 */
export function addTint(rng: Rng, p: Puzzle, room = 3): boolean {
  const cols = [...new Set(p.gates.flatMap((g) => g.colors))];
  if (!cols.length) return false;
  const col = pick(rng, cols);
  const under = outerAt(p);
  for (let t = 0; t < 30; t++) {
    let x = randInt(rng, 0, p.w - 1);
    let y = randInt(rng, 0, p.h - 1);
    if (!tintable(p, x, y, col, under)) continue;
    const len = randInt(rng, 1, Math.max(1, Math.min(3, room)));
    const [dx, dy] = rng() < 0.5 ? [1, 0] : [0, 1];
    p.tints = [...(p.tints ?? []), [x, y, col]];
    for (let k = 1; k < len; k++) {
      x += dx;
      y += dy;
      if (!tintable(p, x, y, col, under)) break;
      p.tints.push([x, y, col]);
    }
    return true;
  }
  return false;
}

/** Crack a random floor cell (not tinted, not a plate). Blocks may stand on it. */
export function addCrack(rng: Rng, p: Puzzle): boolean {
  for (let t = 0; t < 30; t++) {
    const x = randInt(rng, 0, p.w - 1);
    const y = randInt(rng, 0, p.h - 1);
    if (p.grid[y][x] !== '.') continue;
    if (p.cracks?.some(([a, b]) => a === x && b === y)) continue;
    if (p.tints?.some(([a, b]) => a === x && b === y)) continue;
    if (p.plates?.some(([a, b]) => a === x && b === y)) continue;
    p.cracks = [...(p.cracks ?? []), [x, y]];
    return true;
  }
  return false;
}

/** Can (x, y) take a post: floor with no other floor obstacle? A block may stand on it (holding it down). */
export function postable(p: Puzzle, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= p.w || y >= p.h || p.grid[y][x] !== '.') return false;
  const at = ([a, b]: number[]) => a === x && b === y;
  return !(p.tints?.some(at) || p.cracks?.some(at) || p.plates?.some(at) || p.paints?.some(at) || p.posts?.some(at));
}

/** Put a post, in a random phase, on a random cell. */
export function addPost(rng: Rng, p: Puzzle): boolean {
  for (let t = 0; t < 30; t++) {
    const x = randInt(rng, 0, p.w - 1);
    const y = randInt(rng, 0, p.h - 1);
    if (!postable(p, x, y)) continue;
    p.posts = [...(p.posts ?? []), [x, y, rng() < 0.5 ? 0 : 1]];
    return true;
  }
  return false;
}

/** Is (x, y) free floor for a pot: floor, no tint, crack, plate or pot, no block on it? */
export function paintable(p: Puzzle, x: number, y: number, under = outerAt(p)): boolean {
  if (x < 0 || y < 0 || x >= p.w || y >= p.h || p.grid[y][x] !== '.') return false;
  const at = ([a, b]: number[]) => a === x && b === y;
  if (p.tints?.some(at) || p.cracks?.some(at) || p.plates?.some(at) || p.paints?.some(at)) return false;
  return !p.flows?.some(at as never) && !under.has(key(x, y));
}

/** Free floor for an arrow: the same rule as for a pot (plain floor, no block starting on it). */
export const flowable = paintable;

/** Lay an arrow (1..min(2, room) cells in a row, pointing the same way) on free floor. */
export function addFlow(rng: Rng, p: Puzzle, room = 2): boolean {
  const under = outerAt(p);
  for (let t = 0; t < 30; t++) {
    let x = randInt(rng, 0, p.w - 1);
    let y = randInt(rng, 0, p.h - 1);
    if (!flowable(p, x, y, under)) continue;
    const dir = pick(rng, ['N', 'E', 'S', 'W'] as Side[]);
    const flows: [number, number, Side][] = [...(p.flows ?? []), [x, y, dir]];
    p.flows = flows;
    const len = randInt(rng, 1, Math.max(1, Math.min(2, room)));
    const [dx, dy] = rng() < 0.5 ? [1, 0] : [0, 1];
    for (let k = 1; k < len; k++) {
      x += dx;
      y += dy;
      if (!flowable(p, x, y, under)) break;
      flows.push([x, y, dir]);
    }
    return true;
  }
  return false;
}

/** No block starts on an arrow. */
export function flowsOk(p: Puzzle): boolean {
  if (!p.flows?.length) return true;
  const under = outerAt(p);
  return p.flows.every(([x, y]) => !under.has(key(x, y)));
}

/**
 * Put a paint pot (1..min(2, room) cells in a line) in a colour some gate
 * uses, on free floor. Pots of different colours must not be coverable by one
 * block at once: compile() rejects that, so callers check paintsOk.
 */
export function addPaint(rng: Rng, p: Puzzle, room = 2, col?: number): boolean {
  const cols = [...new Set(p.gates.flatMap((g) => g.colors))];
  if (!cols.length) return false;
  const colour = col ?? pick(rng, cols);
  const under = outerAt(p);
  for (let t = 0; t < 30; t++) {
    let x = randInt(rng, 0, p.w - 1);
    let y = randInt(rng, 0, p.h - 1);
    if (!paintable(p, x, y, under)) continue;
    const pots: [number, number, number][] = [...(p.paints ?? []), [x, y, colour]];
    p.paints = pots;
    const len = randInt(rng, 1, Math.max(1, Math.min(2, room)));
    const [dx, dy] = rng() < 0.5 ? [1, 0] : [0, 1];
    for (let k = 1; k < len; k++) {
      x += dx;
      y += dy;
      if (!paintable(p, x, y, under)) break;
      pots.push([x, y, colour]);
    }
    return true;
  }
  return false;
}

/** Colours a block may be given beyond the gate colours: those of blocks already orphaned. */
export const orphanColors = (p: Puzzle) => {
  const gate = new Set(p.gates.flatMap((g) => g.colors));
  return [...new Set(p.blocks.map((b) => b.colors[0]).filter((c) => !gate.has(c)))];
};

/**
 * Recolour block i (plain blocks only) to a colour no gate has, so it must be
 * repainted to leave: the colour other orphans use, else a fresh one.
 */
export function orphan(rng: Rng, p: Puzzle, i: number): boolean {
  const b = p.blocks[i];
  if (b.colors.length > 1 || !p.paints?.length) return false;
  const gate = new Set(p.gates.flatMap((g) => g.colors));
  const have = orphanColors(p);
  const fresh = [0, 1, 2, 3, 4, 5].filter((c) => !gate.has(c));
  if (!have.length && !fresh.length) return false;
  const col = have.length ? pick(rng, have) : pick(rng, fresh);
  const old = b.colors[0];
  b.colors = [col];
  if (!hasFittingGate(p, b.cells, col, b.axis)) {
    b.colors = [old];
    return false;
  }
  return true;
}

/** Blocks whose colour no gate has (they need a repaint). */
export const orphanCount = (p: Puzzle) => {
  const gate = new Set(p.gates.flatMap((g) => g.colors));
  return p.blocks.filter((b) => !gate.has(b.colors[0])).length;
};

/** Paint pots are legal: no block starts on one, no block can cover two colours (compile checks). */
export function paintsOk(p: Puzzle): boolean {
  if (!p.paints?.length) return true;
  try {
    compile(p);
    return true;
  } catch {
    return false;
  }
}

/** No block starts on floor tinted another colour. */
export function tintsOk(p: Puzzle): boolean {
  if (!p.tints?.length) return true;
  const under = outerAt(p);
  return p.tints.every(([x, y, c]) => {
    const o = under.get(key(x, y));
    return o === undefined || o === c;
  });
}

/**
 * Make gate g a closing gate. It shuts after 1 .. (blocks - 1) exits, kept
 * small: a gate that outlasts most of the level hardly matters.
 */
export function addClose(rng: Rng, p: Puzzle, g: GateDef): boolean {
  const hi = Math.max(1, Math.min(4, p.blocks.length - 1));
  g.close = randInt(rng, 1, hi);
  return true;
}

/** Final colours of the blocks (what can open a padlock). */
export const finalColors = (p: Puzzle) => [...new Set(p.blocks.map((b) => b.colors[b.colors.length - 1]))];

/** Put a padlock on gate g, keyed to some block's final colour (preferably not the gate's own). */
export function addLock(rng: Rng, p: Puzzle, g: GateDef): boolean {
  const keys = finalColors(p);
  const other = keys.filter((c) => !g.colors.includes(c));
  const pool = other.length ? other : keys;
  if (!pool.length) return false;
  g.lock = pick(rng, pool);
  return true;
}

/** Add a pressure plate on a random floor cell and bar a random gate with it. */
export function addPlate(rng: Rng, p: Puzzle): boolean {
  const free = p.gates.filter((g) => g.plate === undefined);
  if (!free.length) return false;
  const cells: [number, number][] = [];
  const taken = new Set((p.plates ?? []).map(([x, y]) => `${x},${y}`));
  for (let y = 0; y < p.h; y++)
    for (let x = 0; x < p.w; x++) if (p.grid[y][x] === '.' && !taken.has(`${x},${y}`)) cells.push([x, y]);
  if (!cells.length) return false;
  p.plates = [...(p.plates ?? []), pick(rng, cells)];
  pick(rng, free).plate = p.plates.length - 1;
  return true;
}

/**
 * Keep locks and plates consistent: drop padlocks no block can open, drop
 * plates no gate uses (re-indexing the rest), drop plates on non-floor cells.
 */
export function normalisePlatesLocks(p: Puzzle): Puzzle {
  const keys = new Set(finalColors(p));
  for (const g of p.gates) if (g.lock !== undefined && !keys.has(g.lock)) delete g.lock;
  if (p.plates) {
    const keep: number[] = [];
    p.plates.forEach(([x, y], k) => {
      const used = p.gates.some((g) => g.plate === k);
      if (used && p.grid[y]?.[x] === '.') keep.push(k);
    });
    const remap = new Map(keep.map((k, i) => [k, i]));
    for (const g of p.gates) {
      if (g.plate === undefined) continue;
      const nk = remap.get(g.plate);
      if (nk === undefined) delete g.plate;
      else g.plate = nk;
    }
    p.plates = keep.map((k) => p.plates![k]);
    if (!p.plates.length) delete p.plates;
  }
  // tints, cracks and pots only on floor, one per cell; no crack on a tint or a plate, no pot on any of them
  if (p.tints) {
    const seen = new Set<string>();
    p.tints = p.tints.filter(([x, y]) => {
      const k = key(x, y);
      if (seen.has(k) || p.grid[y]?.[x] !== '.') return false;
      seen.add(k);
      return true;
    });
    if (!p.tints.length) delete p.tints;
  }
  if (p.cracks) {
    const bad = new Set([...(p.tints ?? []), ...(p.plates ?? [])].map(([x, y]) => key(x, y)));
    p.cracks = p.cracks.filter(([x, y]) => {
      const k = key(x, y);
      if (bad.has(k) || p.grid[y]?.[x] !== '.') return false;
      bad.add(k);
      return true;
    });
    if (!p.cracks.length) delete p.cracks;
  }
  if (p.paints) {
    const bad = new Set([...(p.tints ?? []), ...(p.plates ?? []), ...(p.cracks ?? [])].map(([x, y]) => key(x, y)));
    p.paints = p.paints.filter(([x, y]) => {
      const k = key(x, y);
      if (bad.has(k) || p.grid[y]?.[x] !== '.') return false;
      bad.add(k);
      return true;
    });
    if (!p.paints.length) delete p.paints;
  }
  if (p.posts) {
    const bad = new Set([...(p.tints ?? []), ...(p.plates ?? []), ...(p.cracks ?? []), ...(p.paints ?? [])].map(([x, y]) => key(x, y)));
    p.posts = p.posts.filter(([x, y]) => {
      const k = key(x, y);
      if (bad.has(k) || p.grid[y]?.[x] !== '.') return false;
      bad.add(k);
      return true;
    });
    if (!p.posts.length) delete p.posts;
  }
  if (p.flows) {
    const bad = new Set([...(p.tints ?? []), ...(p.plates ?? []), ...(p.cracks ?? []), ...(p.paints ?? [])].map(([x, y]) => key(x, y)));
    p.flows = p.flows.filter(([x, y]) => {
      const k = key(x, y);
      if (bad.has(k) || p.grid[y]?.[x] !== '.') return false;
      bad.add(k);
      return true;
    });
    if (!p.flows.length) delete p.flows;
  }
  return p;
}

export { FAMILIES };
