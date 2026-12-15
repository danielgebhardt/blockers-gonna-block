/**
 * Exact solver for the sequential game (one squad on the trail at a time,
 * which a player can always choose to play). A* on the number of taps.
 *
 * State: the plate, how far each tunnel has been used, and the multiset of
 * resting squads. Heuristic: every squad still in a tunnel needs a tap, and
 * every resting squad needs another one (admissible).
 */
import { EMPTY, geometry, lap, parseArt } from './board';
import type { LevelDef, Squad } from './types';

interface Node {
  cells: Int8Array;
  heads: number[];
  rest: [number, number][]; // [colour, crumbs], sorted
  g: number;
  f: number;
  parent: Node | null;
  move: string;
}

const keyOf = (n: Pick<Node, 'cells' | 'heads' | 'rest'>) => {
  let s = '';
  for (const c of n.cells) s += String.fromCharCode(66 + c);
  return `${s}|${n.heads.join(',')}|${n.rest.map((r) => r.join(':')).join(',')}`;
};

const sortRest = (r: [number, number][]) => r.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

class Heap<T> {
  private a: T[] = [];
  constructor(private less: (x: T, y: T) => boolean) {}
  get size() {
    return this.a.length;
  }
  push(x: T) {
    const a = this.a;
    a.push(x);
    let i = a.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (!this.less(a[i], a[p])) break;
      [a[i], a[p]] = [a[p], a[i]];
      i = p;
    }
  }
  pop(): T | undefined {
    const a = this.a;
    if (!a.length) return undefined;
    const top = a[0];
    const last = a.pop()!;
    if (a.length) {
      a[0] = last;
      let i = 0;
      for (;;) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && this.less(a[l], a[m])) m = l;
        if (r < a.length && this.less(a[r], a[m])) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m], a[i]];
        i = m;
      }
    }
    return top;
  }
}

export interface Move {
  move: string;
  cells: Int8Array;
  heads: number[];
  rest: [number, number][];
}

/** Every legal tap from a state, with the state after a lone lap. */
export function moves(
  cells: Int8Array,
  heads: number[],
  rest: [number, number][],
  columns: Squad[][],
  slots: number,
  w: number,
  h: number,
): Move[] {
  const g = geometry(w, h);
  const out: Move[] = [];
  columns.forEach((col, i) => {
    const s = col[heads[i]];
    if (!s) return;
    const c2 = cells.slice();
    const left = lap(c2, g, s.c, s.n);
    if (left > 0 && rest.length >= slots) return; // traffic jam
    const r2 = left > 0 ? sortRest([...rest, [s.c, left]]) : rest;
    const h2 = heads.slice();
    h2[i]++;
    out.push({ move: `t${i}`, cells: c2, heads: h2, rest: r2 });
  });
  rest.forEach(([c, n], j) => {
    if (j > 0 && rest[j - 1][0] === c && rest[j - 1][1] === n) return; // same as previous
    const c2 = cells.slice();
    const left = lap(c2, g, c, n);
    if (left === n) return; // took nothing: pointless
    const r2 = rest.filter((_, k) => k !== j);
    if (left > 0) r2.push([c, left]);
    out.push({ move: `r${c}:${n}`, cells: c2, heads, rest: sortRest(r2) });
  });
  return out;
}

export interface Solution {
  par: number;
  solution: string[];
  expanded: number;
}

export interface SolveFrom {
  cells: Int8Array;
  heads: number[];
  rest: [number, number][];
}

