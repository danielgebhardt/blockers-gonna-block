import { describe, expect, it } from 'vitest';
import {
  applyMove,
  chargeLeft,
  arrowsAllow,
  checkMove,
  dragPath,
  compile,
  fromMove,
  initialState,
  isWon,
  legalMoves,
  reachable,
  fillOccupancy,
  stateKey,
  HOLE,
  exitFrom,
  type State,
} from '../src/core/engine';
import { replay } from '../src/core/engine';
import { Session } from '../src/core/session';
import { auditPuzzle, listObstacles } from '../src/core/audit';
import { levelHash } from '../src/core/levelhash';
import type { LevelDef } from '../src/core/types';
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

describe('tinted floor', () => {
  const ONE1: [number, number][] = [[0, 0]];
  // a 3x3 box; the middle of the top row is tinted blue
  const base: Puzzle = {
    w: 3,
    h: 3,
    grid: ['...', '...', '...'],
    blocks: [
      { cells: ONE1, x: 0, y: 0, colors: [0] },
      { cells: ONE1, x: 0, y: 2, colors: [1] },
    ],
    gates: [
      { side: 'E', start: 0, len: 1, colors: [0] },
      { side: 'E', start: 2, len: 1, colors: [1] },
    ],
    tints: [[1, 0, 1]],
  };

  it('only blocks of its colour can move onto it', () => {
    const c = compile(base);
    const s = initialState(c);
    fillOccupancy(c, s);
    const red = Array.from(reachable(c, s, 0));
    expect(red).not.toContain(1); // (1,0) is blue floor
    expect(red).toContain(2); // red goes round underneath
    fillOccupancy(c, s);
    expect(Array.from(reachable(c, s, 1))).toContain(1);
    expect(checkMove(c, s, fromMove(c, { b: 0, x: 1, y: 0 }))).toBe('target not reachable');
  });

  it('a block cannot start on floor of another colour', () => {
    const p: Puzzle = JSON.parse(JSON.stringify(base));
    p.tints = [[0, 0, 1]];
    expect(() => compile(p)).toThrow();
  });

  it('a peeled core may walk off floor tinted its shell colour, but not back on', () => {
    const p: Puzzle = {
      w: 3,
      h: 1,
      grid: ['...'],
      blocks: [{ cells: ONE1, x: 2, y: 0, colors: [1, 0] }],
      gates: [
        { side: 'E', start: 0, len: 1, colors: [1] },
        { side: 'W', start: 0, len: 1, colors: [0] },
      ],
      tints: [[2, 0, 1]],
    };
    const c = compile(p);
    expect(c.mayDeadEnd).toBe(true);
    let s = applyMove(c, initialState(c), fromMove(c, { b: 0, x: 2, y: 0, g: 0 }));
    expect(s.layer[0]).toBe(1);
    s = applyMove(c, s, fromMove(c, { b: 0, x: 1, y: 0 }));
    expect(checkMove(c, s, fromMove(c, { b: 0, x: 2, y: 0 }))).toBe('target not reachable');
    expect(solve(c).moves.length).toBe(2);
  });

  it('each tinted patch is an obstacle', () => {
    const p: Puzzle = { ...base, tints: [[1, 0, 1], [2, 0, 1], [1, 1, 0]] };
    expect(compile(p).hasTints).toBe(true);
    expect(listObstacles(p).filter((o) => o.kind === 'tint').map((o) => o.name)).toEqual(['tint@1,0', 'tint@1,1']);
  });
});

