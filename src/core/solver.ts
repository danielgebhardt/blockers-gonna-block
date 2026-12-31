/**
 * Exact shortest-solution solver.
 *
 * A* over game states (block anchors + peeled layers; exit count, ice and
 * gate colours are derived from which blocks are gone). Every move costs 1.
 *
 * Heuristic (admissible and consistent): every remaining layer needs its own
 * exit/peel move, plus one more when exits alone cannot clear the board even
 * in a relaxed game (gates accept any colour of their cycle, a block counts as
 * gone as soon as it can leave or peel). The +1 is computed lazily when a node
 * is popped, so generating children stays O(1) each. With paint pots, every
 * block whose colour no gate ever shows needs a reposition of its own (onto a
 * pot) first, so those count instead of the +1 when there are any.
 *
 * Sound pruning:
 *  1. When gates never change colour, taking a block off the board can only
 *     help (it frees cells and melts ice sooner), so if any block can leave
 *     right now, leaving is an optimal next move and the other successors are
 *     skipped. Padlocks only ever open, so they keep this safe. Disabled with
 *     shifting gates (exit order changes colours), pressure plates (a block
 *     leaving a plate can close a door) and closing gates (every exit brings
 *     them closer to shutting) and posts (every exit swaps them; whether one is
 *     up follows from the exit count, so posts add no state of their own).
 *     Peels are never forced: the core stays behind and may get in the way.
 *     Cracked floor keeps it safe: the cells a leaving block rests on collapse
 *     whenever it moves off them, now or later, and were unusable until then.
 *     Tinted and arrow floor are static, so they do too. Batteries are per block,
 *     and a block that leaves now uses no more charge than one that leaves later.
 *  2. A block that was just repositioned is not moved again: whatever it could
 *     reach next it could have reached in the previous drag (nothing else
 *     moved), so the pair of moves is never shorter than one. Unless that
 *     drag repainted it: its colour (and so where it may go and leave) changed.
 *
 *  3. Of two positions that differ only in battery charge, one reached in no
 *     more moves and with no less charge anywhere is at least as good, so the
 *     other is dropped.
 *  4. A block with a battery needs a charge for every layer it still has, so a
 *     move that would leave it with fewer is never made (it could not leave).
 *
 * Before searching, a static check proves some levels unsolvable at once: a
 * block with a layer whose colour (or, with paint pots, any pot's colour) no
 * gate it could ever fit through shows. Otherwise proving that would mean
 * exhausting the state space (the audit relies on this for pots an orphan
 * block can't do without).
 *
 * States are hashed with 64-bit Zobrist keys into an open-addressing table;
 * each collapsed crack adds its own key. A block's code is its anchor, layer
 * and (with paint pots) paint and (with batteries) moves used:
 * (((anchor * 4 + layer) * P + paint + 1) * Q + used) + 1, with P = 11
 * (paint -1..9) or 1 without pots and Q = largest charge + 1, 0 once it has left.
 * Identical blocks share Zobrist tables and the per-block keys are summed, so
 * swapping two identical blocks gives the same key (symmetry reduction).
 */
import {
  type Compiled,
  type IMove,
  type State,
  applyMove,
  canMove,
  chargeLeft,
  crumbleAfter,
  exitFrom,
  fillOccupancy,
  initialState,
  isFinalLayer,
  paintAfter,
  reachable,
  relaxedClear,
  legalMoves,
  toMove,
} from './engine';
import { mulberry32 } from './rng';
import type { Move } from './types';

export interface SolveOptions {
  maxNodes?: number;
  /** Disable the forced-exit pruning (used by tests to cross-check). */
  noPrune?: boolean;
  /**
   * Block with a battery whose last drag can still be carried on (see
   * Session.play): moving it first costs no charge.
   */
  free?: number;
  /** Only look for solutions of at most this many moves: `solvable: false` then means "none that short". */
  maxLength?: number;
}

export interface SolveResult {
  /** true = proven solvable, false = proven unsolvable, null = gave up. */
  solvable: boolean | null;
  moves: Move[];
  imoves: IMove[];
  /** Nodes expanded. */
  nodes: number;
}

