/**
 * Opens the first level of every set with a fresh save, so its "New: <set>"
 * tip pops up, and checks that no error is thrown and the game loop keeps
 * running (an exception in the tip froze the game on levels 221, 251 and 281).
 *
 *   npx tsx e2e/tips.ts [--shots]
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, devices } from 'playwright';
import { build, preview } from 'vite';
import type { LevelDef } from '../src/core/types';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const levels: LevelDef[] = JSON.parse(readFileSync(join(root, 'src/levels/levels.json'), 'utf8'));
const shots = process.argv.includes('--shots');
const shotsDir = join(root, 'e2e/shots');
if (shots) mkdirSync(shotsDir, { recursive: true });

await build({ root, logLevel: 'warn' });
const server = await preview({ root, preview: { port: 4174, strictPort: false }, logLevel: 'warn' });
const url = server.resolvedUrls?.local[0] ?? 'http://localhost:4174/';
const exe = process.env.PW_CHROMIUM ?? (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
let failures = 0;
for (const lvl of levels.filter((l) => l.tip)) {
  // a new context each time: empty localStorage, so the tip has not been seen
  const ctx = await browser.newContext({ ...devices['Pixel 7'], deviceScaleFactor: shots ? 2 : 1 });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`${url}?level=${lvl.index}`);
  await page.waitForFunction(() => (window as any).__bgb?.play?.info().index > 0, null, { timeout: 15000 });
  // the tip opens 250 ms in (scene time); give slow software GL a while
  const overlay = await page
    .waitForFunction(() => (window as any).__bgb.play.info().overlay === true, null, { timeout: 5000 })
    .then(() => true, () => false);
  const frame = () => page.evaluate(() => (window as any).__bgb.game.loop.frame as number);
  const f0 = await frame();
  await page.waitForTimeout(500);
  const f1 = await frame();
  if (shots) await page.screenshot({ path: join(shotsDir, `L${lvl.index}-tip.png`) });
  const problems = [...errors];
  if (f1 <= f0) problems.push('game loop stopped');
  if (!overlay) problems.push('tip did not open');
  if (problems.length) {
    failures++;
    console.log(`✗ level ${lvl.index} (${lvl.id}): ${problems.join('; ')}`);
  } else console.log(`✓ level ${lvl.index} (${lvl.id}) tip shown, loop running`);
  await ctx.close();
}
await browser.close();
server.httpServer.close();
process.exit(failures ? 1 : 0);
