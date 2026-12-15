/**
 * Builds src/levels/levels.json from the pictures in scripts/lib/art.ts.
 *
 * For each picture: split every colour's crumbs into squads, deal the squads
 * into tunnels, and keep the layout whose random-player clear rate is closest
 * to the level's target, among layouts the exact solver can clear.
 *
 *   npx tsx scripts/generate.ts [--only <id regex>] [--tries N] [--seed S]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { checkLevel, countColours, parseArt } from '../src/core/board';
import { greedyClearRate, randomClearRate, solve } from '../src/core/solver';
import type { LevelDef, Squad } from '../src/core/types';
import { PICTURES } from './lib/art';

interface Spec {
  tunnels: number;
  slots: number;
  lo: number;
  hi: number;
  hidden: number;
  /** Wanted share of random players who clear it. */
  rate: number;
  /** Wanted share of sensible players without look-ahead who clear it. */
  greedy: number;
  /** Wanted re-sends in the shortest solution (par minus squads). */
  extra: [number, number];
}

const SPECS: Record<string, Spec> = {
  heart: { tunnels: 1, slots: 5, lo: 10, hi: 14, hidden: 0, rate: 1, greedy: 1, extra: [0, 1] },
  mushroom: { tunnels: 2, slots: 4, lo: 4, hi: 8, hidden: 0, rate: 0.9, greedy: 1, extra: [1, 2] },
  strawberry: { tunnels: 2, slots: 3, lo: 4, hi: 10, hidden: 0, rate: 0.7, greedy: 1, extra: [1, 3] },
  melon: { tunnels: 3, slots: 2, lo: 4, hi: 12, hidden: 0, rate: 0.4, greedy: 1, extra: [1, 4] },
  icecream: { tunnels: 3, slots: 2, lo: 4, hi: 12, hidden: 0, rate: 0.3, greedy: 1, extra: [2, 5] },
  burger: { tunnels: 3, slots: 2, lo: 4, hi: 14, hidden: 0, rate: 0.08, greedy: 1, extra: [2, 6] },
  pizza: { tunnels: 3, slots: 2, lo: 3, hi: 10, hidden: 0, rate: 0.05, greedy: 0.4, extra: [2, 6] },
  cupcake: { tunnels: 3, slots: 2, lo: 3, hi: 9, hidden: 3, rate: 0.03, greedy: 0.25, extra: [2, 7] },
  sushi: { tunnels: 3, slots: 2, lo: 3, hi: 10, hidden: 4, rate: 0.02, greedy: 0.15, extra: [3, 8] },
  donut: { tunnels: 4, slots: 2, lo: 3, hi: 10, hidden: 6, rate: 0.01, greedy: 0.05, extra: [3, 9] },
};

const args = process.argv.slice(2);
const opt = (k: string) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const only = opt('--only') ? new RegExp(opt('--only')!) : null;
const tries = Number(opt('--tries') ?? 300);
let seed = Number(opt('--seed') ?? 7);
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const ri = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const shuffle = <T>(a: T[]) => {
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

function split(k: number, lo: number, hi: number): number[] {
  const parts: number[] = [];
  while (k > 0) {
    if (k <= hi) {
      parts.push(k);
      break;
    }
    let p = ri(lo, hi);
    if (k - p < lo && k - p > 0) p = k - lo >= lo ? k - lo : k; // avoid a tiny leftover
    parts.push(Math.min(p, k));
    k -= Math.min(p, k);
  }
  return parts;
}

function layout(art: string[], sp: Spec): Squad[][] {
  const counts = countColours(parseArt(art).cells);
  const squads: Squad[] = [];
  counts.forEach((k, c) => {
    if (k) for (const n of split(k, sp.lo, sp.hi)) squads.push({ c, n });
  });
  shuffle(squads);
  const cols: Squad[][] = Array.from({ length: sp.tunnels }, () => []);
  for (const s of squads) {
    // the shortest tunnel, ties at random, so tunnels stay even
    const min = Math.min(...cols.map((c) => c.length));
    const pick = shuffle(cols.filter((c) => c.length === min))[0];
    pick.push(s);
  }
  // hide some squads that are not at the front
  const deep = shuffle(cols.flatMap((c) => c.slice(1)));
  for (const s of deep.slice(0, sp.hidden)) s.hidden = true;
  return cols;
}

const file = new URL('../src/levels/levels.json', import.meta.url);
let existing: LevelDef[] = [];
try {
  existing = JSON.parse(readFileSync(file, 'utf8'));
} catch {
  /* first run */
}

const out: LevelDef[] = [];
for (const pic of PICTURES) {
  const sp = SPECS[pic.id];
  const old = existing.find((l) => l.id === pic.id);
  if (only && !only.test(pic.id)) {
    if (old) out.push({ ...old, name: pic.name, tip: pic.tip, art: pic.art });
    continue;
  }
  let best: { lv: LevelDef; score: number; rate: number; greedy: number } | null = null;
  const t0 = Date.now();
  let unsolved = 0;
  for (let t = 0; t < tries; t++) {
    const columns = layout(pic.art, sp);
    const base = { art: pic.art, columns, slots: sp.slots };
    checkLevel(base);
    const sol = solve(base, 60000);
    if (!sol || sol === 'limit') {
      unsolved++;
      continue;
    }
    const squads = columns.reduce((a, c) => a + c.length, 0);
    const extra = sol.par - squads;
    const rate = randomClearRate(base, 150, t + 1);
    const greedy = greedyClearRate(base, 30, t + 1);
    const score =
      Math.abs(rate - sp.rate) +
      Math.abs(greedy - sp.greedy) +
      (extra < sp.extra[0] ? 0.3 * (sp.extra[0] - extra) : 0) +
      (extra > sp.extra[1] ? 0.3 * (extra - sp.extra[1]) : 0);
    if (!best || score < best.score) {
      best = {
        score,
        rate,
        greedy,
        lv: { id: pic.id, name: pic.name, ...(pic.tip ? { tip: pic.tip } : {}), art: pic.art, slots: sp.slots, columns, par: sol.par, solution: sol.solution },
      };
    }
  }
  if (!best) throw new Error(`${pic.id}: no solvable layout`);
  const squads = best.lv.columns.reduce((a, c) => a + c.length, 0);
  console.log(
    `${pic.id.padEnd(11)} squads ${String(squads).padStart(2)}  par ${String(best.lv.par).padStart(2)}  rate ${best.rate.toFixed(2)} (want ${sp.rate})  greedy ${best.greedy.toFixed(2)} (want ${sp.greedy})  score ${best.score.toFixed(2)}  unsolved ${unsolved}/${tries}  ${((Date.now() - t0) / 1000).toFixed(1)}s`,
  );
  out.push(best.lv);
}

const json =
  '[\n' +
  out
    .map((l) => {
      const { columns, art, solution, ...rest } = l;
      const head = JSON.stringify(rest).slice(0, -1);
      return `  ${head},\n    "art": ${JSON.stringify(art)},\n    "columns": [\n${columns.map((c) => `      ${JSON.stringify(c)}`).join(',\n')}\n    ],\n    "solution": ${JSON.stringify(solution)}\n  }`;
    })
    .join(',\n') +
  '\n]\n';
writeFileSync(file, json);
console.log(`wrote ${out.length} levels`);
