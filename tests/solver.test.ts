import { describe, expect, it } from 'vitest';
import { applyMove, compile, initialState, isWon, legalMoves, replay, stateKey } from '../src/core/engine';
import { mulberry32 } from '../src/core/rng';
import { solve } from '../src/core/solver';
import { construct, type Spec } from '../scripts/lib/construct';

/** Plain BFS over all legal moves: slow, obviously correct reference. */
function bfsPar(p: ReturnType<typeof compile>): number | null | undefined {
  const s0 = initialState(p);
  const seen = new Set([stateKey(p, s0)]);
  let frontier = [s0];
  for (let d = 0; frontier.length; d++) {
    const next = [];
    for (const s of frontier) {
      if (isWon(s)) return d;
      for (const m of legalMoves(p, s)) {
        const t = applyMove(p, s, m);
        const k = stateKey(p, t);
        if (seen.has(k)) continue;
        seen.add(k);
        next.push(t);
      }
    }
    frontier = next;
    if (seen.size > 60_000) return undefined;
  }
  return null;
}

const specs: Spec[] = [
  { index: 0, w: 4, h: 4, colors: 3, blocks: [5, 6], shapes: { domino: 3, V3: 2, I3: 1 } },
  { index: 0, w: 4, h: 5, colors: 3, blocks: [5, 6], shapes: { domino: 3, V3: 1 }, walls: [1, 2], oneway: [1, 2] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [5, 6], shapes: { domino: 3, V3: 1 }, ice: [1, 2], layered: [1, 1] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [5, 6], shapes: { domino: 3, V3: 1 }, shifting: [1, 2], layered: [0, 1] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [5, 6], shapes: { domino: 3, V3: 1 }, locks: [1, 2], layered: [0, 1] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 6], shapes: { mono: 1, domino: 3, V3: 1 }, plates: [1, 2] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 6], shapes: { mono: 1, domino: 3, V3: 1 }, closing: [1, 2], extraGates: [0, 2] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 6], shapes: { domino: 3, V3: 1 }, closing: [1, 1], layered: [0, 1], locks: [0, 1] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 6], shapes: { mono: 1, domino: 3, V3: 1 }, tints: [2, 5] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 6], shapes: { mono: 1, domino: 3, V3: 1 }, cracks: [2, 5] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 6], shapes: { domino: 3, V3: 1 }, cracks: [1, 3], tints: [1, 3], layered: [0, 1] },
];

/** Paint pots, alone and with tints, layers, cracks and ice (bigger state spaces: fewer puzzles each). */
const paintSpecs: Spec[] = [
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 6], shapes: { mono: 1, domino: 3, V3: 1 }, paints: [1, 3], orphans: [1, 2] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 5], shapes: { mono: 2, domino: 3 }, paints: [1, 3], orphans: [0, 1], tints: [1, 3] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [3, 4], shapes: { mono: 2, domino: 3 }, paints: [1, 2], layered: [1, 1], orphans: [0, 1] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 5], shapes: { mono: 2, domino: 3 }, paints: [1, 2], cracks: [1, 3], orphans: [1, 1] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 5], shapes: { mono: 2, domino: 3, V3: 1 }, paints: [1, 2], ice: [1, 1], walls: [0, 1], orphans: [1, 2] },
];

/** Posts, alone and with walls, layers, ice, one-way blocks, tints and padlocks. */
const postSpecs: Spec[] = [
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 6], shapes: { mono: 1, domino: 3, V3: 1 }, posts: [2, 4] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 5], shapes: { mono: 1, domino: 3, V3: 1 }, posts: [2, 4], layered: [1, 1] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 5], shapes: { mono: 1, domino: 3 }, posts: [2, 3], ice: [1, 1], walls: [0, 1] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 5], shapes: { domino: 3, V3: 1 }, posts: [2, 3], oneway: [1, 1], tints: [1, 2] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 5], shapes: { mono: 1, domino: 3 }, posts: [2, 3], locks: [1, 1] },
];

/** Batteries, alone and with layers, one-way blocks, ice, padlocks, tints and cracks. */
const chargeSpecs: Spec[] = [
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 6], shapes: { mono: 1, domino: 3, V3: 1 }, charged: [1, 3] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 5], shapes: { domino: 3, V3: 1 }, charged: [2, 4], layered: [1, 2] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [5, 6], shapes: { domino: 3, V3: 1 }, charged: [1, 3], ice: [1, 1], oneway: [0, 1] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 5], shapes: { mono: 1, domino: 3 }, charged: [1, 3], locks: [1, 1], tints: [1, 3] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 5], shapes: { mono: 1, domino: 3 }, charged: [1, 2], cracks: [1, 3] },
];

