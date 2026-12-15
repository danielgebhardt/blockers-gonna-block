/**
 * The picture and the ant trail around it.
 *
 * The trail runs one cell outside the picture, clockwise on screen: from the
 * anthill below the middle of the bottom edge, left along the bottom, up the
 * left side, across the top and down the right side, back to the anthill.
 * Each step of the trail is a "station" beside one row or column; an ant at a
 * station looks straight in along that row or column and sees the first crumb.
 */
import { colourOf } from './palette';
import type { LevelDef } from './types';

export const EMPTY = -1;

export interface Station {
  /** Position in cell units; the picture spans [0,w] x [0,h]. */
  x: number;
  y: number;
  /** Cells along the line of sight, nearest first. */
  line: number[];
  side: 'bottom' | 'left' | 'top' | 'right';
}

export interface Geometry {
  w: number;
  h: number;
  stations: Station[];
  /** The anthill door, below the first station. */
  door: { x: number; y: number };
}

export function parseArt(art: string[]): { w: number; h: number; cells: Int8Array } {
  const h = art.length;
  const w = Math.max(...art.map((r) => r.length));
  const cells = new Int8Array(w * h).fill(EMPTY);
  art.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      if (ch === '.' || ch === ' ') return;
      const c = colourOf(ch);
      if (c < 0) throw new Error(`unknown crumb '${ch}'`);
      cells[y * w + x] = c;
    });
  });
  return { w, h, cells };
}

const geoCache = new Map<string, Geometry>();

export function geometry(w: number, h: number): Geometry {
  const key = `${w}x${h}`;
  const hit = geoCache.get(key);
  if (hit) return hit;
  const all: Station[] = [];
  const col = (x: number, fromBottom: boolean) =>
    Array.from({ length: h }, (_, i) => (fromBottom ? h - 1 - i : i) * w + x);
  const row = (y: number, fromLeft: boolean) =>
    Array.from({ length: w }, (_, i) => y * w + (fromLeft ? i : w - 1 - i));
  for (let x = w - 1; x >= 0; x--) all.push({ x: x + 0.5, y: h + 0.5, line: col(x, true), side: 'bottom' });
  for (let y = h - 1; y >= 0; y--) all.push({ x: -0.5, y: y + 0.5, line: row(y, true), side: 'left' });
  for (let x = 0; x < w; x++) all.push({ x: x + 0.5, y: -0.5, line: col(x, false), side: 'top' });
  for (let y = 0; y < h; y++) all.push({ x: w + 0.5, y: y + 0.5, line: row(y, false), side: 'right' });
  // start at the middle of the bottom edge (just left of it on even widths)
  const mid = Math.floor((w - 1) / 2);
  const start = w - 1 - mid;
  const stations = [...all.slice(start), ...all.slice(0, start)];
  const g = { w, h, stations, door: { x: w / 2, y: h + 1.7 } };
  geoCache.set(key, g);
  return g;
}

/** The first crumb an ant at this station can see, or -1. */
export function firstVisible(cells: Int8Array, st: Station): number {
  for (const i of st.line) if (cells[i] !== EMPTY) return i;
  return -1;
}

/**
 * One whole lap by a lone squad of colour c with n crumbs to carry, mutating
 * cells. Stops as soon as the squad is full. Returns the crumbs left to carry.
 */
export function lap(cells: Int8Array, g: Geometry, c: number, n: number): number {
  for (const st of g.stations) {
    if (n === 0) break;
    const i = firstVisible(cells, st);
    if (i >= 0 && cells[i] === c) {
      cells[i] = EMPTY;
      n--;
    }
  }
  return n;
}

export function countColours(cells: Int8Array): number[] {
  const out: number[] = [];
  for (const c of cells) if (c !== EMPTY) out[c] = (out[c] ?? 0) + 1;
  return out;
}

/** Throws if the squads don't carry exactly the crumbs in the picture. */
export function checkLevel(lv: Pick<LevelDef, 'art' | 'columns' | 'slots'>) {
  const { cells } = parseArt(lv.art);
  const need = countColours(cells);
  const have: number[] = [];
  for (const col of lv.columns) for (const s of col) have[s.c] = (have[s.c] ?? 0) + s.n;
  const n = Math.max(need.length, have.length);
  for (let c = 0; c < n; c++)
    if ((need[c] ?? 0) !== (have[c] ?? 0)) throw new Error(`colour ${c}: picture has ${need[c] ?? 0}, squads carry ${have[c] ?? 0}`);
  if (lv.slots < 1) throw new Error('needs a resting chamber');
}