describe('cracked floor', () => {
  const ONE1: [number, number][] = [[0, 0]];
  // 4x1 corridor with a crack at x=1; red mono at x=0
  const p: Puzzle = {
    w: 4,
    h: 1,
    grid: ['....'],
    blocks: [{ cells: ONE1, x: 0, y: 0, colors: [0] }],
    gates: [{ side: 'E', start: 0, len: 1, colors: [0] }],
    cracks: [[1, 0]],
  };

  it('passing over a crack mid-drag is safe', () => {
    const c = compile(p);
    const s = applyMove(c, initialState(c), fromMove(c, { b: 0, x: 3, y: 0 }));
    expect(s.crumbled).toBe(0);
  });

  it('a crack collapses once a block resting on it moves off', () => {
    const c = compile(p);
    let s = applyMove(c, initialState(c), fromMove(c, { b: 0, x: 1, y: 0 }));
    expect(s.crumbled).toBe(0);
    s = applyMove(c, s, fromMove(c, { b: 0, x: 2, y: 0 }));
    expect(s.crumbled).toBe(1);
    expect(fillOccupancy(c, s)[1]).toBe(HOLE);
    // no way back across the hole
    expect(checkMove(c, s, fromMove(c, { b: 0, x: 0, y: 0 }))).toBe('target not reachable');
    expect(stateKey(c, s)).not.toBe(stateKey(c, { ...s, crumbled: 0 }));
  });

  it('leaving the board from a crack collapses it too; a peel in place does not', () => {
    const q: Puzzle = { ...p, cracks: [[3, 0]], blocks: [{ cells: ONE1, x: 3, y: 0, colors: [1, 0] }], gates: [{ side: 'E', start: 0, len: 1, colors: [1, 0] }] };
    const c = compile(q);
    let s = applyMove(c, initialState(c), fromMove(c, { b: 0, x: 3, y: 0, g: 0 })); // shell peels (gate cycles to red)
    expect(s.crumbled).toBe(0);
    s = applyMove(c, s, fromMove(c, { b: 0, x: 3, y: 0, g: 0 }));
    expect(isWon(s)).toBe(true);
    expect(s.crumbled).toBe(1);
  });

  it('a hole can cut a block off (dead end) and the solver plans round it', () => {
    // blue on the crack must leave east before red crosses; red parked on the crack would wall blue in
    const q: Puzzle = {
      w: 3,
      h: 1,
      grid: ['...'],
      blocks: [
        { cells: ONE1, x: 0, y: 0, colors: [1] },
        { cells: ONE1, x: 2, y: 0, colors: [0] },
      ],
      gates: [
        { side: 'W', start: 0, len: 1, colors: [0] },
        { side: 'E', start: 0, len: 1, colors: [1] },
      ],
      cracks: [[1, 0]],
    };
    const c = compile(q);
    expect(c.mayDeadEnd).toBe(true);
    expect(solve(c).solvable).toBe(false); // they can never pass each other in a corridor
    const open: Puzzle = { ...q, h: 2, grid: ['...', '.#.'], cracks: [[1, 0]] };
    const co = compile(open);
    const r = solve(co);
    expect(r.solvable).toBe(true);
    expect(isWon(replay(co, r.moves))).toBe(true);
  });

  it('dragging a block back home after a crack gave way still counts as a move', () => {
    const level = { ...p, id: 't-01', index: 1, set: 1, pos: 1, name: 't', par: 1, solution: [], stats: {} } as unknown as LevelDef;
    const ses = new Session(level);
    const c = ses.c;
    expect(ses.play({ b: 0, a: 1, g: -1 })).toBe(true); // stop on the crack
    expect(ses.moves).toBe(1);
    // same block, same move, back home: the crack collapses, so the move stands
    expect(ses.play({ b: 0, a: 0, g: -1 })).toBe(true);
    expect(ses.moves).toBe(1);
    expect(ses.state.crumbled).toBe(1);
    expect(c.hasCracks).toBe(true);
  });
});