interface Zobrist {
  hi: Int32Array[];
  lo: Int32Array[];
  /** Per crack bit. */
  chi: Int32Array;
  clo: Int32Array;
}

const zcache = new WeakMap<Compiled, Zobrist>();

function zobrist(c: Compiled): Zobrist {
  let z = zcache.get(c);
  if (z) return z;
  const rng = mulberry32(0x5eed);
  const r32 = () => (rng() * 4294967296) | 0;
  const groups = Math.max(...Array.from(c.group)) + 1;
  const codes = c.size * 4 * (c.hasPaints ? 11 : 1) * (c.maxCharge + 1) + 1;
  if (codes > 32767) throw new Error('state codes overflow');
  z = { hi: [], lo: [], chi: new Int32Array(0), clo: new Int32Array(0) };
  for (let g = 0; g < groups; g++) {
    const hi = new Int32Array(codes);
    const lo = new Int32Array(codes);
    for (let k = 1; k < codes; k++) {
      hi[k] = r32();
      lo[k] = r32();
    }
    // code 0 (gone) hashes to 0 so removed blocks vanish from the sum
    z.hi.push(hi);
    z.lo.push(lo);
  }
  z.chi = Int32Array.from(c.crackCells, () => r32());
  z.clo = Int32Array.from(c.crackCells, () => r32());
  zcache.set(c, z);
  return z;
}

/** Growable open-addressing hash table: 64-bit key -> node index. */
class Table {
  cap: number;
  hi: Int32Array;
  lo: Int32Array;
  val: Int32Array;
  n = 0;
  constructor(cap = 1 << 16) {
    this.cap = cap;
    this.hi = new Int32Array(cap);
    this.lo = new Int32Array(cap);
    this.val = new Int32Array(cap).fill(-1);
  }
  private slot(hi: number, lo: number): number {
    const mask = this.cap - 1;
    let i = (lo ^ Math.imul(hi, 0x9e3779b1)) & mask;
    while (this.val[i] !== -1 && (this.hi[i] !== hi || this.lo[i] !== lo)) i = (i + 1) & mask;
    return i;
  }
  get(hi: number, lo: number): number {
    return this.val[this.slot(hi, lo)];
  }
  set(hi: number, lo: number, v: number) {
    let i = this.slot(hi, lo);
    if (this.val[i] === -1) {
      if ((this.n + 1) * 2 > this.cap) {
        this.grow();
        i = this.slot(hi, lo);
      }
      this.n++;
    }
    this.hi[i] = hi;
    this.lo[i] = lo;
    this.val[i] = v;
  }
  private grow() {
    const { hi, lo, val, cap } = this;
    this.cap = cap * 2;
    this.hi = new Int32Array(this.cap);
    this.lo = new Int32Array(this.cap);
    this.val = new Int32Array(this.cap).fill(-1);
    for (let i = 0; i < cap; i++) {
      if (val[i] === -1) continue;
      const j = this.slot(hi[i], lo[i]);
      this.hi[j] = hi[i];
      this.lo[j] = lo[i];
      this.val[j] = val[i];
    }
  }
}

/** Growable node pool. */
class Pool {
  B: number;
  cap = 1 << 14;
  n = 0;
  codes: Int16Array;
  parent: Int32Array;
  move: Int32Array;
  g: Uint16Array;
  hi: Int32Array;
  lo: Int32Array;
  flags: Uint8Array;
  crum: Int32Array;
  /** With batteries: next node whose position is the same but for the charge used. */
  next: Int32Array;
  constructor(B: number) {
    this.B = B;
    this.codes = new Int16Array(this.cap * B);
    this.parent = new Int32Array(this.cap);
    this.move = new Int32Array(this.cap);
    this.g = new Uint16Array(this.cap);
    this.hi = new Int32Array(this.cap);
    this.lo = new Int32Array(this.cap);
    this.flags = new Uint8Array(this.cap);
    this.crum = new Int32Array(this.cap);
    this.next = new Int32Array(this.cap);
  }
  alloc(): number {
    if (this.n === this.cap) {
      this.cap *= 2;
      const grow = <T extends Int16Array | Int32Array | Uint16Array | Uint8Array>(a: T, k = 1): T => {
        const b = new (a.constructor as { new (n: number): T })(this.cap * k);
        b.set(a);
        return b;
      };
      this.codes = grow(this.codes, this.B);
      this.parent = grow(this.parent);
      this.move = grow(this.move);
      this.g = grow(this.g);
      this.hi = grow(this.hi);
      this.lo = grow(this.lo);
      this.flags = grow(this.flags);
      this.crum = grow(this.crum);
      this.next = grow(this.next);
    }
    return this.n++;
  }
}

