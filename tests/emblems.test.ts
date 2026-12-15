import { describe, expect, it } from 'vitest';
import { SETS } from '../src/core/sets';
import { drawSetEmblem } from '../src/game/draw';

/** A Graphics stand-in that accepts any drawing call. */
const fakeGraphics = () => new Proxy({}, { get: () => () => undefined }) as never;

// The new-set tip and the set overview both draw drawSetEmblem. A set without
// an emblem used to throw inside the tip and freeze the game (levels 221, 251, 281).
describe('set emblems', () => {
  for (let set = 1; set <= SETS.length; set++) {
    it(`set ${set} (${SETS[set - 1].name}) draws an emblem`, () => {
      const w = drawSetEmblem(fakeGraphics(), set, 40);
      expect(w).toBeGreaterThan(0);
    });
  }
});