/** Arrow floor, alone and with the obstacles it is mixed with. */
const flowSpecs: Spec[] = [
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 6], shapes: { mono: 1, domino: 3, V3: 1 }, flows: [2, 5] },
  { index: 0, w: 5, h: 4, colors: 3, blocks: [4, 5], shapes: { domino: 3, V3: 2, O4: 1, L4: 1 }, flows: [3, 6] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 5], shapes: { mono: 1, domino: 3, V3: 1 }, flows: [2, 4], tints: [1, 3], layered: [0, 1] },
  { index: 0, w: 4, h: 5, colors: 3, blocks: [5, 6], shapes: { domino: 3, V3: 1 }, flows: [2, 4], walls: [1, 2], oneway: [1, 2] },
  { index: 0, w: 4, h: 4, colors: 3, blocks: [4, 6], shapes: { mono: 1, domino: 3, V3: 1 }, flows: [2, 4], ice: [1, 2], locks: [0, 1] },
];

/** The generator keeps most batteries a move or two above the minimum; drain some, so tight ones are covered too. */
function drainSome(p: ReturnType<typeof construct>, rng: () => number) {
  for (const b of p.blocks) if (b.charge !== undefined && rng() < 0.5) b.charge = b.colors.length;
  return p;
}

function crossCheck(list: Spec[], perSpec: number, seed: number): number {
  const rng = mulberry32(seed);
  let checked = 0;
  for (const spec of list) {
    for (let i = 0; i < perSpec; i++) {
      const p = spec.charged ? drainSome(construct(rng, spec), rng) : construct(rng, spec);
      const c = compile(p);
      const ref = bfsPar(c);
      if (ref === undefined) continue; // state space too big for the reference
      const a = solve(c);
      const b = solve(c, undefined, { noPrune: true });
      if (spec.locks) expect(c.hasLocks || !p.gates.some((g) => g.lock !== undefined)).toBe(true);
      expect(a.solvable).toBe(ref !== null);
      expect(b.solvable).toBe(ref !== null);
      if (ref !== null) {
        expect(a.moves.length).toBe(ref);
        expect(b.moves.length).toBe(ref);
        expect(isWon(replay(c, a.moves))).toBe(true);
        // a length cap finds a solution exactly when there is one that short
        expect(solve(c, undefined, { maxLength: ref }).moves.length).toBe(ref);
        expect(solve(c, undefined, { maxLength: ref - 1 }).solvable).toBe(false);
        checked++;
      }
    }
  }
  return checked;
}

describe('solver is exact', () => {
  it('A* with pruning matches brute-force BFS on random small puzzles', () => {
    expect(crossCheck(specs, 25, 1234)).toBeGreaterThan(60);
  }, 120_000);

  it('... and with paint pots (a repaint may be followed by another drag of the same block)', () => {
    expect(crossCheck(paintSpecs, 10, 4321)).toBeGreaterThan(20);
  }, 180_000);

  it('... and with posts (every exit swaps them)', () => {
    expect(crossCheck(postSpecs, 16, 2468)).toBeGreaterThan(30);
  }, 180_000);

  it('... and with batteries', () => {
    expect(crossCheck(chargeSpecs, 20, 9876)).toBeGreaterThan(40);
  }, 180_000);

  it('... and when the last drag of a battery block can still be carried on (free)', () => {
    // reference: carrying on = any drag of that block from the refunded state, else play on as things stand
    const rng = mulberry32(2024);
    let rescued = 0;
    let alive = 0;
    for (const spec of chargeSpecs)
      for (let i = 0; i < 25; i++) {
        const c = compile(drainSome(construct(rng, spec), rng));
        const s0 = initialState(c);
        const ms = legalMoves(c, s0).filter((m) => m.g < 0 && c.blocks[m.b].charge >= 0);
        if (!ms.length) continue;
        const m = ms[Math.floor(rng() * ms.length)];
        const s = applyMove(c, s0, m);
        const refunded = { ...s, used: s0.used };
        const asIs = solve(c, s).solvable;
        const ref = asIs || legalMoves(c, refunded).some((n) => n.b === m.b && solve(c, applyMove(c, refunded, n)).solvable);
        expect(solve(c, s, { free: m.b }).solvable).toBe(ref);
        if (ref) alive++;
        if (ref && !asIs) rescued++;
      }
    expect(alive).toBeGreaterThan(20);
    expect(rescued).toBeGreaterThan(3);
  }, 180_000);

  it('... and with arrow floor', () => {
    expect(crossCheck(flowSpecs, 50, 2468)).toBeGreaterThan(40);
  }, 180_000);
});

describe('dead ends', () => {
  it('only shifting gates can make a solvable level unsolvable (random walks)', () => {
    const rng = mulberry32(77);
    const noShift: Spec[] = specs.slice(0, 3);
    let walks = 0;
    for (const spec of noShift) {
      for (let i = 0; i < 12; i++) {
        const c = compile(construct(rng, spec));
        if (!solve(c).solvable) continue;
        let s = initialState(c);
        for (let k = 0; k < 8; k++) {
          const ms = legalMoves(c, s);
          if (!ms.length) break;
          s = applyMove(c, s, ms[Math.floor(rng() * ms.length)]);
          expect(solve(c, s).solvable).toBe(true);
        }
        walks++;
      }
    }
    expect(walks).toBeGreaterThan(10);
  });
});
