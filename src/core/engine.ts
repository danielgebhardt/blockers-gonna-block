/**
 * The rules of Blockers Gonna Block, as a pure TypeScript engine.
 *
 * A puzzle is compiled once into lookup tables (which anchors each block can
 * occupy, which exits are geometrically possible from each anchor), after
 * which game states are cheap typed arrays. The same engine is used by the
 * game scenes, the solver, the level generator and the tests, so there is a
 * single source of truth for the rules.
 *
 * Rules:
 *  - One drag = one move. A dragged block follows the finger cell by cell, in
 *    any direction (turning corners included), through free floor cells. It
 *    can therefore end on any anchor reachable through free space.
 *  - One-way blocks only move along their axis.
 *  - A frozen block (ice n) cannot move until n blocks have left the board.
 *  - A block leaves when it is pushed against a gate whose current colour is
 *    the block's current (outer) colour and whose span covers the block's
 *    whole width along that edge. The cells it sweeps through on the way out
 *    must be free.
 *  - A layered block leaving through its shell colour loses the shell and
 *    stays where it is (touching the gate), now showing its core colour.
 *  - Shifting gates advance one colour every time a block leaves the board.
 *  - A closing gate shuts for good once its count of blocks has left the board.
 *  - Tinted floor only lets blocks of its colour onto it.
 *  - A cracked floor cell collapses into a hole once a block that was resting
 *    on it moves off or leaves (passing over it mid-drag is safe).
 *  - A block that ends a move resting on a paint pot takes the pot's colour
 *    until it is repainted or peels (passing over one mid-drag does nothing).
 *    Being repainted ends the move, like a peel.
 *  - Posts swap between up and down every time a block leaves the board. A
 *    raised post blocks its cell; one under a block is held down until the
 *    block has moved off (the drag that moves it off may still cross it).
 *  - A block with a battery (charge n) can make n moves; leaving and peeling
 *    each use one too. At zero it is stuck where it is.
 *  - Arrow floor only lets a block slide onto it in the direction it points;
 *    a block standing on it may leave it any way (so a route can have no way back).
 *  - Clear every block to win.
 */
import type { Axis, BlockDef, GateDef, Move, Puzzle, Side } from './types';

export const SIDES: Side[] = ['N', 'E', 'S', 'W'];

export interface ExitOption {
  gate: number;
  /** Cells (indices) swept on the way out, excluding the block's own cells. */
  sweep: Int16Array;
}

export interface CBlock {
  def: BlockDef;
  dx: Int8Array;
  dy: Int8Array;
  bw: number;
  bh: number;
  colors: number[];
  /** 0 = free, 1 = horizontal only, 2 = vertical only. */
  axis: 0 | 1 | 2;
  ice: number;
  /** Battery: moves this block can make in all, or -1 for no battery. */
  charge: number;
  /** Per anchor: cell indices if the block fits statically, else null. */
  cellsAt: (Int16Array | null)[];
  /** Per anchor: geometrically possible exits (colour checked later). */
  exitsAt: (ExitOption[] | null)[];
  /** Per anchor: colour of the paint pot(s) the block covers there, or -1. */
  paintAt: Int8Array;
  /**
   * Per anchor: directions the floor's arrows let the block step in (bit k =
   * SIDES[k]). All four without arrow floor; walls and blocks checked elsewhere.
   */
  stepAt: Uint8Array;
  start: number;
}

export interface Compiled {
  puzzle: Puzzle;
  w: number;
  h: number;
  size: number;
  /** 1 = wall or void. */
  blocked: Uint8Array;
  blocks: CBlock[];
  gates: GateDef[];
  shifting: boolean;
  /** Per gate: padlock colour, or -1. */
  gateLock: Int8Array;
  /** Per gate: cell index of its pressure plate, or -1. */
  gatePlate: Int16Array;
  /** Per gate: exits after which it shuts for good, or -1. */
  gateClose: Int8Array;
  /** Final (core) colour of each block, for padlocks. */
  finalColor: Int8Array;
  /** Per cell: tint colour, or -1. */
  tint: Int8Array;
  /** Per cell: crack bit index (into State.crumbled), or -1. */
  crack: Int8Array;
  /** Cell index of each crack bit. */
  crackCells: Int16Array;
  /** Per cell: paint pot colour, or -1. */
  paint: Int8Array;
  /** Cell index of each post, split by phase: postCells[f] are up when (exits + f) is odd. */
  postCells: [Int16Array, Int16Array];
  /** Per cell: arrow direction (index into SIDES), or -1. */
  flow: Int8Array;
  hasLocks: boolean;
  hasPlates: boolean;
  hasClosing: boolean;
  hasTints: boolean;
  hasCracks: boolean;
  hasPaints: boolean;
  hasPosts: boolean;
  hasFlows: boolean;
  /** Largest battery on the board (0 = no block has one). */
  maxCharge: number;
  /**
   * Whether a solvable position can become unsolvable (non-monotone gates,
   * tinted floor after a peel, cracked floor, arrow floor, batteries). Enables the in-game dead-end check.
   */
  mayDeadEnd: boolean;
  /**
   * Whether taking a block off the board can ever hurt (shifting gates change
   * colour; leaving a plate can close a door; a closing gate shuts after
   * enough exits; every exit swaps the posts). Disables the solver's
   * forced-exit pruning and enables the in-game dead-end check.
   */
  nonMonotone: boolean;
  layered: boolean;
  /** Symmetry group per block: identical blocks share a group id. */
  group: Int16Array;
  hasSymmetry: boolean;
  // scratch buffers
  occ: Int16Array;
  seen: Int32Array;
  stamp: number;
  queue: Int16Array;
}

