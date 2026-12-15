/** Browser glue: storage that may be missing, haptics that may be missing. */

let hapticsOn = true;
export const setHaptics = (on: boolean) => (hapticsOn = on);

/**
 * The Vibration API exists on Android browsers; iOS has none (Home Screen
 * web apps even report `vibrate` but leave it undefined), so check it is
 * callable and never let it throw mid-game.
 */
const buzz = (pattern: number | number[]) => {
  if (!hapticsOn || typeof navigator.vibrate !== 'function') return;
  try {
    navigator.vibrate(pattern);
  } catch {
    /* not critical */
  }
};

export const haptic = {
  tap: () => buzz(8),
  take: () => buzz(4),
  thud: () => buzz(18),
  warn: () => buzz([30, 60, 30]),
  win: () => buzz([15, 60, 15, 60, 30]),
};

export function storeGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function storeSet(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private mode or a sandboxed frame: progress just won't persist */
  }
}

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export function readInsets(): Insets {
  const probe = document.getElementById('safe-probe');
  if (!probe) return { top: 0, right: 0, bottom: 0, left: 0 };
  const cs = getComputedStyle(probe);
  const v = (p: string) => parseFloat(cs.getPropertyValue(p)) || 0;
  return { top: v('padding-top'), right: v('padding-right'), bottom: v('padding-bottom'), left: v('padding-left') };
}
