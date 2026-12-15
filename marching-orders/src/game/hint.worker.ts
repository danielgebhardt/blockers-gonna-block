/// <reference lib="webworker" />
import { solve, type SolveFrom } from '../core/solver';
import type { LevelDef } from '../core/types';

self.onmessage = (e: MessageEvent<{ level: LevelDef; slots: number; from: SolveFrom }>) => {
  const { level, slots, from } = e.data;
  const sol = solve({ ...level, slots }, 150000, from);
  self.postMessage(sol === 'limit' ? 'limit' : sol ? (sol.solution[0] ?? null) : null);
};