const F_REFINED = 1;
const F_PEEL = 2; // last move was a peel
const F_WORSE = 8; // dropped: the same position is reachable with more charge left, no later
const F_PAINT = 4; // last move repainted the block it moved

const packMove = (m: IMove) => m.b | (m.a << 5) | ((m.g + 1) << 20);
const unpackMove = (v: number): IMove => ({ b: v & 31, a: (v >> 5) & 0x7fff, g: (v >> 20) - 1 });

/** Block code (see the header): 0 = gone. P = 11 with paint pots, else 1; Q = largest charge + 1. */
const encode = (pos: number, layer: number, paint: number, used: number, P: number, Q: number) =>
  pos < 0 ? 0 : ((pos * 4 + layer) * P + paint + 1) * Q + used + 1;
const codeLayer = (v: number, P: number, Q: number) => (((v - 1) / (P * Q)) | 0) & 3;
const codePos = (v: number, P: number, Q: number) => (((v - 1) / (P * Q)) | 0) >> 2;
const codePaint = (v: number, P: number, Q: number) => ((((v - 1) / Q) | 0) % P) - 1;
const codeUsed = (v: number, Q: number) => (v - 1) % Q;

function stateFromCodes(codes: Int16Array, off: number, B: number, s: State, crumbled: number, P: number, Q: number) {
  s.crumbled = crumbled;
  let exits = 0;
  for (let i = 0; i < B; i++) {
    const v = codes[off + i];
    if (v === 0) {
      s.pos[i] = -1;
      s.layer[i] = 0;
      s.paint[i] = -1;
      s.used[i] = 0;
      exits++;
    } else {
      s.pos[i] = codePos(v, P, Q);
      s.layer[i] = codeLayer(v, P, Q);
      s.paint[i] = codePaint(v, P, Q);
      s.used[i] = codeUsed(v, Q);
    }
  }
  s.exits = exits;
}

/**
 * Can every remaining layer of every block on the board ever match some gate
 * it fits through geometrically (its own colour, or any paint pot's colour)?
 * `false` proves the position unsolvable.
 */
export function colorsCanLeave(c: Compiled, s: State): boolean {
  const pots = c.hasPaints ? [...new Set(Array.from(c.paint).filter((x) => x >= 0))] : [];
  for (let i = 0; i < c.blocks.length; i++) {
    if (s.pos[i] < 0) continue;
    const b = c.blocks[i];
    const gates = new Set<number>();
    for (const opts of b.exitsAt) if (opts) for (const o of opts) gates.add(o.gate);
    const shows = (col: number) => {
      for (const g of gates) if (c.gates[g].colors.includes(col)) return true;
      return false;
    };
    const anyPot = pots.some(shows);
    for (let l = s.layer[i]; l < b.colors.length; l++) {
      const col = l === s.layer[i] && s.paint[i] >= 0 ? s.paint[i] : b.colors[l];
      if (!shows(col) && !anyPot) return false;
    }
  }
  return true;
}

/** Has block i too little charge left for the layers it still has (`extra` = charge it may yet get back)? */
const drained = (c: Compiled, s: State, i: number, extra = 0) =>
  s.pos[i] >= 0 && chargeLeft(c, s, i) + extra < c.blocks[i].colors.length - s.layer[i];

