/**
 * Obstacle audit: an obstacle only earns its place if the level is different
 * without it. Each obstacle is neutralised in turn and the level re-solved.
 *
 *  - wall / void component  -> turned into floor
 *  - one-way block          -> moves freely
 *  - frozen block           -> ice removed
 *  - shifting gate          -> stuck on its first colour
 *  - padlock                -> removed
 *  - pressure plate         -> removed (its gates always open)
 *  - closing gate           -> never closes
 *  - tinted floor patch     -> plain floor (4-connected cells of one colour)
 *  - cracked floor patch    -> solid floor (4-connected cracks)
 *  - battery                -> removed (the block can move as often as it likes)
 *  - paint pot              -> plain floor (4-connected cells of one colour)
 *  - post                   -> plain floor (4-connected posts of one phase)
 *  - post swapping          -> every post stays as it starts (up = wall, down =
 *                              floor), so the swap itself has to matter
 *  - arrow floor patch      -> plain floor, and (separately) wall: an arrow that
 *                              plays like either isn't earning its place
 *                              (4-connected cells pointing the same way)
 *  - layered block          -> replaced by a plain block of its core colour,
 *                              and (separately) of its shell colour
 *
 * Verdict: the obstacle matters if neutralising it changes par (or makes the
 * level unsolvable). For layered blocks the shell always costs its own peel
 * move, so it must cost MORE than that: par > neutral par + 1 for both
 * plain-colour versions.
 */
import { compile } from './engine';
import { solve } from './solver';
import type { Puzzle } from './types';

export interface Obstacle {
  name: string;
  kind: 'wall' | 'axis' | 'ice' | 'layer' | 'shift' | 'lock' | 'plate' | 'close' | 'tint' | 'crack' | 'paint' | 'flow' | 'charge' | 'post' | 'swap';
  variants: Puzzle[];
}

const clonePuzzle = (p: Puzzle): Puzzle => JSON.parse(JSON.stringify(p));

/** 4-connected components of non-floor cells. Void and walls separately. */
export function obstacleComponents(p: Puzzle): { ch: string; cells: [number, number][] }[] {
  const seen = new Set<number>();
  const out: { ch: string; cells: [number, number][] }[] = [];
  for (let y = 0; y < p.h; y++)
    for (let x = 0; x < p.w; x++) {
      const ch = p.grid[y][x];
      if (ch === '.' || seen.has(y * p.w + x)) continue;
      const cells: [number, number][] = [];
      const st = [[x, y]];
      seen.add(y * p.w + x);
      while (st.length) {
        const [cx, cy] = st.pop()!;
        cells.push([cx, cy]);
        for (const [nx, ny] of [
          [cx + 1, cy],
          [cx - 1, cy],
          [cx, cy + 1],
          [cx, cy - 1],
        ]) {
          if (nx < 0 || ny < 0 || nx >= p.w || ny >= p.h) continue;
          if (p.grid[ny][nx] !== ch || seen.has(ny * p.w + nx)) continue;
          seen.add(ny * p.w + nx);
          st.push([nx, ny]);
        }
      }
      out.push({ ch, cells });
    }
  return out;
}

/** 4-connected groups of cells (indices into `cells`) where `same(a, b)` links neighbours. */
export function patches<T extends [number, number, ...unknown[]]>(cells: T[], same: (a: T, b: T) => boolean = () => true): number[][] {
  const seen = new Set<number>();
  const out: number[][] = [];
  cells.forEach((_, i) => {
    if (seen.has(i)) return;
    const grp = [i];
    seen.add(i);
    for (let k = 0; k < grp.length; k++) {
      const a = cells[grp[k]];
      cells.forEach((b, j) => {
        if (seen.has(j) || Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) !== 1 || !same(a, b)) return;
        seen.add(j);
        grp.push(j);
      });
    }
    out.push(grp);
  });
  return out;
}

