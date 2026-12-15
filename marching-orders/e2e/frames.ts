/** Frames of a level in motion, for eyeballing: npx tsx e2e/frames.ts <level> <taps e.g. t0,t1> [ms,ms,...] */
import { mkdirSync } from 'node:fs';
import { chromium, devices } from 'playwright';
const [lvl = '3', taps = 't0', times = '300,900,1600,2600'] = process.argv.slice(2);
mkdirSync('e2e/shots', { recursive: true });
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices['iPhone 13'], deviceScaleFactor: 2 })).newPage();
await page.goto(`http://localhost:4173/?level=${lvl}&all`);
await page.waitForFunction(() => (window as any).__mo?.view);
const t = await page.evaluate(() => (window as any).__mo.view.targets());
for (const mv of taps.split(',')) {
  const p = t.tunnels[Number(mv.slice(1))];
  await page.touchscreen.tap(p.x, p.y);
  await page.waitForTimeout(150);
}
let last = 0;
for (const ms of times.split(',').map(Number)) {
  await page.waitForTimeout(ms - last);
  last = ms;
  await page.screenshot({ path: `e2e/shots/frame-${lvl}-${ms}.png` });
}
await browser.close();