describe('paint pots', () => {
  const ONE1: [number, number][] = [[0, 0]];
  // 4x1 corridor: red mono at x=0, a blue pot at x=2, a blue gate east. Red has no gate: it must be painted.
  const p: Puzzle = {
    w: 4,
    h: 1,
    grid: ['....'],
    blocks: [{ cells: ONE1, x: 0, y: 0, colors: [0] }],
    gates: [{ side: 'E', start: 0, len: 1, colors: [1] }],
    paints: [[2, 0, 1]],
  };
  const lvl = (q: Puzzle) => ({ ...q, id: 't-01', index: 1, set: 1, pos: 1, name: 't', par: 1, solution: [], stats: {} }) as unknown as LevelDef;

  it('a block that stops on a pot takes its colour; passing over does nothing', () => {
    const c = compile(p);
    expect(c.hasPaints).toBe(true);
    expect(c.mayDeadEnd).toBe(true);
    const over = applyMove(c, initialState(c), fromMove(c, { b: 0, x: 3, y: 0 }));
    expect(over.paint[0]).toBe(-1);
    const on = applyMove(c, initialState(c), fromMove(c, { b: 0, x: 2, y: 0 }));
    expect(on.paint[0]).toBe(1);
    // the paint stays when it moves on
    const off = applyMove(c, on, fromMove(c, { b: 0, x: 3, y: 0 }));
    expect(off.paint[0]).toBe(1);
    expect(stateKey(c, off)).not.toBe(stateKey(c, over));
    expect(checkMove(c, over, fromMove(c, { b: 0, x: 3, y: 0, g: 0 }))).toBe('gate colour does not match');
    expect(isWon(applyMove(c, off, fromMove(c, { b: 0, x: 3, y: 0, g: 0 })))).toBe(true);
  });

  it('the solver paints a block that has no gate of its own (2 moves)', () => {
    const c = compile(p);
    const r = solve(c);
    expect(r.solvable).toBe(true);
    expect(r.moves.length).toBe(2);
    expect(isWon(replay(c, r.moves))).toBe(true);
    expect(solve(compile({ ...p, paints: undefined })).solvable).toBe(false);
  });

  it('a pot of the block’s own colour leaves it unpainted (normalised)', () => {
    const c = compile({ ...p, paints: [[2, 0, 0]] });
    const s = applyMove(c, initialState(c), fromMove(c, { b: 0, x: 2, y: 0 }));
    expect(s.paint[0]).toBe(-1);
  });

  it('being repainted ends the move: the next drag of that block is a new move', () => {
    const ses = new Session(lvl(p));
    expect(ses.play({ b: 0, a: 1, g: -1 })).toBe(true); // plain step
    expect(ses.play({ b: 0, a: 2, g: -1 })).toBe(true); // same move, ends on the pot
    expect(ses.moves).toBe(1);
    expect(ses.extends(0)).toBe(false);
    expect(ses.play({ b: 0, a: 3, g: 0 })).toBe(true);
    expect(ses.moves).toBe(2);
    expect(ses.won).toBe(true);
  });

  it('a drag that comes back home unpainted cancels; one that got painted in between does not', () => {
    const ses = new Session(lvl(p));
    ses.play({ b: 0, a: 1, g: -1 });
    ses.play({ b: 0, a: 0, g: -1 });
    expect(ses.moves).toBe(0);
    ses.play({ b: 0, a: 2, g: -1 }); // painted: move 1
    ses.play({ b: 0, a: 0, g: -1 }); // a new move back home, still blue
    expect(ses.moves).toBe(2);
    expect(ses.state.paint[0]).toBe(1);
  });

  it('a peel takes the paint with the shell; a core uncovered on a pot is painted', () => {
    const q: Puzzle = {
      w: 3,
      h: 1,
      grid: ['...'],
      blocks: [{ cells: ONE1, x: 0, y: 0, colors: [0, 2] }],
      gates: [
        { side: 'E', start: 0, len: 1, colors: [1] },
        { side: 'W', start: 0, len: 1, colors: [3] },
      ],
      paints: [[1, 0, 1]],
    };
    const c = compile(q);
    let s = applyMove(c, initialState(c), fromMove(c, { b: 0, x: 1, y: 0 })); // shell painted blue
    expect(s.paint[0]).toBe(1);
    s = applyMove(c, s, fromMove(c, { b: 0, x: 2, y: 0, g: 0 })); // shell leaves east
    expect(s.layer[0]).toBe(1);
    expect(s.paint[0]).toBe(-1); // green core, unpainted
    // peel on the pot itself: the core comes out blue at once
    const r: Puzzle = { ...q, w: 2, grid: ['..'], paints: [[1, 0, 1]], gates: [{ side: 'E', start: 0, len: 1, colors: [1] }] };
    const cr = compile(r);
    let t = applyMove(cr, initialState(cr), fromMove(cr, { b: 0, x: 1, y: 0 }));
    t = applyMove(cr, t, fromMove(cr, { b: 0, x: 1, y: 0, g: 0 }));
    expect(t.layer[0]).toBe(1);
    expect(t.paint[0]).toBe(1);
  });

  it('paint lets a block onto floor tinted the new colour', () => {
    const q: Puzzle = { ...p, w: 5, grid: ['.....'], paints: [[1, 0, 1]], tints: [[3, 0, 1]], gates: [{ side: 'E', start: 0, len: 1, colors: [1] }] };
    const c = compile(q);
    const s = initialState(c);
    fillOccupancy(c, s);
    expect(Array.from(reachable(c, s, 0))).not.toContain(3);
    const t = applyMove(c, s, fromMove(c, { b: 0, x: 1, y: 0 }));
    fillOccupancy(c, t);
    expect(Array.from(reachable(c, t, 0))).toContain(3);
  });

  it('rejects ambiguous or unsupported layouts', () => {
    expect(() => compile({ ...p, paints: [[0, 0, 1]] })).toThrow('block starts on paint');
    const two: Puzzle = { ...p, blocks: [{ cells: I2H, x: 0, y: 0, colors: [0] }], paints: [[2, 0, 1], [3, 0, 2]] };
    expect(() => compile(two)).toThrow('two paint colours');
    expect(() => compile({ ...p, gates: [{ side: 'E', start: 0, len: 1, colors: [1], lock: 0 }] })).toThrow('padlocks');
    expect(() => compile({ ...p, tints: [[2, 0, 1]] })).toThrow();
  });

  it('without its pot an orphan block is proven stuck at once (no search), so the audit sees the pot matter', () => {
    const big: Puzzle = { ...p, w: 7, h: 7, grid: Array(7).fill('.......'), gates: [{ side: 'E', start: 0, len: 1, colors: [1] }] };
    const r = solve(compile({ ...big, paints: undefined }));
    expect(r.solvable).toBe(false);
    expect(r.nodes).toBe(0);
    const audit = auditPuzzle({ ...big, paints: [[3, 3, 1]] }, 2, 1000);
    expect(audit).toEqual([{ obstacle: 'paint@3,3', kind: 'paint', pars: [null], matters: true }]);
  });

  it('each pot patch is an obstacle', () => {
    const q: Puzzle = { ...p, w: 6, grid: ['......'], paints: [[2, 0, 1], [3, 0, 1], [5, 0, 1]] };
    expect(listObstacles(q).filter((o) => o.kind === 'paint').map((o) => o.name)).toEqual(['paint@2,0', 'paint@5,0']);
  });
});