export function listObstacles(p: Puzzle): Obstacle[] {
  const obs: Obstacle[] = [];
  for (const comp of obstacleComponents(p)) {
    const v = clonePuzzle(p);
    for (const [x, y] of comp.cells) v.grid[y] = v.grid[y].slice(0, x) + '.' + v.grid[y].slice(x + 1);
    const [x0, y0] = comp.cells[0];
    obs.push({ name: `${comp.ch === '#' ? 'wall' : 'void'}@${x0},${y0}`, kind: 'wall', variants: [v] });
  }
  p.blocks.forEach((b, i) => {
    if (b.axis) {
      const v = clonePuzzle(p);
      delete v.blocks[i].axis;
      obs.push({ name: `oneway#${i}`, kind: 'axis', variants: [v] });
    }
    if (b.ice) {
      const v = clonePuzzle(p);
      delete v.blocks[i].ice;
      obs.push({ name: `ice#${i}`, kind: 'ice', variants: [v] });
    }
    if (b.charge !== undefined) {
      const v = clonePuzzle(p);
      delete v.blocks[i].charge;
      obs.push({ name: `charge#${i}`, kind: 'charge', variants: [v] });
    }
    if (b.colors.length > 1) {
      const core = clonePuzzle(p);
      core.blocks[i].colors = [b.colors[b.colors.length - 1]];
      const shell = clonePuzzle(p);
      shell.blocks[i].colors = [b.colors[0]];
      obs.push({ name: `layer#${i}`, kind: 'layer', variants: [core, shell] });
    }
  });
  p.gates.forEach((g, i) => {
    if (g.colors.length > 1) {
      const v = clonePuzzle(p);
      v.gates[i].colors = [g.colors[0]];
      obs.push({ name: `shift#${i}`, kind: 'shift', variants: [v] });
    }
    if (g.lock !== undefined) {
      const v = clonePuzzle(p);
      delete v.gates[i].lock;
      obs.push({ name: `lock#${i}`, kind: 'lock', variants: [v] });
    }
    if (g.close !== undefined) {
      const v = clonePuzzle(p);
      delete v.gates[i].close;
      obs.push({ name: `close#${i}`, kind: 'close', variants: [v] });
    }
  });
  (p.plates ?? []).forEach((_, k) => {
    const v = clonePuzzle(p);
    for (const g of v.gates) {
      if (g.plate === k) delete g.plate;
      else if (g.plate !== undefined && g.plate > k) g.plate--;
    }
    v.plates = v.plates!.filter((_, j) => j !== k);
    if (!v.plates.length) delete v.plates;
    obs.push({ name: `plate#${k}`, kind: 'plate', variants: [v] });
  });
  const tints = p.tints ?? [];
  for (const grp of patches(tints, (a, b) => a[2] === b[2])) {
    const v = clonePuzzle(p);
    v.tints = tints.filter((_, j) => !grp.includes(j));
    if (!v.tints.length) delete v.tints;
    const [x, y] = tints[grp[0]];
    obs.push({ name: `tint@${x},${y}`, kind: 'tint', variants: [v] });
  }
  const cracks = p.cracks ?? [];
  for (const grp of patches(cracks)) {
    const v = clonePuzzle(p);
    v.cracks = cracks.filter((_, j) => !grp.includes(j));
    if (!v.cracks.length) delete v.cracks;
    const [x, y] = cracks[grp[0]];
    obs.push({ name: `crack@${x},${y}`, kind: 'crack', variants: [v] });
  }
  const paints = p.paints ?? [];
  for (const grp of patches(paints, (a, b) => a[2] === b[2])) {
    const v = clonePuzzle(p);
    v.paints = paints.filter((_, j) => !grp.includes(j));
    if (!v.paints.length) delete v.paints;
    const [x, y] = paints[grp[0]];
    obs.push({ name: `paint@${x},${y}`, kind: 'paint', variants: [v] });
  }
  const posts = p.posts ?? [];
  for (const grp of patches(posts, (a, b) => a[2] === b[2])) {
    const v = clonePuzzle(p);
    v.posts = posts.filter((_, j) => !grp.includes(j));
    if (!v.posts.length) delete v.posts;
    const [x, y] = posts[grp[0]];
    obs.push({ name: `post@${x},${y}`, kind: 'post', variants: [v] });
  }
  if (posts.length) {
    const v = clonePuzzle(p);
    delete v.posts;
    const under = new Set(p.blocks.flatMap((b) => b.cells.map(([dx, dy]) => `${b.x + dx},${b.y + dy}`)));
    for (const [x, y, phase] of posts)
      if (phase === 1 && !under.has(`${x},${y}`)) v.grid[y] = v.grid[y].slice(0, x) + '#' + v.grid[y].slice(x + 1);
    obs.push({ name: 'posts-swap', kind: 'swap', variants: [v] });
  }
  const flows = p.flows ?? [];
  for (const grp of patches(flows, (a, b) => a[2] === b[2])) {
    const v = clonePuzzle(p);
    v.flows = flows.filter((_, j) => !grp.includes(j));
    if (!v.flows.length) delete v.flows;
    const wall = clonePuzzle(v);
    for (const j of grp) {
      const [x, y] = flows[j];
      wall.grid[y] = wall.grid[y].slice(0, x) + '#' + wall.grid[y].slice(x + 1);
    }
    const [x, y] = flows[grp[0]];
    obs.push({ name: `flow@${x},${y}`, kind: 'flow', variants: [v, wall] });
  }
  return obs;
}

export interface AuditEntry {
  obstacle: string;
  kind: Obstacle['kind'];
  /**
   * Par of each neutralised variant (null = unsolvable, undefined = gave up).
   * An arrow's wall variant only asks whether par still holds: a wall allows
   * nothing the arrow didn't, so it can only be longer, and that is null too.
   */
  pars: (number | null | undefined)[];
  matters: boolean;
}

export function auditPuzzle(p: Puzzle, par: number, maxNodes = 400_000, stopOnFail = false): AuditEntry[] {
  const out: AuditEntry[] = [];
  for (const o of listObstacles(p)) {
    const pars = o.variants.map((v, k) => {
      let c;
      try {
        c = compile(v);
      } catch {
        return null;
      }
      const r = solve(c, undefined, { maxNodes, ...(o.kind === 'flow' && k === 1 ? { maxLength: par } : {}) });
      if (r.solvable === null) return undefined;
      return r.solvable ? r.moves.length : null;
    });
    let matters: boolean;
    if (o.kind === 'layer') matters = pars.every((q) => q === null || (q !== undefined && par > q + 1));
    else matters = pars.every((q) => q === null || (q !== undefined && q !== par));
    out.push({ obstacle: o.name, kind: o.kind, pars, matters });
    if (stopOnFail && !matters) break;
  }
  return out;
}
