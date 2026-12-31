/** Local edits used by the hill climber. Each returns a new puzzle or null. */
import type { Rng } from '../../src/core/rng';
import type { Axis, Puzzle, Side } from '../../src/core/types';
import {
  type Spec,
  clone,
  connected,
  fitsAt,
  gateOk,
  hasFittingGate,
  occupancy,
  pick,
  randInt,
  randomGate,
  randomShape,
  shuffle,
  addClose,
  addCrack,
  addLock,
  addTint,
  addPaint,
  addPost,
  postable,
  chargesOk,
  randomCharge,
  addFlow,
  flowable,
  flowsOk,
  orphan,
  orphanColors,
  orphanCount,
  paintable,
  paintsOk,
  tintable,
  tintsOk,
  addPlate,
  finalColors,
  normalisePlatesLocks,
  staticOk,
} from './construct';

const usedColors = (p: Puzzle) => [...new Set(p.gates.flatMap((g) => g.colors))];
/** Colours a block may take: the gate colours, plus (with paint pots) the orphan colours in use. */
const blockColors = (p: Puzzle) => [...new Set([...usedColors(p), ...(p.paints?.length ? orphanColors(p) : [])])];

function spotsFor(p: Puzzle, cells: [number, number][], skip: number) {
  const occ = occupancy(p, skip);
  const out: [number, number][] = [];
  for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) if (fitsAt(p, cells, x, y, occ)) out.push([x, y]);
  return out;
}

const count = (p: Puzzle, f: (b: Puzzle['blocks'][number]) => boolean) => p.blocks.filter(f).length;

function setCell(p: Puzzle, x: number, y: number, ch: string) {
  p.grid[y] = p.grid[y].slice(0, x) + ch + p.grid[y].slice(x + 1);
}

function blocksFitGrid(p: Puzzle) {
  const occ = new Set<string>();
  for (const b of p.blocks)
    for (const [dx, dy] of b.cells) {
      const x = b.x + dx;
      const y = b.y + dy;
      if (x < 0 || y < 0 || x >= p.w || y >= p.h || p.grid[y][x] !== '.') return false;
      const k = `${x},${y}`;
      if (occ.has(k)) return false;
      occ.add(k);
    }
  return true;
}

function gatesOk(p: Puzzle) {
  return p.gates.every((g) => gateOk(p, g, p.gates));
}

type Op = (rng: Rng, p: Puzzle, spec: Spec) => Puzzle | null;