export interface State {
  /** Anchor index per block, -1 once the block has left. */
  pos: Int16Array;
  /** Number of layers peeled per block. */
  layer: Uint8Array;
  /** Blocks that have left the board. */
  exits: number;
  /** Bitmask of cracked cells that have collapsed (bit k = Compiled.crackCells[k]). */
  crumbled: number;
  /**
   * Paint per block: the colour its current outer layer was repainted, or -1
   * for its own colour. Never equal to the layer's own colour (normalised).
   */
  paint: Int8Array;
  /** Moves used per block with a battery (always 0 for blocks without one). */
  used: Uint8Array;
}

/** Internal move: anchor index, gate (-1 = plain reposition). */
export interface IMove {
  b: number;
  a: number;
  g: number;
}

/** Bits of CBlock.stepAt. */
const N_BIT = 1;
const E_BIT = 2;
const S_BIT = 4;
const W_BIT = 8;

const axisCode = (a?: Axis): 0 | 1 | 2 => (a === 'h' ? 1 : a === 'v' ? 2 : 0);

export function compile(p: Puzzle): Compiled {
  const { w, h } = p;
  const size = w * h;
  if (p.grid.length !== h) throw new Error('grid height mismatch');
  const blocked = new Uint8Array(size);
  for (let y = 0; y < h; y++) {
    if (p.grid[y].length !== w) throw new Error(`grid row ${y} width mismatch`);
    for (let x = 0; x < w; x++) blocked[y * w + x] = p.grid[y][x] === '.' ? 0 : 1;
  }
  const floor = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && !blocked[y * w + x];
  const inRect = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h;

  const flow = new Int8Array(size).fill(-1);
  for (const [x, y, dir] of p.flows ?? []) {
    if (!floor(x, y)) throw new Error('arrow off the floor');
    const d = SIDES.indexOf(dir);
    if (d < 0) throw new Error('bad arrow direction');
    const ci = y * w + x;
    if (flow[ci] >= 0) throw new Error('duplicate arrow');
    for (const other of [p.tints, p.cracks, p.paints, p.plates])
      if (other?.some(([ox, oy]) => ox === x && oy === y)) throw new Error('arrow on other special floor');
    flow[ci] = d;
  }

  const blocks: CBlock[] = p.blocks.map((def) => {
    const n = def.cells.length;
    const dx = new Int8Array(n);
    const dy = new Int8Array(n);
    let bw = 0;
    let bh = 0;
    let minX = 99;
    let minY = 99;
    def.cells.forEach(([cx, cy], i) => {
      dx[i] = cx;
      dy[i] = cy;
      bw = Math.max(bw, cx + 1);
      bh = Math.max(bh, cy + 1);
      minX = Math.min(minX, cx);
      minY = Math.min(minY, cy);
    });
    if (minX !== 0 || minY !== 0) throw new Error('block cells must be normalised');
    const cellsAt: (Int16Array | null)[] = new Array(size).fill(null);
    const exitsAt: (ExitOption[] | null)[] = new Array(size).fill(null);
    const ax = axisCode(def.axis);
    for (let y = 0; y + bh <= h; y++) {
      for (let x = 0; x + bw <= w; x++) {
        let ok = true;
        const cells = new Int16Array(n);
        for (let i = 0; i < n; i++) {
          const cx = x + dx[i];
          const cy = y + dy[i];
          if (!floor(cx, cy)) {
            ok = false;
            break;
          }
          cells[i] = cy * w + cx;
        }
        if (!ok) continue;
        const a = y * w + x;
        cellsAt[a] = cells;
        const own = new Set(cells);
        const exits: ExitOption[] = [];
        p.gates.forEach((g, gi) => {
          let sx = 0;
          let sy = 0;
          let touching = false;
          let fits = false;
          if (g.side === 'N' || g.side === 'S') {
            if (ax === 1) return;
            sy = g.side === 'N' ? -1 : 1;
            touching = g.side === 'N' ? y === 0 : y + bh === h;
            fits = x >= g.start && x + bw <= g.start + g.len;
          } else {
            if (ax === 2) return;
            sx = g.side === 'W' ? -1 : 1;
            touching = g.side === 'W' ? x === 0 : x + bw === w;
            fits = y >= g.start && y + bh <= g.start + g.len;
          }
          if (!touching || !fits) return;
          const steps = sx !== 0 ? bw : bh;
          const sweep = new Set<number>();
          for (let k = 1; k <= steps; k++) {
            for (let i = 0; i < n; i++) {
              const cx = x + dx[i] + sx * k;
              const cy = y + dy[i] + sy * k;
              if (!inRect(cx, cy)) continue;
              if (!floor(cx, cy)) return; // a wall/void cell is in the way
              const ci = cy * w + cx;
              if (own.has(ci)) continue;
              if (flow[ci] >= 0 && SIDES[flow[ci]] !== g.side) return; // an arrow points another way
              sweep.add(ci);
            }
          }
          exits.push({ gate: gi, sweep: Int16Array.from(sweep) });
        });
        if (exits.length) exitsAt[a] = exits;
      }
    }
    const start = def.y * w + def.x;
    if (def.charge !== undefined) {
      if (!Number.isInteger(def.charge) || def.charge < 1 || def.charge > 9) throw new Error('bad charge');
      if (def.charge < def.colors.length) throw new Error('charge too low to ever leave');
    }
    if (!cellsAt[start]) throw new Error('block does not fit at its start position');
    const stepAt = new Uint8Array(size).fill(15);
    if (p.flows?.length) {
      if (cellsAt[start]!.some((ci) => flow[ci] >= 0)) throw new Error('block starts on an arrow');
      const delta = [-w, 1, w, -1];
      for (let a = 0; a < size; a++) {
        const from = cellsAt[a];
        if (!from) continue;
        let mask = 0;
        for (let d = 0; d < 4; d++) {
          // cells the block slides onto in this step (not those it already covers)
          const ok = from.every((ci) => {
            const to = ci + delta[d];
            return to < 0 || to >= size || flow[to] < 0 || flow[to] === d || from.includes(to);
          });
          if (ok) mask |= 1 << d;
        }
        stepAt[a] = mask;
      }
    }
    return {
      def,
      dx,
      dy,
      bw,
      bh,
      colors: def.colors.slice(),
      axis: ax,
      ice: def.ice ?? 0,
      charge: def.charge ?? -1,
      cellsAt,
      exitsAt,
      paintAt: new Int8Array(size).fill(-1),
      stepAt,
      start,
    };
  });

  const tint = new Int8Array(size).fill(-1);
  for (const [x, y, col] of p.tints ?? []) {
    if (!floor(x, y)) throw new Error('tint off the floor');
    if (!Number.isInteger(col) || col < 0 || col > 9) throw new Error('bad tint colour');
    tint[y * w + x] = col;
  }
  const crack = new Int8Array(size).fill(-1);
  const crackCells = Int16Array.from((p.cracks ?? []).map(([x, y]) => y * w + x));
  if (crackCells.length > 30) throw new Error('too many cracks');
  (p.cracks ?? []).forEach(([x, y], k) => {
    if (!floor(x, y)) throw new Error('crack off the floor');
    const ci = y * w + x;
    if (crack[ci] >= 0) throw new Error('duplicate crack');
    if (tint[ci] >= 0) throw new Error('crack on tinted floor');
    crack[ci] = k;
  });
  for (const [x, y] of p.plates ?? []) if (crack[y * w + x] >= 0) throw new Error('plate on a crack');
  const paint = new Int8Array(size).fill(-1);
  for (const [x, y, col] of p.paints ?? []) {
    if (!floor(x, y)) throw new Error('paint off the floor');
    if (!Number.isInteger(col) || col < 0 || col > 9) throw new Error('bad paint colour');
    const ci = y * w + x;
    if (paint[ci] >= 0) throw new Error('duplicate paint');
    if (tint[ci] >= 0 || crack[ci] >= 0) throw new Error('paint on tinted or cracked floor');
    if ((p.plates ?? []).some(([px, py]) => px === x && py === y)) throw new Error('paint on a plate');
    paint[ci] = col;
  }
  if (p.paints?.length) {
    // padlocks open by a block's final colour, which paint would make ambiguous
    if (p.gates.some((g) => g.lock !== undefined)) throw new Error('paint and padlocks do not mix');
    blocks.forEach((b) => {
      for (let a = 0; a < size; a++) {
        const cells = b.cellsAt[a];
        if (!cells) continue;
        let col = -1;
        for (let k = 0; k < cells.length; k++) {
          const pc = paint[cells[k]];
          if (pc < 0) continue;
          if (col >= 0 && pc !== col) throw new Error('a block can cover two paint colours at once');
          col = pc;
        }
        b.paintAt[a] = col;
      }
      if (b.paintAt[b.start] >= 0) throw new Error('block starts on paint');
    });
  }
  const postAt = new Set<number>();
  const postCells: [number[], number[]] = [[], []];
  for (const [x, y, phase] of p.posts ?? []) {
    if (!floor(x, y)) throw new Error('post off the floor');
    if (phase !== 0 && phase !== 1) throw new Error('bad post phase');
    const ci = y * w + x;
    if (postAt.has(ci)) throw new Error('duplicate post');
    if (tint[ci] >= 0 || crack[ci] >= 0 || paint[ci] >= 0) throw new Error('post on tinted, cracked or painted floor');
    if ((p.plates ?? []).some(([px, py]) => px === x && py === y)) throw new Error('post on a plate');
    postAt.add(ci);
    postCells[phase].push(ci);
  }
  blocks.forEach((b) => {
    const cells = b.cellsAt[b.start]!;
    for (let k = 0; k < cells.length; k++) {
      const t = tint[cells[k]];
      if (t >= 0 && t !== b.colors[0]) throw new Error('block starts on floor of another colour');
    }
  });

  // Identical blocks are interchangeable: the solver canonicalises them.
  const sig = blocks.map((b) =>
    JSON.stringify([b.def.cells, b.colors, b.axis, b.ice, b.charge]),
  );
  const group = new Int16Array(blocks.length);
  const seenSig = new Map<string, number>();
  let hasSymmetry = false;
  sig.forEach((s, i) => {
    if (seenSig.has(s)) hasSymmetry = true;
    else seenSig.set(s, seenSig.size);
    group[i] = seenSig.get(s)!;
  });

  return {
    puzzle: p,
    w,
    h,
    size,
    blocked,
    blocks,
    gates: p.gates,
    shifting: p.gates.some((g) => g.colors.length > 1),
    gateLock: Int8Array.from(p.gates.map((g) => (g.lock === undefined ? -1 : g.lock))),
    gatePlate: Int16Array.from(
      p.gates.map((g) => {
        if (g.plate === undefined) return -1;
        const pl = p.plates?.[g.plate];
        if (!pl) throw new Error('gate refers to a missing plate');
        if (blocked[pl[1] * w + pl[0]]) throw new Error('plate on a wall');
        return pl[1] * w + pl[0];
      }),
    ),
    gateClose: Int8Array.from(
      p.gates.map((g) => {
        if (g.close === undefined) return -1;
        if (!Number.isInteger(g.close) || g.close < 1 || g.close > 99) throw new Error('bad closing count');
        return g.close;
      }),
    ),
    finalColor: Int8Array.from(blocks.map((b) => b.colors[b.colors.length - 1])),
    tint,
    crack,
    crackCells,
    paint,
    postCells: [Int16Array.from(postCells[0]), Int16Array.from(postCells[1])],
    flow,
    hasLocks: p.gates.some((g) => g.lock !== undefined),
    hasPlates: p.gates.some((g) => g.plate !== undefined),
    hasClosing: p.gates.some((g) => g.close !== undefined),
    hasTints: (p.tints?.length ?? 0) > 0,
    hasCracks: crackCells.length > 0,
    hasPaints: (p.paints?.length ?? 0) > 0,
    hasPosts: postAt.size > 0,
    maxCharge: Math.max(0, ...blocks.map((b) => b.charge)),
    hasFlows: (p.flows?.length ?? 0) > 0,
    nonMonotone:
      postAt.size > 0 || p.gates.some((g) => g.colors.length > 1 || g.plate !== undefined || g.close !== undefined),
    mayDeadEnd:
      p.gates.some((g) => g.colors.length > 1 || g.plate !== undefined || g.close !== undefined) ||
      crackCells.length > 0 ||
      postAt.size > 0 ||
      (p.tints?.length ?? 0) > 0 ||
      (p.paints?.length ?? 0) > 0 ||
      (p.flows?.length ?? 0) > 0 ||
      blocks.some((b) => b.charge >= 0),
    layered: blocks.some((b) => b.colors.length > 1),
    group,
    hasSymmetry,
    occ: new Int16Array(size),
    seen: new Int32Array(size),
    stamp: 0,
    queue: new Int16Array(size),
  };
}