describe('posts', () => {
  // 5x1 corridor. Red mono at x=0, blue mono at x=4 by the east gate (blue); red leaves west or east.
  const p: Puzzle = {
    w: 5,
    h: 1,
    grid: ['.....'],
    blocks: [
      { cells: ONE, x: 0, y: 0, colors: [0] },
      { cells: ONE, x: 4, y: 0, colors: [1] },
    ],
    gates: [
      { side: 'E', start: 0, len: 1, colors: [1] },
      { side: 'W', start: 0, len: 1, colors: [0] },
    ],
    posts: [[2, 0, 1]],
  };
  const at = (c: ReturnType<typeof compile>, s: State, i: number) => {
    fillOccupancy(c, s);
    return Array.from(reachable(c, s, i)).sort((a, b) => a - b);
  };

  it('a raised post blocks; every exit swaps it', () => {
    const c = compile(p);
    expect(c.hasPosts && c.nonMonotone && c.mayDeadEnd).toBe(true);
    const s = initialState(c);
    expect(at(c, s, 0)).toEqual([0, 1]);
    const t = applyMove(c, s, { b: 1, a: 4, g: 0 });
    expect(at(c, t, 0)).toEqual([0, 1, 2, 3, 4]);
    // phase 0 is the other way round
    const d = compile({ ...p, posts: [[2, 0, 0]] });
    expect(at(d, initialState(d), 0)).toEqual([0, 1, 2, 3]);
    expect(at(d, applyMove(d, initialState(d), { b: 1, a: 4, g: 0 }), 0)).toEqual([0, 1]);
  });

  it('a post under a block is held down until the block has moved off', () => {
    const c = compile({ ...p, blocks: [{ ...p.blocks[0], x: 2 }, p.blocks[1]] });
    const s = initialState(c); // red starts on a post that is meant to be up
    expect(at(c, s, 0)).toEqual([0, 1, 2, 3]); // the drag itself may still cross it
    const t = applyMove(c, s, { b: 0, a: 1, g: -1 });
    expect(at(c, t, 0)).toEqual([0, 1]); // now it is up behind it
    expect(checkMove(c, t, { b: 0, a: 2, g: -1 })).toBe('target not reachable');
    expect(dragPath(c, t, 0, 3)).toBeNull();
  });

  it('a wide block slides within the cells it covers but not onto another raised post', () => {
    const q: Puzzle = { ...p, blocks: [{ cells: I2H, x: 0, y: 0, colors: [0] }], posts: [[1, 0, 1], [3, 0, 1]] };
    const c = compile(q);
    expect(at(c, initialState(c), 0)).toEqual([0, 1]);
  });

  it('peeling does not swap posts', () => {
    const c = compile({ ...p, blocks: [p.blocks[0], { cells: ONE, x: 4, y: 0, colors: [1, 0] }] });
    const t = applyMove(c, initialState(c), { b: 1, a: 4, g: 0 });
    expect(t.exits).toBe(0);
    expect(at(c, t, 0)).toEqual([0, 1]);
  });

  it('a raised post in the way stops an exit; one under the leaving block does not', () => {
    // a 2-wide red block leaving east sweeps x=1..; an L-shaped sweep is covered by the solver cross-check
    const wide: Puzzle = {
      ...p,
      w: 2,
      h: 2,
      grid: ['..', '..'],
      blocks: [{ cells: [[0, 0], [0, 1], [1, 1]], x: 0, y: 0, colors: [0] }],
      gates: [{ side: 'E', start: 0, len: 2, colors: [0] }],
    };
    const blocked = compile({ ...wide, posts: [[1, 0, 1]] });
    fillOccupancy(blocked, initialState(blocked));
    expect(exitFrom(blocked, initialState(blocked), 0, 0)).toBe(-1);
    expect(checkMove(blocked, initialState(blocked), { b: 0, a: 0, g: 0 })).toBe('exit path blocked');
    const held = compile({ ...wide, posts: [[1, 1, 1]] });
    expect(checkMove(held, initialState(held), { b: 0, a: 0, g: 0 })).toBeNull();
  });

  it('exits can hurt: letting the wrong block out first shuts the last one in', () => {
    // blue out (post down -> up) walls red off from its only gate, east
    const q: Puzzle = { ...p, gates: [{ side: 'E', start: 0, len: 1, colors: [1, 0] }], posts: [[2, 0, 0]] };
    const c = compile({ ...q, gates: [{ side: 'E', start: 0, len: 1, colors: [0] }, { side: 'W', start: 0, len: 1, colors: [1] }], blocks: [{ ...p.blocks[0], x: 1 }, { ...p.blocks[1], x: 0 }] });
    const s = initialState(c);
    expect(solve(c).moves.length).toBe(2); // red east past the lowered post, then blue west
    expect(solve(c, applyMove(c, s, { b: 1, a: 0, g: 1 })).solvable).toBe(false);
  });

  it('dragging home over a post that has popped up is refused, so the move stands', () => {
    const c = { ...p, blocks: [{ ...p.blocks[0], x: 2 }, p.blocks[1]], id: 't', index: 1, set: 1, pos: 1, name: 't', par: 2, solution: [], stats: {} as never };
    const ses = new Session(c);
    expect(ses.play({ b: 0, a: 1, g: -1 })).toBe(true);
    expect(ses.play({ b: 0, a: 2, g: -1 })).toBe(false);
    expect(ses.moves).toBe(1);
    ses.undo();
    expect(ses.state.pos[0]).toBe(2);
  });

  it('bad layouts are rejected', () => {
    expect(() => compile({ ...p, posts: [[2, 0, 1], [2, 0, 0]] })).toThrow('duplicate post');
    expect(() => compile({ ...p, posts: [[5, 0, 1]] })).toThrow('post off the floor');
    expect(() => compile({ ...p, posts: [[2, 0, 1]], cracks: [[2, 0]] })).toThrow('post on tinted, cracked or painted floor');
  });

  it('the audit removes posts by patch and also freezes them where they start', () => {
    const obs = listObstacles({ ...p, posts: [[1, 0, 1], [2, 0, 1], [3, 0, 0]] }).filter((o) => o.kind === 'post' || o.kind === 'swap');
    expect(obs.map((o) => o.name)).toEqual(['post@1,0', 'post@3,0', 'posts-swap']);
    expect(obs[2].variants[0].grid).toEqual(['.##..']);
    expect(obs[2].variants[0].posts).toBeUndefined();
  });

  it('is hashed only when present', () => {
    const { posts: _, ...plain } = p;
    expect(levelHash({ ...plain, posts: [] })).toBe(levelHash(plain));
    expect(levelHash(p)).not.toBe(levelHash(plain));
    expect(levelHash({ ...p, posts: [[2, 0, 0]] })).not.toBe(levelHash(p));
  });
});