/** Shortest solution from the start, or from a position part-way through. */
export function solve(
  lv: Pick<LevelDef, 'art' | 'columns' | 'slots'>,
  maxNodes = 400000,
  from?: SolveFrom,
): Solution | null | 'limit' {
  const { w, h, cells } = parseArt(lv.art);
  const total = lv.columns.reduce((a, c) => a + c.length, 0);
  const heur = (heads: number[], rest: unknown[]) => total - heads.reduce((a, b) => a + b, 0) + rest.length;
  const start: Node = {
    cells: from ? from.cells.slice() : cells,
    heads: from ? from.heads.slice() : lv.columns.map(() => 0),
    rest: from ? sortRest(from.rest.map((r) => [r[0], r[1]] as [number, number])) : [],
    g: 0,
    f: 0,
    parent: null,
    move: '',
  };
  start.f = heur(start.heads, start.rest);
  const open = new Heap<Node>((a, b) => a.f < b.f || (a.f === b.f && a.g > b.g));
  const seen = new Map<string, number>();
  open.push(start);
  seen.set(keyOf(start), 0);
  let expanded = 0;
  while (open.size) {
    const n = open.pop()!;
    if (n.cells.every((c) => c === EMPTY)) {
      const sol: string[] = [];
      for (let p: Node | null = n; p && p.parent; p = p.parent) sol.push(p.move);
      return { par: n.g, solution: sol.reverse(), expanded };
    }
    if ((seen.get(keyOf(n)) ?? Infinity) < n.g) continue;
    if (++expanded > maxNodes) return 'limit';
    for (const m of moves(n.cells, n.heads, n.rest, lv.columns, lv.slots, w, h)) {
      const g = n.g + 1;
      const k = keyOf(m);
      if ((seen.get(k) ?? Infinity) <= g) continue;
      seen.set(k, g);
      open.push({ ...m, g, f: g + heur(m.heads, m.rest), parent: n, move: m.move });
    }
  }
  return null;
}

type Policy = (opts: { move: Move; eaten: number; done: boolean; fromRest: boolean }[], rnd: () => number) => number;

/** A player who taps anything (except a resting squad that would take nothing). */
const randomPolicy: Policy = (opts, rnd) => Math.floor(rnd() * opts.length);

/**
 * A sensible player with no look-ahead: send a squad that will come home
 * full if there is one, else re-send a resting squad that will take most,
 * else the tunnel squad that takes most. Ties at random.
 */
const greedyPolicy: Policy = (opts, rnd) => {
  const score = (o: (typeof opts)[number]) => (o.done ? 1000 : 0) + (o.fromRest ? 500 : 0) + o.eaten;
  const best = Math.max(...opts.map(score));
  const top = opts.map((o, i) => [o, i] as const).filter(([o]) => score(o) === best);
  return top[Math.floor(rnd() * top.length)][1];
};

function clearRate(lv: Pick<LevelDef, 'art' | 'columns' | 'slots'>, policy: Policy, tries: number, seed: number): number {
  const { w, h, cells } = parseArt(lv.art);
  let s = seed >>> 0 || 1;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  const count = (c: Int8Array) => c.reduce((a, x) => a + (x === EMPTY ? 0 : 1), 0);
  let wins = 0;
  for (let t = 0; t < tries; t++) {
    let cur = cells;
    let heads = lv.columns.map(() => 0);
    let rest: [number, number][] = [];
    // a jam is a tunnel move missing from moves(); the player may still pick it
    for (let guard = 0; guard < 500; guard++) {
      const left = count(cur);
      if (left === 0) {
        wins++;
        break;
      }
      const legal = moves(cur, heads, rest, lv.columns, lv.slots, w, h);
      const jams = lv.columns.filter((col, i) => col[heads[i]] && !legal.some((m) => m.move === `t${i}`)).length;
      const opts = legal.map((m) => ({
        move: m,
        eaten: left - count(m.cells),
        done: m.rest.length <= rest.length && m.move[0] === 't',
        fromRest: m.move[0] === 'r',
      }));
      if (!opts.length) break;
      // the random player may also walk into a jam
      if (policy === randomPolicy && rnd() < jams / (opts.length + jams)) break;
      const m = opts[policy(opts, rnd)].move;
      cur = m.cells;
      heads = m.heads;
      rest = m.rest;
    }
  }
  return wins / tries;
}

/** Share of random tappers who clear the level. */
export const randomClearRate = (lv: Pick<LevelDef, 'art' | 'columns' | 'slots'>, tries = 200, seed = 1) =>
  clearRate(lv, randomPolicy, tries, seed);

/** Share of sensible players without look-ahead who clear the level. */
export const greedyClearRate = (lv: Pick<LevelDef, 'art' | 'columns' | 'slots'>, tries = 40, seed = 1) =>
  clearRate(lv, greedyPolicy, tries, seed);