export function initialState(c: Compiled): State {
  const s: State = {
    pos: new Int16Array(c.blocks.length),
    layer: new Uint8Array(c.blocks.length),
    exits: 0,
    crumbled: 0,
    paint: new Int8Array(c.blocks.length).fill(-1),
    used: new Uint8Array(c.blocks.length),
  };
  c.blocks.forEach((b, i) => (s.pos[i] = b.start));
  return s;
}

export function cloneState(s: State): State {
  return { pos: s.pos.slice(), layer: s.layer.slice(), exits: s.exits, crumbled: s.crumbled, paint: s.paint.slice(), used: s.used.slice() };
}

export const isWon = (s: State) => s.pos.every((p) => p < 0);

/** Current outer colour of block i (its layer's own colour unless repainted). */
export const blockColor = (c: Compiled, s: State, i: number) => (s.paint[i] >= 0 ? s.paint[i] : c.blocks[i].colors[s.layer[i]]);

/**
 * Paint of block i once it rests at anchor a with layer `layer`, given its
 * paint before (`prev`; pass -1 after a peel, which takes the paint with the
 * shell). Normalised: a pot of the layer's own colour gives -1.
 */
export function paintAfter(c: Compiled, i: number, a: number, layer: number, prev: number): number {
  const p = c.blocks[i].paintAt[a];
  if (p < 0) return prev;
  return p === c.blocks[i].colors[layer] ? -1 : p;
}

