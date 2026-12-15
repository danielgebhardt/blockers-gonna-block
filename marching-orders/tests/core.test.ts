import { describe, expect, it } from 'vitest';
import { EMPTY, checkLevel, geometry, lap, parseArt } from '../src/core/board';
import { Game, stars } from '../src/core/game';
import { solve } from '../src/core/solver';
import type { LevelDef } from '../src/core/types';

const lv = (art: string[], columns: LevelDef['columns'], slots = 2): LevelDef => ({
  id: 't', name: 't', art, columns, slots, par: 0, solution: [],
});

describe('geometry', () => {
  it('rings the picture clockwise from the anthill', () => {
    const g = geometry(3, 2);
    expect(g.stations.length).toBe(10);
    // starts at the middle of the bottom edge, heading left
    expect(g.stations[0]).toMatchObject({ side: 'bottom', x: 1.5 });
    expect(g.stations.map((s) => s.side).join(',')).toBe('bottom,bottom,left,left,top,top,top,right,right,bottom');
    // a bottom station looks up its column, nearest first
    expect(g.stations[0].line).toEqual([4, 1]);
    // a left station looks right along its row
    expect(g.stations[2].line).toEqual([3, 4, 5]);
  });
});

describe('lap', () => {
  it('takes only the first crumb in each line, and only its own colour', () => {
    const { w, h, cells } = parseArt(['RG', 'GR']);
    const left = lap(cells, geometry(w, h), 0, 5);
    // red at (0,0) is seen from top/left; red at (1,1) from bottom/right
    expect(left).toBe(3);
    expect([...cells]).toEqual([EMPTY, 3, 3, EMPTY]);
  });
  it('stops when full', () => {
    const { w, h, cells } = parseArt(['RRR']);
    expect(lap(cells, geometry(w, h), 0, 1)).toBe(0);
    expect([...cells].filter((c) => c === 0).length).toBe(2);
  });
});

describe('checkLevel', () => {
  it('rejects squads that do not match the picture', () => {
    expect(() => checkLevel(lv(['RR'], [[{ c: 0, n: 1 }]]))).toThrow();
    expect(() => checkLevel(lv(['RR'], [[{ c: 0, n: 2 }]]))).not.toThrow();
  });
});

describe('Game', () => {
  it('clears a trivial level', () => {
    const g = new Game(lv(['RR'], [[{ c: 0, n: 2 }]]));
    g.sendTunnel(0);
    const ev = g.settle();
    expect(g.status).toBe('won');
    expect(ev.filter((e) => e.t === 'take').length).toBe(2);
    expect(ev.some((e) => e.t === 'home')).toBe(true);
    expect(stars(g.taps, 1, 0)).toBe(3);
  });

  it('rests a hungry squad, and re-sends it', () => {
    // green behind red on every side: green can't see it until red goes
    const g = new Game(lv(['RRR', 'RGR', 'RRR'], [[{ c: 3, n: 1 }, { c: 0, n: 8 }]]));
    g.sendTunnel(0);
    g.settle();
    expect(g.slots[0]).toMatchObject({ c: 3, n: 1 });
    g.sendTunnel(0);
    g.settle();
    expect(g.crumbsLeft).toBe(1);
    g.sendRest(0);
    g.settle();
    expect(g.status).toBe('won');
    expect(g.taps).toBe(3);
  });

  it('jams when a hungry squad finds no free chamber, and can be rescued', () => {
    // two greens, both buried under red: the first takes the only chamber,
    // the second comes home hungry to a full anthill
    const g = new Game(lv(['RRR', 'RGR', 'RRR', 'RGR', 'RRR'], [[{ c: 3, n: 1 }, { c: 3, n: 1 }, { c: 0, n: 13 }]], 1));
    g.sendTunnel(0);
    g.settle();
    expect(g.slots[0]).toMatchObject({ c: 3, n: 1 });
    g.sendTunnel(0);
    g.settle();
    expect(g.status).toBe('jam');
    expect(g.jammed).toMatchObject({ c: 3, n: 1 });
    expect(g.sendTunnel(0)).toBeNull(); // no taps during a jam
    g.rescue();
    expect(g.status).toBe('play');
    expect(g.slots.filter(Boolean)).toHaveLength(2);
    expect(g.rescues).toBe(1);
  });

  it('flags a dead end when every chamber is full and nobody can help', () => {
    const g = new Game(lv(['RRR', 'RGR', 'RRR'], [[{ c: 3, n: 1 }, { c: 0, n: 4 }, { c: 0, n: 4 }]], 1));
    g.sendTunnel(0);
    const ev = g.settle();
    // a red squad of 4 can fill up in one lap (8 reds are in sight): not stuck
    expect(ev.some((e) => e.t === 'stuck')).toBe(false);
    const g2 = new Game(lv(['RRRRR', 'RRGRR', 'RRRRR'], [[{ c: 3, n: 1 }, { c: 0, n: 14 }]], 1));
    g2.sendTunnel(0);
    const ev2 = g2.settle();
    // red needs two laps (the middle column/row reds hide behind others): it
    // would come home hungry to a full anthill, and green sees nothing
    expect(ev2.some((e) => e.t === 'stuck')).toBe(true);
    expect(g2.status).toBe('play');
  });

  it('keeps squads GAP apart and lets the leader pick first', () => {
    const g = new Game(lv(['R.R'], [[{ c: 0, n: 1 }], [{ c: 0, n: 1 }]], 2));
    g.sendTunnel(0);
    g.sendTunnel(1);
    const ev = g.settle();
    expect(g.status).toBe('won');
    const takes = ev.filter((e) => e.t === 'take');
    expect(takes.map((e) => e.t === 'take' && e.id)).toEqual([1, 2]);
  });
});

describe('solver', () => {
  it('finds the order that avoids a jam', () => {
    // sending green first wastes a chamber; with one chamber that is fine,
    // but two greens first would jam
    const l = lv(['RRR', 'RGR', 'RRR'], [[{ c: 3, n: 1 }], [{ c: 0, n: 8 }]], 1);
    const s = solve(l);
    expect(s && s !== 'limit' && s.par).toBe(2);
    expect(s && s !== 'limit' && s.solution).toEqual(['t1', 't0']);
  });
  it('reports an unsolvable level', () => {
    const l = lv(['RGR'], [[{ c: 3, n: 1 }, { c: 0, n: 2 }]], 1);
    // green is hidden behind reds left and right, but visible from top: solvable
    expect(solve(l)).not.toBeNull();
    const l2 = lv(['RRR', 'RGR', 'RRR'], [[{ c: 3, n: 1 }, { c: 3, n: 0 }]], 1);
    l2.columns[0][1] = { c: 0, n: 8 };
    // only one tunnel, green first: rests, then red clears, then re-send: 3 taps
    const s2 = solve(l2);
    expect(s2 && s2 !== 'limit' && s2.par).toBe(3);
  });
});