describe('batteries', () => {
  const ONE: [number, number][] = [[0, 0]];
  // 4x2: a red mono with a battery at (0,0), red gate east on row 0; a blue mono in the way at (3,0), blue gate west on row 1
  const p = (charge?: number): Puzzle => ({
    w: 4,
    h: 2,
    grid: ['....', '....'],
    blocks: [
      { cells: ONE, x: 0, y: 0, colors: [0], ...(charge ? { charge } : {}) },
      { cells: ONE, x: 3, y: 0, colors: [1] },
    ],
    gates: [
      { side: 'E', start: 0, len: 1, colors: [0] },
      { side: 'W', start: 1, len: 1, colors: [1] },
    ],
  });

  it('every move uses one; at zero the block is stuck', () => {
    const c = compile(p(2));
    let s = initialState(c);
    expect(chargeLeft(c, s, 0)).toBe(2);
    expect(chargeLeft(c, s, 1)).toBe(Infinity);
    s = applyMove(c, s, fromMove(c, { b: 0, x: 1, y: 0 }));
    s = applyMove(c, s, fromMove(c, { b: 0, x: 0, y: 0 }));
    expect(chargeLeft(c, s, 0)).toBe(0);
    expect(checkMove(c, s, fromMove(c, { b: 0, x: 1, y: 0 }))).toBe('battery is flat');
    expect(legalMoves(c, s).every((m) => m.b === 1)).toBe(true);
    expect(solve(c, s).solvable).toBe(false);
    expect(c.mayDeadEnd).toBe(true);
  });

  it('leaving uses the last charge', () => {
    const c = compile(p(1));
    const r = solve(c);
    expect(r.moves.length).toBe(2);
    expect(r.moves[0].b).toBe(1);
  });

  it('a peel uses one, so a battery must cover every layer', () => {
    const q = p(1);
    q.blocks[0].colors = [1, 0];
    expect(() => compile(q)).toThrow('charge too low');
    q.blocks[0].charge = 2;
    expect(solve(compile(q)).moves.length).toBe(3);
    expect(() => compile(p(10))).toThrow('bad charge');
  });

  it('blocks that differ only in charge are not interchangeable, and the charge used is part of the state', () => {
    const q = p(2);
    q.blocks[1] = { cells: ONE, x: 3, y: 0, colors: [0], charge: 3 };
    const c = compile(q);
    expect(c.hasSymmetry).toBe(false);
    const s = initialState(c);
    const there = applyMove(c, s, fromMove(c, { b: 0, x: 1, y: 0 }));
    const back = applyMove(c, there, fromMove(c, { b: 0, x: 0, y: 0 }));
    expect(stateKey(c, back)).not.toBe(stateKey(c, s));
  });

  it('the audit takes each battery out in turn', () => {
    expect(listObstacles(p(2)).filter((o) => o.kind === 'charge').map((o) => o.name)).toEqual(['charge#0']);
    // it changes nothing here: decoration
    expect(auditPuzzle(p(2), 2)[0].matters).toBe(false);
  });
});