export const gateColor = (c: Compiled, s: State, g: number) => {
  const cols = c.gates[g].colors;
  return cols[s.exits % cols.length];
};

/** Remaining ice on a block (0 = free to move). */
export const iceLeft = (c: Compiled, s: State, i: number) => Math.max(0, c.blocks[i].ice - s.exits);

/** Moves left in block i's battery (Infinity without one). */
export const chargeLeft = (c: Compiled, s: State, i: number) =>
  c.blocks[i].charge < 0 ? Infinity : Math.max(0, c.blocks[i].charge - s.used[i]);

export const canMove = (c: Compiled, s: State, i: number) =>
  s.pos[i] >= 0 && c.blocks[i].ice <= s.exits && (c.blocks[i].charge < 0 || s.used[i] < c.blocks[i].charge);

/** Occupancy value of a collapsed crack or a raised post: blocks everything, belongs to no block. */
export const HOLE = -1;

/** Has cracked cell `cell` collapsed? */
export const isHole = (c: Compiled, s: State, cell: number) => c.crack[cell] >= 0 && ((s.crumbled >>> c.crack[cell]) & 1) === 1;

/**
 * Crumbled mask after block i moves from anchor `from` to anchor `to`
 * (-1 = left the board): cracked cells it rested on and no longer covers collapse.
 */
