import { describe, expect, it } from 'vitest';
import {
  applyMove,
  checkMove,
  compile,
  fromMove,
  initialState,
  isWon,
  legalMoves,
  replay,
} from '../src/core/engine';
import { solve } from '../src/core/solver';
import type { Puzzle } from '../src/core/types';

const I2H: [number, number][] = [
  [0, 0],
  [1, 0],
];
const ONE: [number, number][] = [[0, 0]];

describe('engine basics', () => {
  // 4x3 board, red 1x2 on row 0, gate red on east rows 0..0
  const p: Puzzle = {
    w: 4,
    h: 3,
    grid: ['....', '....', '....'],
    blocks: [{ cells: I2H, x: 0, y: 0, colors: [0] }],
    gates: [{ side: 'E', start: 0, len: 1, colors: [0] }],
  };

  it('a block can reach any free anchor and exit through a matching gate', () => {
    const c = compile(p);
    const s = initialState(c);
    const moves = legalMoves(c, s);
    // 3 cols x 3 rows of anchors = 9, minus the start = 8 repositions + 1 exit
    expect(moves.filter((m) => m.g < 0)).toHaveLength(8);
    expect(moves.filter((m) => m.g >= 0)).toHaveLength(1);
    const exit = moves.find((m) => m.g >= 0)!;
    expect(exit.a).toBe(2); // x=2,y=0 touches the east edge
    expect(isWon(applyMove(c, s, exit))).toBe(true);
  });

  it('gate width must fit the block', () => {
    const c = compile({ ...p, blocks: [{ cells: [[0, 0], [0, 1]], x: 0, y: 0, colors: [0] }] });
    const s = initialState(c);
    expect(legalMoves(c, s).some((m) => m.g >= 0)).toBe(false);
    expect(solve(c).solvable).toBe(false);
  });

  it('colour must match', () => {
    const c = compile({ ...p, blocks: [{ cells: I2H, x: 0, y: 0, colors: [1] }] });
    expect(solve(c).solvable).toBe(false);
  });

  it('blocks stop each other and walls block movement', () => {
    const c = compile({
      w: 4,
      h: 1,
      grid: ['..#.'],
      blocks: [
        { cells: ONE, x: 0, y: 0, colors: [0] },
        { cells: ONE, x: 1, y: 0, colors: [1] },
      ],
      gates: [{ side: 'W', start: 0, len: 1, colors: [1] }],
    });
    const s = initialState(c);
    // block 0 is boxed in (wall at 2 stops block 1 from making space); block 1 can't pass block 0
    expect(legalMoves(c, s)).toHaveLength(0);
    expect(solve(c).solvable).toBe(false);
  });

  it('exit sweep needs free cells (L shape passing a notch)', () => {
    // L: cells (0,1),(1,1),(1,0) — the (0,0) cell above the foot must be free to exit north
    const L: [number, number][] = [
      [1, 0],
      [0, 1],
      [1, 1],
    ];
    const base: Puzzle = {
      w: 2,
      h: 2,
      grid: ['..', '..'],
      blocks: [{ cells: L, x: 0, y: 0, colors: [0] }],
      gates: [{ side: 'N', start: 0, len: 2, colors: [0] }],
    };
    expect(solve(compile(base)).moves).toHaveLength(1);
    const notched = { ...base, grid: ['#.', '..'] };
    expect(solve(compile(notched)).solvable).toBe(false);
  });

  it('one-way blocks only move along their axis, and only exit along it', () => {
    const c = compile({
      w: 3,
      h: 3,
      grid: ['...', '...', '...'],
      blocks: [{ cells: ONE, x: 1, y: 1, colors: [0], axis: 'h' }],
      gates: [{ side: 'N', start: 0, len: 3, colors: [0] }],
    });
    const s = initialState(c);
    expect(legalMoves(c, s).map((m) => m.a).sort()).toEqual([3, 5]);
    expect(solve(c).solvable).toBe(false);
  });

  it('ice blocks wait for exits', () => {
    const c = compile({
      w: 3,
      h: 1,
      grid: ['...'],
      blocks: [
        { cells: ONE, x: 0, y: 0, colors: [0], ice: 1 },
        { cells: ONE, x: 2, y: 0, colors: [1] },
      ],
      gates: [
        { side: 'W', start: 0, len: 1, colors: [0] },
        { side: 'E', start: 0, len: 1, colors: [1] },
      ],
    });
    const s = initialState(c);
    expect(legalMoves(c, s).every((m) => m.b === 1)).toBe(true);
    const r = solve(c);
    expect(r.moves.map((m) => m.b)).toEqual([1, 0]);
  });

  it('layered blocks peel and stay, then leave through the core colour', () => {
    const c = compile({
      w: 3,
      h: 1,
      grid: ['...'],
      blocks: [{ cells: ONE, x: 1, y: 0, colors: [0, 1] }],
      gates: [
        { side: 'W', start: 0, len: 1, colors: [0] },
        { side: 'E', start: 0, len: 1, colors: [1] },
      ],
    });
    const r = solve(c);
    expect(r.moves).toEqual([
      { b: 0, x: 0, y: 0, g: 0 },
      { b: 0, x: 2, y: 0, g: 1 },
    ]);
  });

  it('shifting gates advance on every exit', () => {
    // one gate cycling red->blue; two blocks: blue must wait for red to leave first
    const c = compile({
      w: 3,
      h: 1,
      grid: ['...'],
      blocks: [
        { cells: ONE, x: 0, y: 0, colors: [1] },
        { cells: ONE, x: 2, y: 0, colors: [0] },
      ],
      gates: [{ side: 'E', start: 0, len: 1, colors: [0, 1] }],
    });
    const s = initialState(c);
    expect(checkMove(c, s, fromMove(c, { b: 0, x: 1, y: 0, g: 0 }))).toBeTruthy();
    const r = solve(c);
    expect(r.moves.map((m) => m.b)).toEqual([1, 0]);
    expect(isWon(replay(c, r.moves))).toBe(true);
  });
});