export function solve(c: Compiled, from?: State, opts: SolveOptions = {}): SolveResult {
  const maxNodes = opts.maxNodes ?? 2_000_000;
  const maxLength = opts.maxLength ?? Infinity;
  if (!colorsCanLeave(c, from ?? initialState(c))) return { solvable: false, moves: [], imoves: [], nodes: 0 };
  const free = opts.free ?? -1;
  // a flat battery is stuck for good, unless its block's last drag is carried on right away
  let rescue = false;
  for (let i = 0; i < c.blocks.length; i++) {
    if (!drained(c, from ?? initialState(c), i)) continue;
    if (i !== free || drained(c, from!, i, 1)) return { solvable: false, moves: [], imoves: [], nodes: 0 };
    rescue = true;
  }
  const prune = !opts.noPrune && !c.nonMonotone;
  const B = c.blocks.length;
  if (B > 31) throw new Error('too many blocks');
  const z = zobrist(c);
  const s0 = from ?? initialState(c);
  const pool = new Pool(B);
  const table = new Table();
  const buckets: number[][] = [];
  const grp = c.group;

  const crumbKey = (mask: number, which: Int32Array) => {
    let h = 0;
    for (let k = 0; mask; k++, mask >>>= 1) if (mask & 1) h = (h + which[k]) | 0;
    return h;
  };
  const P = c.hasPaints ? 11 : 1;
  const Q = c.maxCharge + 1;
  const codeOf = (s: State, i: number) => encode(s.pos[i], s.layer[i], s.paint[i], s.used[i], P, Q);
  const layersTotal = (codes: Int16Array, off: number) => {
    let n = 0;
    for (let i = 0; i < B; i++) {
      const v = codes[off + i];
      if (v) n += c.blocks[i].colors.length - codeLayer(v, P, Q);
    }
    return n;
  };
  // colours some gate shows at some point
  const gateCols = new Set(c.gates.flatMap((g) => g.colors));
  /** Blocks whose current colour no gate ever shows: each needs a repaint (a reposition) first. */
  const unmatched = (codes: Int16Array, off: number) => {
    if (!c.hasPaints) return 0;
    let n = 0;
    for (let i = 0; i < B; i++) {
      const v = codes[off + i];
      if (!v) continue;
      const pt = codePaint(v, P, Q);
      if (!gateCols.has(pt >= 0 ? pt : c.blocks[i].colors[codeLayer(v, P, Q)])) n++;
    }
    return n;
  };
  const hOf = (codes: Int16Array, off: number) => layersTotal(codes, off) + unmatched(codes, off);

  /** With batteries: hash of a position without the charge used -> first of its nodes. */
  const twins = c.maxCharge ? new Table() : null;
  /**
   * Is a new node (its codes at `off`) no better than one already found for the
   * same position? If not, drop the ones it beats and add it to the list.
   */
  const outclassed = (n: number, g: number): boolean => {
    const codes = pool.codes;
    const off = n * B;
    let hi = crumbKey(pool.crum[n], z.chi);
    let lo = crumbKey(pool.crum[n], z.clo);
    for (let i = 0; i < B; i++) {
      const v = codes[off + i];
      if (!v) continue;
      const v0 = v - codeUsed(v, Q);
      hi = (hi + z.hi[grp[i]][v0]) | 0;
      lo = (lo + z.lo[grp[i]][v0]) | 0;
    }
    const first = twins!.get(hi, lo);
    for (let m = first; m !== -1; m = pool.next[m]) {
      if (pool.flags[m] & F_WORSE) continue;
      let less = false;
      let more = false;
      let same = true;
      for (let i = 0; i < B && same; i++) {
        const a = codes[m * B + i];
        const b = codes[off + i];
        if (a === b) continue;
        // identical blocks may have swapped places: then don't compare
        if (!a || !b || a - codeUsed(a, Q) !== b - codeUsed(b, Q)) same = false;
        else if (a < b) less = true;
        else more = true;
      }
      if (!same) continue;
      if (!more && pool.g[m] <= g) return true;
      if (!less && pool.g[m] >= g) pool.flags[m] |= F_WORSE;
    }
    pool.next[n] = first;
    twins!.set(hi, lo, n);
    return false;
  };

  // root
  const r = pool.alloc();
  let hi0 = 0;
  let lo0 = 0;
  for (let i = 0; i < B; i++) {
    const v = codeOf(s0, i);
    pool.codes[r * B + i] = v;
    hi0 = (hi0 + z.hi[grp[i]][v]) | 0;
    lo0 = (lo0 + z.lo[grp[i]][v]) | 0;
  }
  hi0 = (hi0 + crumbKey(s0.crumbled, z.chi)) | 0;
  lo0 = (lo0 + crumbKey(s0.crumbled, z.clo)) | 0;
  pool.crum[r] = s0.crumbled;
  pool.parent[r] = -1;
  pool.move[r] = -1;
  pool.g[r] = 0;
  pool.hi[r] = hi0;
  pool.lo[r] = lo0;
  table.set(hi0, lo0, r);
  const h0 = hOf(pool.codes, 0);
  if (h0 === 0) return { solvable: true, moves: [], imoves: [], nodes: 0 };
  (buckets[h0] ??= []).push(r);

  const s: State = { pos: new Int16Array(B), layer: new Uint8Array(B), exits: 0, crumbled: 0, paint: new Int8Array(B).fill(-1), used: new Uint8Array(B) };
  const reach: (Int16Array | null)[] = new Array(B).fill(null);
  const exitAt: Int16Array[] = new Array(B);
  let nodes = 0;
  let f = h0;

  const emit = (parent: number, m: IMove, peel: boolean, last: boolean): number => {
    // child key via incremental Zobrist update
    const off = parent * B;
    const b = m.b;
    const old = pool.codes[off + b];
    const layer = codeLayer(old, P, Q);
    const blk = c.blocks[b];
    const used = blk.charge < 0 ? 0 : codeUsed(old, Q) + (parent === r && b === free ? 0 : 1);
    // out of charge before its last layer is off: a dead end
    if (m.g < 0 && blk.charge >= 0 && blk.charge - used < blk.colors.length - layer) return -1;
    let nv: number;
    let painted = false;
    if (m.g < 0) {
      const pt = codePaint(old, P, Q);
      const np = c.hasPaints ? paintAfter(c, b, m.a, layer, pt) : -1;
      painted = np !== pt;
      nv = encode(m.a, layer, np, used, P, Q);
    } else if (last) nv = 0;
    else nv = encode(m.a, layer + 1, c.hasPaints ? paintAfter(c, b, m.a, layer + 1, -1) : -1, used, P, Q); // peel
    const gb = grp[b];
    let hi = (pool.hi[parent] - z.hi[gb][old] + z.hi[gb][nv]) | 0;
    let lo = (pool.lo[parent] - z.lo[gb][old] + z.lo[gb][nv]) | 0;
    const pm = pool.crum[parent];
    let cm = pm;
    if (c.hasCracks) {
      cm = crumbleAfter(c, b, codePos(old, P, Q), nv === 0 ? -1 : m.a, pm);
      if (cm !== pm) {
        hi = (hi + crumbKey(cm & ~pm, z.chi)) | 0;
        lo = (lo + crumbKey(cm & ~pm, z.clo)) | 0;
      }
    }
    const g = pool.g[parent] + 1;
    const ex = table.get(hi, lo);
    if (ex !== -1 && pool.g[ex] <= g) return -1;
    const n = pool.alloc();
    const codes = pool.codes;
    codes.copyWithin(n * B, off, off + B);
    codes[n * B + b] = nv;
    pool.parent[n] = parent;
    pool.move[n] = packMove(m);
    pool.g[n] = g;
    pool.hi[n] = hi;
    pool.lo[n] = lo;
    pool.flags[n] = (peel ? F_PEEL : 0) | (painted ? F_PAINT : 0);
    pool.crum[n] = cm;
    if (twins && outclassed(n, g)) {
      pool.n--;
      return -1;
    }
    table.set(hi, lo, n);
    const h = hOf(codes, n * B);
    if (h === 0) return n; // goal
    // pathmax: the refined heuristic is consistent, so a child is never below its parent's f
    (buckets[Math.max(g + h, f)] ??= []).push(n);
    return -1;
  };

  const finish = (goal: number): SolveResult => {
    const im: IMove[] = [];
    for (let p = goal; pool.parent[p] !== -1; p = pool.parent[p]) im.push(unpackMove(pool.move[p]));
    im.reverse();
    return { solvable: true, imoves: im, moves: im.map((m) => toMove(c, m)), nodes };
  };

  while (true) {
    while (f < buckets.length && !(buckets[f] && buckets[f].length)) f++;
    // f is a lower bound on every solution still to be found
    if (f >= buckets.length || f > maxLength) return { solvable: false, moves: [], imoves: [], nodes };
    const n = buckets[f].pop()!;
    const key = table.get(pool.hi[n], pool.lo[n]);
    if (key !== n || pool.flags[n] & F_WORSE) continue; // superseded by a cheaper path, or by more charge
    stateFromCodes(pool.codes, n * B, B, s, pool.crum[n], P, Q);
    // carrying on the last drag is only possible first, so an exit must not be forced ahead of it
    const atRoot = n === r && free >= 0;
    fillOccupancy(c, s);

    // which block may not move (just repositioned, and not repainted by it)
    const lm = pool.move[n];
    const skip = lm >= 0 && (lm >> 20) - 1 < 0 && !(pool.flags[n] & F_PAINT) ? lm & 31 : -1;

    // reachability + exits for every movable block
    let anyExit = false;
    let forced: IMove | null = null;
    for (let i = 0; i < B; i++) {
      reach[i] = null;
      if (i === skip) continue;
      if (atRoot && rescue && i !== free) continue; // the drained block must move now
      if (!canMove(c, s, i) && !(atRoot && i === free && c.blocks[i].ice <= s.exits)) continue;
      const rr = reachable(c, s, i);
      reach[i] = rr;
      const ex = new Int16Array(rr.length);
      const final = isFinalLayer(c, s, i);
      for (let k = 0; k < rr.length; k++) {
        const g = exitFrom(c, s, i, rr[k]);
        ex[k] = g;
        if (g >= 0) {
          anyExit = true;
          if (final && prune && !atRoot && !forced) forced = { b: i, a: rr[k], g };
        }
      }
      exitAt[i] = ex;
    }
    if (!(pool.flags[n] & F_REFINED)) {
      pool.flags[n] |= F_REFINED;
      // lazy heuristic refinement: +1 if exits alone can't clear the board
      // (already counted when some block needs repainting)
      if (unmatched(pool.codes, n * B) === 0 && (!anyExit || !relaxedClear(c, s))) {
        // refined f = g + layers + 1; pathmax may already have pushed it this far
        const fr = pool.g[n] + layersTotal(pool.codes, n * B) + 1;
        if (fr > f) {
          (buckets[fr] ??= []).push(n);
          continue;
        }
      }
      fillOccupancy(c, s);
    }
    if (++nodes > maxNodes || pool.n > maxNodes * 40) return { solvable: null, moves: [], imoves: [], nodes };

    if (forced) {
      const goal = emit(n, forced, false, true);
      if (goal >= 0) return finish(goal);
      continue;
    }
    for (let i = 0; i < B; i++) {
      const rr = reach[i];
      if (!rr) continue;
      const ex = exitAt[i];
      const final = isFinalLayer(c, s, i);
      let exited = false;
      for (let k = 0; k < rr.length; k++) {
        const g = ex[k];
        if (g >= 0 && !(final && exited)) {
          exited = true;
          const goal = emit(n, { b: i, a: rr[k], g }, !final, final);
          if (goal >= 0) return finish(goal);
        }
        if (k > 0) emit(n, { b: i, a: rr[k], g: -1 }, false, false);
      }
    }
  }
}

/** Number of distinct first moves from `s` that still finish in `par` total. */
export function optimalFirstMoves(c: Compiled, s: State, par: number, maxNodes = 300_000): number {
  // apply each legal move and solve the rest
  let n = 0;
  const seen = new Set<string>();
  for (const m of legalMoves(c, s)) {
    const t = applyMove(c, s, m);
    const key = Array.from(t.pos).join() + '|' + Array.from(t.layer).join() + '|' + t.crumbled + '|' + Array.from(t.paint).join() + '|' + Array.from(t.used).join();
    if (seen.has(key)) continue;
    seen.add(key);
    const r = solve(c, t, { maxNodes });
    if (r.solvable && r.moves.length + 1 === par) n++;
  }
  return n;
}