export function crumbleAfter(c: Compiled, i: number, from: number, to: number, mask: number): number {
  if (!c.hasCracks || from === to) return mask;
  const b = c.blocks[i];
  const old = b.cellsAt[from]!;
  const now = to >= 0 ? b.cellsAt[to]! : null;
  for (let k = 0; k < old.length; k++) {
    const bit = c.crack[old[k]];
    if (bit < 0) continue;
    if (now && now.includes(old[k])) continue;
    mask |= 1 << bit;
  }
  return mask;
}

/** Is a post of this phase meant to be up now? (One under a block is still held down.) */
export const postUp = (s: State, phase: number) => ((s.exits + phase) & 1) === 1;

/**
 * Fill c.occ with block ids (+1), and HOLE for collapsed cracks and raised
 * posts, for the given state. A block's own cells win over a post, so a post
 * under a block is held down. `postsDown` treats every post as down (for the
 * relaxed bound).
 */
export function fillOccupancy(c: Compiled, s: State, postsDown = false): Int16Array {
  const occ = c.occ;
  occ.fill(0);
  if (s.crumbled) for (let k = 0; k < c.crackCells.length; k++) if ((s.crumbled >>> k) & 1) occ[c.crackCells[k]] = HOLE;
  if (c.hasPosts && !postsDown) {
    const up = c.postCells[postUp(s, 0) ? 0 : 1];
    for (let k = 0; k < up.length; k++) occ[up[k]] = HOLE;
  }
  for (let i = 0; i < c.blocks.length; i++) {
    const a = s.pos[i];
    if (a < 0) continue;
    const cells = c.blocks[i].cellsAt[a]!;
    for (let k = 0; k < cells.length; k++) occ[cells[k]] = i + 1;
  }
  return occ;
}

/**
 * Do the floor's arrows let block i step from anchor `a` to the neighbouring
 * anchor `to`? (Whether the cells are free is `reachable`'s business.)
 */
export function arrowsAllow(c: Compiled, i: number, a: number, to: number): boolean {
  const d = to === a - c.w ? N_BIT : to === a + 1 ? E_BIT : to === a + c.w ? S_BIT : W_BIT;
  return (c.blocks[i].stepAt[a] & d) !== 0;
}

/**
 * Can block `me` (id + 1) of colour `col` stand on these cells: all on the
 * floor, free (or its own), and not tinted another colour (unless it already
 * stands there)? A plain function, not a closure in `reachable`: that is the
 * solver's hottest path.
 */
function cellsFree(cells: Int16Array | null, occ: Int16Array, me: number, tint: Int8Array | null, col: number): boolean {
  if (!cells) return false;
  for (let k = 0; k < cells.length; k++) {
    const o = occ[cells[k]];
    if (o === me) continue;
    if (o !== 0) return false;
    if (tint) {
      const t = tint[cells[k]];
      if (t >= 0 && t !== col) return false;
    }
  }
  return true;
}

/**
 * Anchors block i can reach in one drag (including its current anchor, which
 * is first). Assumes c.occ is filled for the current state.
 */