const ops: [Op, number][] = [
  // move a block
  [
    (rng, p0) => {
      const p = clone(p0);
      const i = randInt(rng, 0, p.blocks.length - 1);
      const s = spotsFor(p, p.blocks[i].cells, i);
      if (!s.length) return null;
      [p.blocks[i].x, p.blocks[i].y] = pick(rng, s);
      return p;
    },
    5,
  ],
  // nudge a block by one cell
  [
    (rng, p0) => {
      const p = clone(p0);
      const i = randInt(rng, 0, p.blocks.length - 1);
      const b = p.blocks[i];
      const [dx, dy] = pick(rng, [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]);
      if (!fitsAt(p, b.cells, b.x + dx, b.y + dy, occupancy(p, i))) return null;
      b.x += dx;
      b.y += dy;
      return p;
    },
    3,
  ],
  // swap positions of two blocks with the same shape, or swap their colours
  [
    (rng, p0) => {
      const p = clone(p0);
      if (p.blocks.length < 2) return null;
      const [i, j] = shuffle(
        rng,
        p.blocks.map((_, k) => k),
      );
      const a = p.blocks[i];
      const b = p.blocks[j];
      [a.colors, b.colors] = [b.colors, a.colors];
      if (!hasFittingGate(p, a.cells, a.colors[0], a.axis) || !hasFittingGate(p, b.cells, b.colors[0], b.axis))
        return null;
      return p;
    },
    3,
  ],
  // reshape a block
  [
    (rng, p0, spec) => {
      const p = clone(p0);
      const i = randInt(rng, 0, p.blocks.length - 1);
      const b = p.blocks[i];
      const cells = randomShape(rng, spec);
      if (!b.colors.every((c) => hasFittingGate(p, cells, c, b.axis))) return null;
      const s = spotsFor(p, cells, i);
      if (!s.length) return null;
      // prefer a spot overlapping the old one
      const near = s.filter(([x, y]) => Math.abs(x - b.x) + Math.abs(y - b.y) <= 1);
      [b.x, b.y] = pick(rng, near.length ? near : s);
      b.cells = cells;
      return p;
    },
    3,
  ],
  // recolour
  [
    (rng, p0) => {
      const p = clone(p0);
      const i = randInt(rng, 0, p.blocks.length - 1);
      const b = p.blocks[i];
      const k = randInt(rng, 0, b.colors.length - 1);
      const opts = blockColors(p).filter(
        (c) => !b.colors.includes(c) && hasFittingGate(p, b.cells, c, b.axis),
      );
      if (!opts.length) return null;
      b.colors[k] = pick(rng, opts);
      return p;
    },
    2,
  ],
  // add / remove a block
  [
    (rng, p0, spec) => {
      const p = clone(p0);
      if (p.blocks.length > spec.blocks[0] && rng() < 0.5) {
        const plain = p.blocks.map((b, i) => [b, i] as const).filter(([b]) => !b.axis && !b.ice && b.charge === undefined && b.colors.length === 1);
        if (!plain.length) return null;
        p.blocks.splice(pick(rng, plain)[1], 1);
        // ice counts may now exceed the blocks that can leave
        for (const b of p.blocks) if (b.ice && b.ice > p.blocks.length - 1) b.ice = p.blocks.length - 1;
        return p;
      }
      if (p.blocks.length >= spec.blocks[1]) return null;
      const cells = randomShape(rng, spec);
      const cols = blockColors(p).filter((c) => hasFittingGate(p, cells, c));
      if (!cols.length) return null;
      const s = spotsFor(p, cells, -1);
      if (!s.length) return null;
      const [x, y] = pick(rng, s);
      p.blocks.push({ cells, x, y, colors: [pick(rng, cols)] });
      return p;
    },
    2,
  ],
  // move / resize a gate
  [
    (rng, p0, spec) => {
      const p = clone(p0);
      const gi = randInt(rng, 0, p.gates.length - 1);
      const g = p.gates[gi];
      const r = rng();
      if (r < 0.4) {
        const others = p.gates.filter((_, k) => k !== gi);
        const ng = randomGate(rng, p, g.colors, others, spec.maxGateLen ?? 3);
        if (!ng) return null;
        p.gates[gi] = ng;
      } else if (r < 0.7) {
        g.start += rng() < 0.5 ? -1 : 1;
      } else {
        g.len += rng() < 0.5 ? -1 : 1;
        if (g.len > (spec.maxGateLen ?? 3)) return null;
        if (rng() < 0.5) g.start -= 0;
      }
      if (!gatesOk(p)) return null;
      // every block layer must still have a gate it fits through
      if (!p.blocks.every((b) => b.colors.every((c) => hasFittingGate(p, b.cells, c, b.axis)))) return null;
      return p;
    },
    3,
  ],
  // walls / voids
  [
    (rng, p0, spec) => {
      const p = clone(p0);
      const kinds: ['#' | ' ', [number, number] | undefined][] = [
        ['#', spec.walls],
        [' ', spec.voids],
      ];
      const av = kinds.filter(([, r]) => r && r[1] > 0);
      if (!av.length) return null;
      const [ch, range] = pick(rng, av);
      const cells: [number, number][] = [];
      for (let y = 0; y < p.h; y++) for (let x = 0; x < p.w; x++) if (p.grid[y][x] === ch) cells.push([x, y]);
      const n = cells.length;
      const r = rng();
      if (r < 0.35 && n > range![0]) {
        const [x, y] = pick(rng, cells);
        setCell(p, x, y, '.');
      } else if (r < 0.7 && n < range![1]) {
        const x = randInt(rng, 0, p.w - 1);
        const y = randInt(rng, 0, p.h - 1);
        if (p.grid[y][x] !== '.') return null;
        if (ch === ' ') {
          // voids must touch the outside or another void
          const nb = [
            [x + 1, y],
            [x - 1, y],
            [x, y + 1],
            [x, y - 1],
          ];
          if (!nb.some(([a, b]) => a < 0 || b < 0 || a >= p.w || b >= p.h || p.grid[b][a] === ' ')) return null;
        }
        setCell(p, x, y, ch);
      } else if (n) {
        const [x, y] = pick(rng, cells);
        setCell(p, x, y, '.');
        const [dx, dy] = pick(rng, [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]);
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= p.w || ny >= p.h || p.grid[ny][nx] !== '.') return null;
        setCell(p, nx, ny, ch);
      } else return null;
      if (!connected(p) || !blocksFitGrid(p) || !gatesOk(p)) return null;
      return p;
    },
    2,
  ],
  // obstacle attributes
  [
    (rng, p0, spec) => {
      const p = clone(p0);
      const choices: string[] = [];
      if (spec.oneway && spec.oneway[1] > 0) choices.push('axis');
      if (spec.ice && spec.ice[1] > 0) choices.push('ice');
      if (spec.layered && spec.layered[1] > 0) choices.push('layer');
      if (spec.shifting && spec.shifting[1] > 0) choices.push('shift');
      if (spec.locks && spec.locks[1] > 0) choices.push('lock');
      if (spec.plates && spec.plates[1] > 0) choices.push('plate');
      if (spec.closing && spec.closing[1] > 0) choices.push('close', 'close');
      if (spec.tints && spec.tints[1] > 0) choices.push('tint', 'tint');
      if (spec.cracks && spec.cracks[1] > 0) choices.push('crack', 'crack');
      if (spec.paints && spec.paints[1] > 0) choices.push('paint', 'paint');
      if (spec.orphans && spec.orphans[1] > 0) choices.push('orphan');
      if (spec.posts && spec.posts[1] > 0) choices.push('post', 'post', 'post');
      if (spec.charged && spec.charged[1] > 0) choices.push('charge', 'charge');
      if (spec.flows && spec.flows[1] > 0) choices.push('flow', 'flow');
      if (!choices.length) return null;
      const what = pick(rng, choices);
      if (what === 'charge') {
        const on = p.blocks.filter((b) => b.charge !== undefined);
        const off = p.blocks.filter((b) => b.charge === undefined && !b.ice);
        const r = rng();
        if (off.length && on.length < spec.charged![1] && (!on.length || r < 0.3)) {
          const b = pick(rng, off);
          b.charge = randomCharge(rng, b);
        } else if (on.length && r < 0.65) {
          // one move more or fewer
          const b = pick(rng, on);
          b.charge! += rng() < 0.6 ? -1 : 1;
          if (b.charge! > b.colors.length + 3) return null;
        } else if (on.length && off.length && r < 0.85) {
          // hand the battery to another block
          delete pick(rng, on).charge;
          const b = pick(rng, off);
          b.charge = randomCharge(rng, b);
        } else if (on.length > spec.charged![0]) delete pick(rng, on).charge;
        else return null;
        return chargesOk(p) ? p : null;
      }
      if (what === 'paint') {
        const pots = p.paints ?? [];
        const n = pots.length;
        const r = rng();
        if (n < spec.paints![1] && (n === 0 || r < 0.3)) {
          if (!addPaint(rng, p, spec.paints![1] - n)) return null;
        } else if (n && r < 0.65) {
          // move one pot cell next to its old spot or anywhere
          const k = randInt(rng, 0, n - 1);
          const [x0, y0, col] = pots[k];
          pots.splice(k, 1);
          const near = rng() < 0.6;
          const [x, y] = near
            ? pick(rng, [[x0 + 1, y0], [x0 - 1, y0], [x0, y0 + 1], [x0, y0 - 1]] as [number, number][])
            : [randInt(rng, 0, p.w - 1), randInt(rng, 0, p.h - 1)];
          if (!paintable(p, x, y)) return null;
          pots.push([x, y, col]);
        } else if (n && r < 0.85) {
          // recolour a pot (and its neighbours of the same colour)
          const k = randInt(rng, 0, n - 1);
          const cols = usedColors(p).filter((c) => c !== pots[k][2]);
          if (!cols.length) return null;
          const col = pick(rng, cols);
          const old = pots[k][2];
          const [x0, y0] = pots[k];
          for (const pc of pots) if (pc[2] === old && Math.abs(pc[0] - x0) + Math.abs(pc[1] - y0) <= 1) pc[2] = col;
        } else if (n > spec.paints![0]) {
          pots.splice(randInt(rng, 0, n - 1), 1);
          if (!pots.length) delete p.paints;
        } else return null;
        return p;
      }
      if (what === 'post') {
        const posts = p.posts ?? [];
        const n = posts.length;
        const r = rng();
        if (n < spec.posts![1] && (n === 0 || r < 0.3)) {
          if (!addPost(rng, p)) return null;
        } else if (n && r < 0.7) {
          // move a post next to its old spot or anywhere
          const k = randInt(rng, 0, n - 1);
          const [x0, y0, phase] = posts[k];
          const [x, y] =
            rng() < 0.6
              ? pick(rng, [[x0 + 1, y0], [x0 - 1, y0], [x0, y0 + 1], [x0, y0 - 1]] as [number, number][])
              : [randInt(rng, 0, p.w - 1), randInt(rng, 0, p.h - 1)];
          if (!postable(p, x, y)) return null;
          posts[k] = [x, y, phase];
        } else if (n && r < 0.88) {
          // swap a post's starting phase
          const t = posts[randInt(rng, 0, n - 1)];
          t[2] = t[2] === 0 ? 1 : 0;
        } else if (n > spec.posts![0]) {
          posts.splice(randInt(rng, 0, n - 1), 1);
          if (!posts.length) delete p.posts;
        } else return null;
        return p;
      }
      if (what === 'flow') {
        const flows = p.flows ?? [];
        const n = flows.length;
        const r = rng();
        if (n < spec.flows![1] && (n === 0 || r < 0.3)) {
          if (!addFlow(rng, p, spec.flows![1] - n)) return null;
        } else if (n && r < 0.6) {
          // move one arrow next to its old spot or anywhere
          const k = randInt(rng, 0, n - 1);
          const [x0, y0, dir] = flows[k];
          flows.splice(k, 1);
          const near = rng() < 0.6;
          const [x, y] = near
            ? pick(rng, [[x0 + 1, y0], [x0 - 1, y0], [x0, y0 + 1], [x0, y0 - 1]] as [number, number][])
            : [randInt(rng, 0, p.w - 1), randInt(rng, 0, p.h - 1)];
          if (!flowable(p, x, y)) return null;
          flows.push([x, y, dir]);
        } else if (n && r < 0.85) {
          // turn an arrow (and, half the time, its neighbours pointing the same way)
          const f = pick(rng, flows);
          const old = f[2];
          const dir = pick(rng, (['N', 'E', 'S', 'W'] as Side[]).filter((d) => d !== old));
          const strip = rng() < 0.5;
          for (const o of flows)
            if (o === f || (strip && o[2] === old && Math.abs(o[0] - f[0]) + Math.abs(o[1] - f[1]) === 1)) o[2] = dir;
        } else if (n > spec.flows![0]) {
          flows.splice(randInt(rng, 0, n - 1), 1);
          if (!flows.length) delete p.flows;
        } else return null;
        return p;
      }
      if (what === 'orphan') {
        const n = orphanCount(p);
        const gate = new Set(usedColors(p));
        if (n < spec.orphans![1] && (n === 0 || rng() < 0.5)) {
          const plain = p.blocks.map((b, i) => [b, i] as const).filter(([b]) => b.colors.length === 1 && gate.has(b.colors[0]));
          if (!plain.length || !orphan(rng, p, pick(rng, plain)[1])) return null;
        } else if (n > spec.orphans![0]) {
          // give an orphan back a gate colour
          const orph = p.blocks.filter((b) => !gate.has(b.colors[0]));
          const b = pick(rng, orph);
          const opts = usedColors(p).filter((c) => hasFittingGate(p, b.cells, c, b.axis));
          if (!opts.length) return null;
          b.colors = [pick(rng, opts)];
        } else return null;
        return p;
      }
      if (what === 'tint') {
        const tints = p.tints ?? [];
        const n = tints.length;
        const r = rng();
        if (n < spec.tints![1] && (n === 0 || r < 0.3)) {
          if (!addTint(rng, p, spec.tints![1] - n)) return null;
        } else if (n && r < 0.6) {
          // move one tinted cell next to its old spot or anywhere
          const k = randInt(rng, 0, n - 1);
          const [x0, y0, col] = tints[k];
          tints.splice(k, 1);
          const near = rng() < 0.6;
          const [x, y] = near
            ? pick(rng, [[x0 + 1, y0], [x0 - 1, y0], [x0, y0 + 1], [x0, y0 - 1]] as [number, number][])
            : [randInt(rng, 0, p.w - 1), randInt(rng, 0, p.h - 1)];
          if (!tintable(p, x, y, col)) return null;
          tints.push([x, y, col]);
        } else if (n && r < 0.8) {
          // recolour a cell (or its whole strip)
          const k = randInt(rng, 0, n - 1);
          const cols = usedColors(p).filter((c) => c !== tints[k][2]);
          if (!cols.length) return null;
          const col = pick(rng, cols);
          const old = tints[k][2];
          const strip = rng() < 0.6;
          for (const tc of tints) {
            const adj = Math.abs(tc[0] - tints[k][0]) + Math.abs(tc[1] - tints[k][1]) <= 2;
            if (tc === tints[k] || (strip && adj && tc[2] === old)) tc[2] = col;
          }
        } else if (n > spec.tints![0]) {
          tints.splice(randInt(rng, 0, n - 1), 1);
          if (!tints.length) delete p.tints;
        } else return null;
        return tintsOk(p) ? p : null;
      }
      if (what === 'crack') {
        const cracks = p.cracks ?? [];
        const n = cracks.length;
        const r = rng();
        if (n < spec.cracks![1] && (n === 0 || r < 0.3)) {
          if (!addCrack(rng, p)) return null;
        } else if (n && r < 0.75) {
          const k = randInt(rng, 0, n - 1);
          const [x0, y0] = cracks[k];
          cracks.splice(k, 1);
          if (!cracks.length) delete p.cracks;
          const near = rng() < 0.6;
          const q = clone(p);
          for (let t = 0; t < 8; t++) {
            if (!addCrack(rng, q)) return null;
            const [x, y] = q.cracks![q.cracks!.length - 1];
            if (!near || Math.abs(x - x0) + Math.abs(y - y0) <= 2) return q;
            q.cracks!.pop();
          }
          return null;
        } else if (n > spec.cracks![0]) {
          cracks.splice(randInt(rng, 0, n - 1), 1);
          if (!cracks.length) delete p.cracks;
        } else return null;
        return p;
      }
      if (what === 'close') {
        const n = p.gates.filter((g) => g.close !== undefined).length;
        const g = pick(rng, p.gates);
        const hi = Math.max(1, p.blocks.length - 1);
        if (g.close !== undefined) {
          const r = rng();
          if (r < 0.65) g.close += rng() < 0.5 ? -1 : 1;
          else if (n > spec.closing![0]) delete g.close;
          else return null;
          if (g.close !== undefined && (g.close < 1 || g.close > hi)) return null;
        } else {
          if (n >= spec.closing![1] || !addClose(rng, p, g)) return null;
        }
        return p;
      }
      if (what === 'lock') {
        const n = p.gates.filter((g) => g.lock !== undefined).length;
        const g = pick(rng, p.gates);
        if (g.lock !== undefined) {
          if (rng() < 0.6) {
            const keys = finalColors(p).filter((c) => c !== g.lock);
            if (!keys.length) return null;
            g.lock = pick(rng, keys);
          } else if (n > spec.locks![0]) delete g.lock;
          else return null;
        } else {
          if (n >= spec.locks![1] || !addLock(rng, p, g)) return null;
        }
        return normalisePlatesLocks(p);
      }
      if (what === 'plate') {
        const n = p.plates?.length ?? 0;
        const r = rng();
        if (n < spec.plates![1] && (n === 0 || r < 0.25)) {
          if (!addPlate(rng, p)) return null;
        } else if (n && r < 0.6) {
          // move a plate
          const k = randInt(rng, 0, n - 1);
          const x = randInt(rng, 0, p.w - 1);
          const y = randInt(rng, 0, p.h - 1);
          if (p.grid[y][x] !== '.' || p.plates!.some(([a, b]) => a === x && b === y)) return null;
          p.plates![k] = [x, y];
        } else if (n && r < 0.85) {
          // re-link a gate to a plate (or unlink, keeping at least one link per plate)
          const g = pick(rng, p.gates);
          g.plate = randInt(rng, 0, n - 1);
        } else if (n > spec.plates![0]) {
          const k = randInt(rng, 0, n - 1);
          for (const g of p.gates) if (g.plate === k) delete g.plate;
        } else return null;
        normalisePlatesLocks(p);
        if ((p.plates?.length ?? 0) < spec.plates![0]) return null;
        return p;
      }
      const i = randInt(rng, 0, p.blocks.length - 1);
      const b = p.blocks[i];
      if (what === 'axis') {
        const n = count(p, (x) => !!x.axis);
        if (b.axis) {
          const r = rng();
          if (r < 0.5) b.axis = b.axis === 'h' ? 'v' : 'h';
          else if (n > spec.oneway![0]) delete b.axis;
          else return null;
        } else {
          if (n >= spec.oneway![1]) return null;
          // pick an axis with a usable gate on the block's line; else slide the block onto one
          const axes: Axis[] = rng() < 0.5 ? ['h', 'v'] : ['v', 'h'];
          let ok = false;
          for (const ax of axes) {
            b.axis = ax;
            if (staticOk(p)) {
              ok = true;
              break;
            }
          }
          if (!ok) {
            const spots = shuffle(rng, spotsFor(p, b.cells, i));
            for (const [x, y] of spots) {
              [b.x, b.y] = [x, y];
              if (staticOk(p)) {
                ok = true;
                break;
              }
            }
          }
          if (!ok) return null;
        }
        if (!b.colors.every((c) => hasFittingGate(p, b.cells, c, b.axis))) return null;
      } else if (what === 'ice') {
        const n = count(p, (x) => !!x.ice);
        if (b.ice) {
          const r = rng();
          if (r < 0.6) b.ice += rng() < 0.5 ? -1 : 1;
          else if (n > spec.ice![0]) delete b.ice;
          else return null;
          if (b.ice !== undefined && (b.ice < 1 || b.ice > p.blocks.length - 1)) return null;
        } else {
          if (n >= spec.ice![1]) return null;
          b.ice = randInt(rng, 1, Math.min(4, p.blocks.length - 1));
        }
      } else if (what === 'layer') {
        const n = count(p, (x) => x.colors.length > 1);
        if (b.colors.length > 1) {
          const r = rng();
          if (r < 0.5) {
            const opts = usedColors(p).filter((c) => c !== b.colors[1] && hasFittingGate(p, b.cells, c, b.axis));
            if (!opts.length) return null;
            b.colors[0] = pick(rng, opts);
          } else if (n > spec.layered![0]) b.colors = [b.colors[1]];
          else return null;
        } else {
          if (n >= spec.layered![1]) return null;
          const opts = usedColors(p).filter((c) => c !== b.colors[0] && hasFittingGate(p, b.cells, c, b.axis));
          if (!opts.length) return null;
          b.colors = [pick(rng, opts), b.colors[0]];
          if (b.charge !== undefined) b.charge++; // the peel uses one
        }
      } else {
        const gi = randInt(rng, 0, p.gates.length - 1);
        const g = p.gates[gi];
        const n = p.gates.filter((x) => x.colors.length > 1).length;
        const cols = usedColors(p);
        if (g.colors.length > 1) {
          const r = rng();
          if (r < 0.5) {
            // change one colour in the cycle
            const k = randInt(rng, 0, g.colors.length - 1);
            const opts = cols.filter((c) => !g.colors.includes(c));
            if (!opts.length) return null;
            g.colors[k] = pick(rng, opts);
          } else if (r < 0.75) {
            // rotate cycle (changes the starting colour)
            g.colors.push(g.colors.shift()!);
          } else if (n > spec.shifting![0]) g.colors = [g.colors[0]];
          else return null;
        } else {
          if (n >= spec.shifting![1]) return null;
          const opts = cols.filter((c) => c !== g.colors[0]);
          if (!opts.length) return null;
          g.colors = [g.colors[0], pick(rng, opts)];
        }
        if (!p.blocks.every((b) => b.colors.every((c) => hasFittingGate(p, b.cells, c, b.axis)))) return null;
      }
      return p;
    },
    4,
  ],
];

export function mutate(rng: Rng, p: Puzzle, spec: Spec): Puzzle {
  const tot = ops.reduce((a, [, w]) => a + w, 0);
  for (let t = 0; t < 50; t++) {
    let r = rng() * tot;
    let op = ops[0][0];
    for (const [o, w] of ops) {
      r -= w;
      if (r < 0) {
        op = o;
        break;
      }
    }
    const q = op(rng, p, spec);
    if (!q) continue;
    if (q.tints || q.cracks || q.paints || q.flows || q.posts) normalisePlatesLocks(q);
    if (staticOk(q) && tintsOk(q) && paintsOk(q) && flowsOk(q) && chargesOk(q)) return q;
  }
  return p;
}

/** Remove gates no block can ever use (static gates whose colour no block has). */
export function pruneGates(p: Puzzle): Puzzle {
  const q = clone(p);
  // a gate in a paint pot's colour can be used by any block once repainted
  const cols = new Set([...q.blocks.flatMap((b) => b.colors), ...(q.paints ?? []).map((t) => t[2])]);
  q.gates = q.gates.filter((g) => g.colors.length > 1 || cols.has(g.colors[0]));
  return normalisePlatesLocks(q);
}
