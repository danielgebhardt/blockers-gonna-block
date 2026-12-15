// How long a hint takes from every position along each level's solution (dev check).
import { Game } from '../src/core/game';
import { solve } from '../src/core/solver';
import type { LevelDef } from '../src/core/types';
import data from '../src/levels/levels.json';
for (const lv of data as LevelDef[]) {
  const g = new Game(lv);
  let worst = 0;
  let worstNodes = 0;
  for (const mv of ['', ...lv.solution]) {
    if (mv) {
      if (mv[0] === 't') g.sendTunnel(Number(mv.slice(1)));
      else {
        const [c, n] = mv.slice(1).split(':').map(Number);
        g.sendRest(g.slots.findIndex((r) => r && r.c === c && r.n === n));
      }
      g.settle();
    }
    if (g.status === 'won') break;
    const t = performance.now();
    const s = solve({ ...lv, slots: g.slots.length }, 150000, {
      cells: g.cells,
      heads: lv.columns.map((c, i) => c.length - g.tunnels[i].length),
      rest: g.slots.filter((r) => r).map((r) => [r!.c, r!.n] as [number, number]),
    });
    worst = Math.max(worst, performance.now() - t);
    if (s && s !== 'limit') worstNodes = Math.max(worstNodes, s.expanded);
    else console.log(lv.id, 'NO HINT', s);
  }
  console.log(lv.id.padEnd(11), `worst ${worst.toFixed(0)} ms, ${worstNodes} nodes`);
}