export function reachable(c: Compiled, s: State, i: number): Int16Array {
  const b = c.blocks[i];
  const start = s.pos[i];
  const { w, occ, seen, queue } = c;
  const stamp = ++c.stamp;
  const me = i + 1;
  const tint = c.hasTints ? c.tint : null;
  const col = blockColor(c, s, i);
  let head = 0;
  let tail = 0;
  queue[tail++] = start;
  seen[start] = stamp;
  const maxX = c.w - b.bw;
  const maxY = c.h - b.bh;
  while (head < tail) {
    const a = queue[head++];
    const x = a % w;
    const y = (a - x) / w;
    const step = b.stepAt[a];
    if (b.axis !== 2) {
      if (x > 0 && step & W_BIT && seen[a - 1] !== stamp && cellsFree(b.cellsAt[a - 1], occ, me, tint, col)) {
        seen[a - 1] = stamp;
        queue[tail++] = a - 1;
      }
      if (x < maxX && step & E_BIT && seen[a + 1] !== stamp && cellsFree(b.cellsAt[a + 1], occ, me, tint, col)) {
        seen[a + 1] = stamp;
        queue[tail++] = a + 1;
      }
    }
    if (b.axis !== 1) {
      if (y > 0 && step & N_BIT && seen[a - w] !== stamp && cellsFree(b.cellsAt[a - w], occ, me, tint, col)) {
        seen[a - w] = stamp;
        queue[tail++] = a - w;
      }
      if (y < maxY && step & S_BIT && seen[a + w] !== stamp && cellsFree(b.cellsAt[a + w], occ, me, tint, col)) {
        seen[a + w] = stamp;
        queue[tail++] = a + w;
      }
    }
  }
  return queue.slice(0, tail);
}

/** Exit gate usable by block i from anchor a right now, or -1. Needs c.occ. */
/** Has a block of this final colour left the board (padlock open)? */
export function keyUsed(c: Compiled, s: State, color: number): boolean {
  for (let i = 0; i < c.blocks.length; i++) if (s.pos[i] < 0 && c.finalColor[i] === color) return true;
  return false;
}

/** Has closing gate g shut for good? (false for gates that never close) */
export const gateShut = (c: Compiled, s: State, g: number) => c.gateClose[g] >= 0 && s.exits >= c.gateClose[g];

/** Exits left before closing gate g shuts (Infinity for gates that never close). */
export const closesIn = (c: Compiled, s: State, g: number) =>
  c.gateClose[g] < 0 ? Infinity : Math.max(0, c.gateClose[g] - s.exits);

/**
 * Is gate g open for block `mover` (closing count, padlock and pressure
 * plate)? Needs c.occ. Pass mover = -1 to ask whether anything at all holds
 * the plate (display).
 */
export function gateOpen(c: Compiled, s: State, g: number, mover: number): boolean {
  if (gateShut(c, s, g)) return false;
  const lock = c.gateLock[g];
  if (lock >= 0 && !keyUsed(c, s, lock)) return false;
  const plate = c.gatePlate[g];
  if (plate >= 0) {
    const v = c.occ[plate];
    if (v === 0 || v === mover + 1) return false;
  }
  return true;
}

export function exitFrom(c: Compiled, s: State, i: number, a: number): number {
  const opts = c.blocks[i].exitsAt[a];
  if (!opts) return -1;
  const col = blockColor(c, s, i);
  const me = i + 1;
  for (const o of opts) {
    if (gateColor(c, s, o.gate) !== col) continue;
    if (!gateOpen(c, s, o.gate, i)) continue;
    let clear = true;
    for (let k = 0; k < o.sweep.length; k++) {
      const v = c.occ[o.sweep[k]];
      const t = c.tint[o.sweep[k]];
      if ((v !== 0 && v !== me) || (t >= 0 && t !== col && v !== me)) {
        clear = false;
        break;
      }
    }
    if (clear) return o.gate;
  }
  return -1;
}

/** Whether the move removes the block entirely (vs peeling a layer). */
export const isFinalLayer = (c: Compiled, s: State, i: number) => s.layer[i] === c.blocks[i].colors.length - 1;

/**
 * All legal moves. Full exits are reported once per block (where it leaves
 * from does not matter); peels once per distinct anchor.
 */
export function legalMoves(c: Compiled, s: State): IMove[] {
  fillOccupancy(c, s);
  const out: IMove[] = [];
  for (let i = 0; i < c.blocks.length; i++) {
    if (!canMove(c, s, i)) continue;
    const r = reachable(c, s, i);
    const final = isFinalLayer(c, s, i);
    let exited = false;
    for (let k = 0; k < r.length; k++) {
      const a = r[k];
      if (k > 0) out.push({ b: i, a, g: -1 });
      if (final && exited) continue;
      const g = exitFrom(c, s, i, a);
      if (g >= 0) {
        out.push({ b: i, a, g });
        exited = true;
      }
    }
  }
  return out;
}

