/** Progress, keyed by permanent level id. */
import { storeGet, storeSet } from './platform';

export interface Save {
  v: 1;
  stars: Record<string, number>;
  best: Record<string, number>;
  sound: boolean;
  haptics: boolean;
  symbols: boolean;
}

const KEY = 'marching-orders-save';

export function loadSave(): Save {
  const blank: Save = { v: 1, stars: {}, best: {}, sound: true, haptics: true, symbols: false };
  try {
    const raw = storeGet(KEY);
    if (!raw) return blank;
    const s = JSON.parse(raw);
    return { ...blank, ...s, stars: { ...s.stars }, best: { ...s.best } };
  } catch {
    return blank;
  }
}

export function writeSave(s: Save) {
  storeSet(KEY, JSON.stringify(s));
}

/** A level opens once a level at most two before it is cleared. */
export function isOpen(s: Save, ids: string[], i: number, all = false): boolean {
  if (all || i === 0) return true;
  let furthest = -1;
  ids.forEach((id, k) => {
    if (s.stars[id]) furthest = Math.max(furthest, k);
  });
  return i <= furthest + 2;
}