describe('arrow floor', () => {
  const ONE1: [number, number][] = [[0, 0]];
  const mono = (x: number, y: number, colors = [0]) => ({ cells: ONE1, x, y, colors });
  /** Anchors block 0 can reach from (x, y), as "x,y" strings. */
  const reachFrom = (p: Puzzle, x: number, y: number) => {
    const c = compile(p);
    const s = initialState(c);
    s.pos[0] = y * p.w + x;
    fillOccupancy(c, s);
    return Array.from(reachable(c, s, 0), (a) => `${a % p.w},${Math.floor(a / p.w)}`).sort();
  };
  const row = (dir: 'N' | 'E' | 'S' | 'W'): Puzzle => ({
    w: 4,
    h: 1,
    grid: ['....'],
    blocks: [mono(0, 0)],
    gates: [{ side: 'E', start: 0, len: 1, colors: [0] }],
    flows: [[2, 0, dir]],
  });

  it('can only be entered the way it points', () => {
    expect(reachFrom(row('E'), 0, 0)).toEqual(['0,0', '1,0', '2,0', '3,0']);
    expect(reachFrom(row('W'), 0, 0)).toEqual(['0,0', '1,0']);
    expect(reachFrom(row('N'), 0, 0)).toEqual(['0,0', '1,0']);
    // no way back once past it
    expect(reachFrom(row('E'), 3, 0)).toEqual(['3,0']);
  });

  it('a block standing on one may leave it any way', () => {
    const p: Puzzle = { ...row('E'), w: 3, h: 3, grid: ['...', '...', '...'], flows: [[1, 1, 'E']], blocks: [mono(0, 0)] };
    const c = compile(p);
    for (const [x, y] of [[0, 1], [2, 1], [1, 0], [1, 2]]) expect(arrowsAllow(c, 0, 4, y * 3 + x), `to ${x},${y}`).toBe(true);
    expect(arrowsAllow(c, 0, 3, 4)).toBe(true);
    expect(arrowsAllow(c, 0, 5, 4)).toBe(false);
    expect(arrowsAllow(c, 0, 1, 4)).toBe(false);
  });

  it('only the cells a block newly covers are checked', () => {
    // a domino half over a right-pointing arrow: its tail may follow it on, and it may back off to the left
    const p: Puzzle = { ...row('E'), w: 5, grid: ['.....'], blocks: [{ cells: [[0, 0], [1, 0]], x: 0, y: 0, colors: [0] }] };
    expect(reachFrom(p, 1, 0)).toEqual(['0,0', '1,0', '2,0', '3,0']);
    expect(reachFrom(p, 2, 0)).toEqual(['0,0', '1,0', '2,0', '3,0']);
    expect(reachFrom(p, 3, 0)).toEqual(['3,0']); // clear of it: shut out
  });

  it('every newly covered arrow has to agree', () => {
    const p: Puzzle = {
      ...row('E'),
      h: 2,
      grid: ['....', '....'],
      blocks: [{ cells: [[0, 0], [0, 1]], x: 0, y: 0, colors: [0] }],
      gates: [{ side: 'E', start: 0, len: 2, colors: [0] }],
      flows: [[2, 0, 'E'], [2, 1, 'S']],
    };
    expect(reachFrom(p, 0, 0)).toEqual(['0,0', '1,0']);
    expect(solve(compile(p)).solvable).toBe(false);
  });

  it('counts on the way out through a gate too', () => {
    // an L whose tail sweeps the arrow while leaving east
    const L: [number, number][] = [[0, 0], [0, 1], [1, 1]];
    const p: Puzzle = {
      w: 2,
      h: 2,
      grid: ['..', '..'],
      blocks: [{ cells: L, x: 0, y: 0, colors: [0] }],
      gates: [{ side: 'E', start: 0, len: 2, colors: [0] }],
      flows: [[1, 0, 'E']],
    };
    expect(solve(compile(p)).moves.length).toBe(1);
    expect(solve(compile({ ...p, flows: [[1, 0, 'N']] })).solvable).toBe(false);
  });

  it('the drag path goes round, never against an arrow', () => {
    const p: Puzzle = { ...row('E'), w: 3, h: 2, grid: ['...', '...'], blocks: [mono(0, 0)], flows: [[1, 0, 'W']] };
    const c = compile(p);
    expect(dragPath(c, initialState(c), 0, 2)).toEqual([0, 3, 4, 5, 2]);
    const s = initialState(c);
    s.pos[0] = 2;
    expect(dragPath(c, s, 0, 0)).toEqual([2, 1, 0]);
  });

  it('can strand a block, so the stuck warning is on', () => {
    // the gate is on the left; sliding right over the arrow is final
    const p: Puzzle = { ...row('E'), gates: [{ side: 'W', start: 0, len: 1, colors: [0] }] };
    const c = compile(p);
    expect(c.mayDeadEnd).toBe(true);
    expect(c.nonMonotone).toBe(false);
    expect(solve(c).moves.length).toBe(1);
    const over = applyMove(c, initialState(c), fromMove(c, { b: 0, x: 3, y: 0 }));
    expect(solve(c, over).solvable).toBe(false);
  });

  it('is audited against plain floor and against a wall', () => {
    const p: Puzzle = { ...row('E'), w: 6, grid: ['......'], flows: [[2, 0, 'E'], [3, 0, 'E'], [4, 0, 'W']] };
    const obs = listObstacles(p);
    expect(obs.map((o) => o.name)).toEqual(['flow@2,0', 'flow@4,0']);
    expect(obs[0].variants[0].flows).toEqual([[4, 0, 'W']]);
    expect(obs[0].variants[1].grid).toEqual(['..##..']);
    // an arrow nobody needs to pass is decoration
    const q: Puzzle = { ...row('W'), blocks: [mono(3, 0)] };
    expect(auditPuzzle(q, 1)[0].matters).toBe(false);
  });

  it('is hashed only when present, and rejects bad layouts', () => {
    const p = row('E');
    const plain = { ...p, flows: undefined };
    expect(levelHash({ ...plain, flows: [] })).toBe(levelHash(plain));
    expect(levelHash(p)).not.toBe(levelHash(plain));
    expect(levelHash(p)).not.toBe(levelHash(row('W')));
    expect(() => compile({ ...p, flows: [[0, 0, 'E']] })).toThrow('block starts on an arrow');
    expect(() => compile({ ...p, flows: [[2, 0, 'E'], [2, 0, 'W']] })).toThrow('duplicate arrow');
    expect(() => compile({ ...p, cracks: [[2, 0]] })).toThrow('other special floor');
    expect(() => compile({ ...p, grid: ['..#.'] })).toThrow('off the floor');
  });
});