/** Only the exit/peel moves (cheaper than legalMoves when that's all you need). */
export function exitMoves(c: Compiled, s: State, finalOnly = false): IMove[] {
  fillOccupancy(c, s);
  const out: IMove[] = [];
  for (let i = 0; i < c.blocks.length; i++) {
    if (!canMove(c, s, i)) continue;
    const final = isFinalLayer(c, s, i);
    if (finalOnly && !final) continue;
    const r = reachable(c, s, i);
    for (let k = 0; k < r.length; k++) {
      const g = exitFrom(c, s, i, r[k]);
      if (g >= 0) {
        out.push({ b: i, a: r[k], g });
        if (final) break;
      }
    }
  }
  return out;
}

/** Apply a move known to be legal. Returns a new state. */
export function applyMove(c: Compiled, s: State, m: IMove): State {
  const n = cloneState(s);
  if (c.blocks[m.b].charge >= 0) n.used[m.b]++;
  if (c.hasCracks) {
    const to = m.g >= 0 && isFinalLayer(c, s, m.b) ? -1 : m.a;
    n.crumbled = crumbleAfter(c, m.b, s.pos[m.b], to, s.crumbled);
  }
  if (m.g < 0) {
    n.pos[m.b] = m.a;
    if (c.hasPaints) n.paint[m.b] = paintAfter(c, m.b, m.a, s.layer[m.b], s.paint[m.b]);
  } else if (isFinalLayer(c, s, m.b)) {
    n.pos[m.b] = -1;
    n.exits++;
    n.paint[m.b] = -1;
    n.used[m.b] = 0;
  } else {
    n.pos[m.b] = m.a;
    n.layer[m.b]++;
    // the paint goes with the shell; a core uncovered on a pot is painted at once
    n.paint[m.b] = c.hasPaints ? paintAfter(c, m.b, m.a, n.layer[m.b], -1) : -1;
  }
  return n;
}

/** Validate a move against the full rules. Returns an error string or null. */
export function checkMove(c: Compiled, s: State, m: IMove): string | null {
  if (m.b < 0 || m.b >= c.blocks.length) return 'no such block';
  if (s.pos[m.b] < 0) return 'block already gone';
  if (!canMove(c, s, m.b)) return chargeLeft(c, s, m.b) === 0 ? 'battery is flat' : 'block is frozen';
  fillOccupancy(c, s);
  const r = reachable(c, s, m.b);
  if (!r.includes(m.a)) return 'target not reachable';
  if (m.g < 0) return m.a === s.pos[m.b] ? 'no-op move' : null;
  const opts = c.blocks[m.b].exitsAt[m.a];
  if (!opts || !opts.some((o) => o.gate === m.g)) return 'cannot exit through that gate from there';
  const o = opts.find((o) => o.gate === m.g)!;
  if (gateColor(c, s, m.g) !== blockColor(c, s, m.b)) return 'gate colour does not match';
  if (!gateOpen(c, s, m.g, m.b)) return gateShut(c, s, m.g) ? 'gate has closed' : 'gate is locked or barred';
  for (const ci of o.sweep) {
    if (c.occ[ci] !== 0 && c.occ[ci] !== m.b + 1) return 'exit path blocked';
    if (c.tint[ci] >= 0 && c.tint[ci] !== blockColor(c, s, m.b) && c.occ[ci] !== m.b + 1) return 'exit path blocked';
  }
  return null;
}

export const toMove = (c: Compiled, m: IMove): Move => {
  const mv: Move = { b: m.b, x: m.a % c.w, y: Math.floor(m.a / c.w) };
  if (m.g >= 0) mv.g = m.g;
  return mv;
};

export const fromMove = (c: Compiled, m: Move): IMove => ({ b: m.b, a: m.y * c.w + m.x, g: m.g ?? -1 });

/** Replay a solution through the rules; throws on the first illegal move. */
export function replay(c: Compiled, moves: Move[], from?: State): State {
  let s = from ? cloneState(from) : initialState(c);
  moves.forEach((mv, k) => {
    const m = fromMove(c, mv);
    const err = checkMove(c, s, m);
    if (err) throw new Error(`move ${k + 1} (${JSON.stringify(mv)}): ${err}`);
    s = applyMove(c, s, m);
  });
  return s;
}

/** Canonical key for a state (identical blocks are interchangeable). */
export function stateKey(c: Compiled, s: State): string {
  const n = s.pos.length;
  const codes = new Array<number>(n);
  const P = c.hasPaints ? 11 : 1;
  const Q = c.maxCharge + 1;
  // paint is -1 when P = 1 and used is 0 when Q = 1: the old codes
  for (let i = 0; i < n; i++)
    codes[i] = s.pos[i] < 0 ? 0 : ((s.pos[i] * 4 + s.layer[i]) * P + s.paint[i] + 1) * Q + s.used[i] + 1;
  if (c.hasSymmetry) {
    // sort codes within each symmetry group, keep group order stable
    const byGroup = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
      const g = c.group[i];
      if (!byGroup.has(g)) byGroup.set(g, []);
      byGroup.get(g)!.push(codes[i]);
    }
    let k = 0;
    for (const [, list] of [...byGroup.entries()].sort((a, b) => a[0] - b[0])) {
      list.sort((a, b) => a - b);
      for (const v of list) codes[k++] = v;
    }
  }
  if (s.crumbled) codes.push(0x1000 + (s.crumbled & 0x7ff), 0x1800 + ((s.crumbled >>> 11) & 0x7ff), 0x2000 + (s.crumbled >>> 22));
  return String.fromCharCode(...codes);
}