describe('padlocks and pressure plates', () => {
  const ONE1: [number, number][] = [[0, 0]];
  it('a padlocked gate opens once a block of the key colour has left', () => {
    // red must leave west first; then blue's east gate (locked red) opens
    const c = compile({
      w: 3,
      h: 1,
      grid: ['...'],
      blocks: [
        { cells: ONE1, x: 0, y: 0, colors: [0] },
        { cells: ONE1, x: 2, y: 0, colors: [1] },
      ],
      gates: [
        { side: 'W', start: 0, len: 1, colors: [0] },
        { side: 'E', start: 0, len: 1, colors: [1], lock: 0 },
      ],
    });
    const s = initialState(c);
    expect(legalMoves(c, s).filter((m) => m.g >= 0).map((m) => m.b)).toEqual([0]);
    expect(solve(c).moves.map((m) => m.b)).toEqual([0, 1]);
  });

  it('a peeled shell does not count as the key; only the final colour does', () => {
    const c = compile({
      w: 3,
      h: 1,
      grid: ['...'],
      blocks: [{ cells: ONE1, x: 1, y: 0, colors: [0, 1] }],
      gates: [
        { side: 'W', start: 0, len: 1, colors: [0] },
        { side: 'E', start: 0, len: 1, colors: [1], lock: 0 },
      ],
    });
    expect(solve(c).solvable).toBe(false);
  });

  it('a barred gate opens only while ANOTHER block stands on its plate', () => {
    const base: Puzzle = {
      w: 3,
      h: 2,
      grid: ['...', '...'],
      blocks: [
        { cells: ONE1, x: 0, y: 0, colors: [0] },
        { cells: ONE1, x: 2, y: 1, colors: [1] },
      ],
      gates: [
        { side: 'E', start: 0, len: 1, colors: [0], plate: 0 },
        { side: 'W', start: 1, len: 1, colors: [1] },
      ],
      plates: [[1, 1]],
    };
    const c = compile(base);
    // red alone can't hold its own door; blue must stand on the plate first
    const r = solve(c);
    expect(r.moves.length).toBe(3);
    expect(r.moves[0]).toEqual({ b: 1, x: 1, y: 1 });
    // a block on the plate that is itself leaving doesn't hold the door
    const self = compile({ ...base, blocks: [{ cells: ONE1, x: 1, y: 1, colors: [0] }], gates: [{ side: 'E', start: 1, len: 1, colors: [0], plate: 0 }] });
    expect(solve(self).solvable).toBe(false);
  });
});

describe('closing gates', () => {
  const ONE2: [number, number][] = [[0, 0]];
  // red and blue monos; red's gate lets one block out in total, then shuts
  const base: Puzzle = {
    w: 3,
    h: 2,
    grid: ['...', '...'],
    blocks: [
      { cells: ONE2, x: 0, y: 0, colors: [0] },
      { cells: ONE2, x: 0, y: 1, colors: [1] },
    ],
    gates: [
      { side: 'E', start: 0, len: 1, colors: [0], close: 1 },
      { side: 'E', start: 1, len: 1, colors: [1] },
    ],
  };

  it('a closing gate shuts for good once its count of blocks has left (through any gate)', () => {
    const c = compile(base);
    expect(c.nonMonotone).toBe(true);
    // red must go first: it can use its own gate as the one exit it allows
    const r = solve(c);
    expect(r.solvable).toBe(true);
    expect(r.moves.length).toBe(2);
    expect(r.moves[0].b).toBe(0);
    // blue first shuts red's gate: dead end
    let s = initialState(c);
    s = applyMove(c, s, fromMove(c, { b: 1, x: 2, y: 1, g: 1 }));
    expect(checkMove(c, s, fromMove(c, { b: 0, x: 2, y: 0, g: 0 }))).toBe('gate has closed');
    expect(solve(c, s).solvable).toBe(false);
  });

  it('peeling a shell does not count towards closing', () => {
    // a shell peel (blue shell over red core) at the east edge, then red out through the closing gate
    const p: Puzzle = {
      ...base,
      blocks: [{ cells: ONE2, x: 0, y: 0, colors: [1, 0] }],
      gates: [
        { side: 'E', start: 0, len: 1, colors: [0], close: 1 },
        { side: 'N', start: 0, len: 3, colors: [1] },
      ],
    };
    const c = compile(p);
    const r = solve(c);
    expect(r.moves.length).toBe(2);
    expect(isWon(replay(c, r.moves))).toBe(true);
  });

  it('without the closing count the level is easier (audit neutralises it)', () => {
    const p: Puzzle = JSON.parse(JSON.stringify(base));
    delete p.gates[0].close;
    let s = initialState(compile(p));
    const c = compile(p);
    s = applyMove(c, s, fromMove(c, { b: 1, x: 2, y: 1, g: 1 }));
    expect(solve(c, s).solvable).toBe(true);
  });
});
