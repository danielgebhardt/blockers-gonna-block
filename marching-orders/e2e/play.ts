/**
 * Plays levels in a real browser at phone size with touch taps, following
 * each level's stored solution, and checks it clears in exactly par.
 *
 *   npx tsx e2e/play.ts [levels e.g. 1-10 or 3,5] [--shots] [--url http://localhost:4173/]
 *
 * Needs a server: `npm run build && npx vite preview --port 4173`.
 */
import { mkdirSync } from 'node:fs';
import { chromium, devices } from 'playwright';

const args = process.argv.slice(2);
const opt = (k: string) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : undefined;
};
const url = opt('--url') ?? 'http://localhost:4173/';
const shots = args.includes('--shots');
const spec = args.find((a) => /^[\d,-]+$/.test(a)) ?? '1-10';
const nums = spec.split(',').flatMap((p) => {
  const [a, b] = p.split('-').map(Number);
  return b ? Array.from({ length: b - a + 1 }, (_, i) => a + i) : [a];
});
mkdirSync('e2e/shots', { recursive: true });

interface Targets {
  tunnels: { x: number; y: number }[];
  slots: { x: number; y: number; squad: { c: number; n: number } | null }[];
  busy: boolean;
  status: string;
  taps: number;
  left: number;
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: shots ? 2 : 1 });
const page = await ctx.newPage();
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

let failed = 0;
for (const n of nums) {
  await page.goto(`${url}?level=${n}&speed=${shots ? 1 : 8}&all`);
  await page.waitForFunction(() => (window as any).__mo?.view);
  const sol: string[] = await page.evaluate(() => (window as any).__mo.view.level.solution);
  const par: number = await page.evaluate(() => (window as any).__mo.view.level.par);
  const T = () => page.evaluate(() => (window as any).__mo.view.targets() as Targets);
  const idle = async () => {
    for (let i = 0; i < 600; i++) {
      const t = await T();
      if (!t.busy || t.status !== 'play') return t;
      await page.waitForTimeout(50);
    }
    throw new Error('never settled');
  };
  if (shots) await page.screenshot({ path: `e2e/shots/${n}-start.png` });
  let k = 0;
  for (const mv of sol) {
    const t = await idle();
    let p: { x: number; y: number };
    if (mv[0] === 't') p = t.tunnels[Number(mv.slice(1))];
    else {
      const [c, cn] = mv.slice(1).split(':').map(Number);
      const s = t.slots.find((s) => s.squad && s.squad.c === c && s.squad.n === cn);
      if (!s) throw new Error(`level ${n}: no resting squad ${mv}`);
      p = s;
    }
    await page.touchscreen.tap(p.x, p.y);
    k++;
    if (shots && k === Math.ceil(sol.length / 2)) {
      await page.waitForTimeout(900);
      await page.screenshot({ path: `e2e/shots/${n}-mid.png` });
    }
  }
  const end = await idle();
  await page.waitForTimeout(shots ? 1800 : 400);
  const ok = end.status === 'won' && end.taps === par;
  if (shots) await page.screenshot({ path: `e2e/shots/${n}-end.png` });
  console.log(`level ${n}: ${end.status} in ${end.taps} taps (par ${par}) ${ok ? 'OK' : 'FAIL'}`);
  if (!ok) failed++;
}
if (errors.length) {
  console.log('page errors:\n' + errors.join('\n'));
  failed++;
}
await browser.close();
process.exit(failed ? 1 : 0);