/** Lower bound on remaining moves: every layer of every block needs a move. */
export function layersLeft(c: Compiled, s: State): number {
  let n = 0;
  for (let i = 0; i < c.blocks.length; i++) if (s.pos[i] >= 0) n += c.blocks[i].colors.length - s.layer[i];
  return n;
}

/**
 * Shortest drag path (anchor sequence) from the block's current anchor to `to`.
 * Used by the UI hint animation and by the e2e player.
 */
export function dragPath(c: Compiled, s: State, i: number, to: number): number[] | null {
  fillOccupancy(c, s);
  const b = c.blocks[i];
  const me = i + 1;
  const col = blockColor(c, s, i);
  const fits = (a: number) => {
    const cells = b.cellsAt[a];
    if (!cells) return false;
    for (const ci of cells) {
      if (c.occ[ci] !== 0 && c.occ[ci] !== me) return false;
      if (c.tint[ci] >= 0 && c.tint[ci] !== col && c.occ[ci] !== me) return false;
    }
    return true;
  };
  const prev = new Map<number, number>();
  const start = s.pos[i];
  prev.set(start, -1);
  const q = [start];
  while (q.length) {
    const a = q.shift()!;
    if (a === to) break;
    const x = a % c.w;
    const y = Math.floor(a / c.w);
    const nb: number[] = [];
    const step = b.stepAt[a];
    if (b.axis !== 2) {
      if (x > 0 && step & W_BIT) nb.push(a - 1);
      if (x < c.w - b.bw && step & E_BIT) nb.push(a + 1);
    }
    if (b.axis !== 1) {
      if (y > 0 && step & N_BIT) nb.push(a - c.w);
      if (y < c.h - b.bh && step & S_BIT) nb.push(a + c.w);
    }
    for (const n of nb) {
      if (prev.has(n) || !fits(n)) continue;
      prev.set(n, a);
      q.push(n);
    }
  }
  if (!prev.has(to)) return null;
  const path: number[] = [];
  for (let a = to; a !== -1; a = prev.get(a)!) path.push(a);
  return path.reverse();
}

/**
 * Relaxed clearability: can every block leave using exits only, if gates
 * accepted any colour of their cycle at any time, pressure plates were always
 * held, closing gates never closed, batteries never ran out, posts always stayed down, cracked cells a leaving block rested on
 * stayed floor, and a block counted as gone (and opened padlocks) as soon as
 * it could leave/peel? This over-approximates what exit-only play
 * can achieve, so `false` proves at least one reposition is still needed.
 * Leaves c.occ in an undefined state.
 */
export function relaxedClear(c: Compiled, s: State): boolean {
  const B = c.blocks.length;
  const t: State = { pos: s.pos.slice(), layer: s.layer, exits: s.exits, crumbled: s.crumbled, paint: s.paint, used: s.used };
  fillOccupancy(c, t, true);
  let alive = 0;
  for (let i = 0; i < B; i++) if (t.pos[i] >= 0) alive++;
  let changed = true;
  while (alive > 0 && changed) {
    changed = false;
    for (let i = 0; i < B; i++) {
      if (t.pos[i] < 0 || c.blocks[i].ice > t.exits) continue;
      const col = blockColor(c, t, i);
      const r = reachable(c, t, i);
      let ok = false;
      for (let k = 0; k < r.length && !ok; k++) {
        const opts = c.blocks[i].exitsAt[r[k]];
        if (!opts) continue;
        for (const o of opts) {
          if (!c.gates[o.gate].colors.includes(col)) continue;
          // padlocks: open once a key block is (relaxed-)gone; plates: assumed held
          const lock = c.gateLock[o.gate];
          if (lock >= 0 && !keyUsed(c, t, lock)) continue;
          let clear = true;
          for (let q = 0; q < o.sweep.length; q++) {
            const v = c.occ[o.sweep[q]];
            if (v !== 0 && v !== i + 1) {
              clear = false;
              break;
            }
          }
          if (clear) {
            ok = true;
            break;
          }
        }
      }
      if (ok) {
        const cells = c.blocks[i].cellsAt[t.pos[i]]!;
        for (let k = 0; k < cells.length; k++) c.occ[cells[k]] = 0;
        t.pos[i] = -1;
        t.exits++;
        alive--;
        changed = true;
      }
    }
  }
  return alive === 0;
}
