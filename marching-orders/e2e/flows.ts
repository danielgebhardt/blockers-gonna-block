/**
 * Checks the flows around play in a real browser at phone size:
 * a traffic jam and the spare-chamber rescue, a hint, and unlocking.
 *
 *   npx tsx e2e/flows.ts [--url http://localhost:4173/]
 */
import { chromium, devices } from 'playwright';
import { Game } from '../src/core/game';
import levels from '../src/levels/levels.json';
import type { LevelDef } from '../src/core/types';

const url = process.argv.includes('--url') ? process.argv[process.argv.indexOf('--url') + 1] : 'http://localhost:4173/';
const LEVELS = levels as LevelDef[];
let fails = 0;
const check = (ok: boolean, what: string) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) fails++;
};

/** Tunnel taps (one squad at a time) that end in a jam. */
function jamSequence(lv: LevelDef): number[] | null {
  const seen = new Set<string>();
  const dfs = (seq: number[]): number[] | null => {
    const g = new Game(lv);
    for (const i of seq) {
      g.sendTunnel(i);
      g.settle();
    }
    if (g.status === 'jam') return seq;
    const k = seq.join(',');
    if (seen.has(k) || seq.length > 8) return null;
    seen.add(k);
    for (let i = 0; i < lv.columns.length; i++) if (g.tunnels[i].length) {
      const r = dfs([...seq, i]);
      if (r) return r;
    }
    return null;
  };
  return dfs([]);
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ ...devices['iPhone 13'] });
const page = await ctx.newPage();
const errors: string[] = [];
page.on('pageerror', (e) => errors.push(String(e)));
const T = () => page.evaluate(() => (window as any).__mo.view.targets());
const idle = async () => {
  for (let i = 0; i < 400; i++) {
    const t = await T();
    if (!t.busy || t.status !== 'play') return t;
    await page.waitForTimeout(50);
  }
  throw new Error('never settled');
};

// 1. jam + rescue
{
  const n = 4;
  const seq = jamSequence(LEVELS[n - 1])!;
  check(!!seq, `found a jamming order for level ${n}: ${seq}`);
  await page.goto(`${url}?level=${n}&speed=8`);
  await page.waitForFunction(() => (window as any).__mo?.view);
  for (const i of seq) {
    const t = await idle();
    await page.touchscreen.tap(t.tunnels[i].x, t.tunnels[i].y);
    await page.waitForTimeout(80);
  }
  await idle();
  await page.getByText('Traffic jam!').waitFor({ timeout: 4000 });
  check(true, 'traffic jam dialog shows');
  await page.getByText('Dig a spare chamber').click();
  const t = await T();
  check(t.status === 'play' && t.slots.length === LEVELS[n - 1].slots + 1, 'digging adds a chamber and play goes on');
}

// 2. hint
{
  await page.goto(`${url}?level=6`);
  await page.waitForFunction(() => (window as any).__mo?.view);
  await page.getByLabel('Hint').click();
  await page.waitForFunction(() => (window as any).__mo.view.hint, null, { timeout: 8000 });
  const hint = await page.evaluate(() => (window as any).__mo.view.hint);
  check(hint.kind === 't', `hint points at a tunnel: ${JSON.stringify(hint)}`);
  await page.getByText('Hints cost a star').waitFor({ timeout: 2000 });
  check(true, 'hint explains its cost');
}

// 3. unlocking and saving (fresh storage)
{
  await page.goto(url);
  await page.evaluate(() => localStorage.clear());
  await page.goto(url);
  await page.getByText('Picnic album').click();
  const locked = await page.locator('.card.locked').count();
  check(locked === LEVELS.length - 2, `levels 1-2 open at first (${locked} locked)`);
  await page.locator('.card').first().click();
  for (const mv of LEVELS[0].solution) {
    const t = await idle();
    const p = t.tunnels[Number(mv.slice(1))];
    await page.touchscreen.tap(p.x, p.y);
  }
  await page.getByText('Picnic raided!').waitFor({ timeout: 20000 });
  const stars = await page.locator('.dlg .stars i').count();
  check(stars === 3, `three stars at par (${stars})`);
  await page.getByText('Album').click();
  const locked2 = await page.locator('.card.locked').count();
  check(locked2 === LEVELS.length - 3, `clearing level 1 opens level 3 (${locked2} locked)`);
  await page.reload();
  await page.getByText('Picnic album').click();
  check((await page.locator('.card.locked').count()) === LEVELS.length - 3, 'progress survives a reload');
}

check(errors.length === 0, `no page errors ${errors.join(' | ')}`);
await browser.close();
process.exit(fails ? 1 : 0);
