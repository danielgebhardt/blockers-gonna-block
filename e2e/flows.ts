/**
 * UI flows with real touches on a Pixel 7 viewport:
 *  - undo restores the board and costs a star
 *  - a hint shows the next optimal move and costs a star
 *  - walking into a dead end (found by the solver) triggers the "stuck" warning
 *  - stopping on a paint pot repaints the block and ends the move; undo takes the paint back
 *  - an exit swaps the posts, one under a block springs up once it has moved off; undo puts them back
 * Saves screenshots to e2e/shots/flow-*.png.
 *
 *   npx tsx e2e/flows.ts
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type CDPSession, type Page, chromium, devices } from 'playwright';
import { build, preview } from 'vite';
import { applyMove, compile, fillOccupancy, fromMove, initialState, legalMoves, postUp, replay, toMove, type Compiled, type State } from '../src/core/engine';
import { solve } from '../src/core/solver';
import type { LevelDef, Move, Side } from '../src/core/types';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const levels: LevelDef[] = JSON.parse(readFileSync(join(root, 'src/levels/levels.json'), 'utf8'));
const shots = join(root, 'e2e/shots');
mkdirSync(shots, { recursive: true });
const DIR: Record<Side, [number, number]> = { N: [0, -1], S: [0, 1], W: [-1, 0], E: [1, 0] };

const info = (page: Page) => page.evaluate(() => (window as any).__bgb.play.info());

async function idle(page: Page) {
  for (let t = 0; t < 200; t++) {
    const i = await info(page);
    if (!i.busy) return i;
    await page.waitForTimeout(50);
  }
  throw new Error('busy');
}

async function touch(cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
}

async function tap(page: Page, cdp: CDPSession, x: number, y: number) {
  await touch(cdp, 'touchStart', x, y);
  await page.waitForTimeout(40);
  await touch(cdp, 'touchEnd');
  await page.waitForTimeout(150);
}

async function drag(page: Page, cdp: CDPSession, lvl: LevelDef, m: Move) {
  const i = await idle(page);
  const path: number[] = await page.evaluate(([b, a]) => (window as any).__bgb.play.path(b, a), [m.b, m.y * lvl.w + m.x]);
  const cell = lvl.blocks[m.b].cells[0];
  let px = i.pos[m.b] % lvl.w;
  let py = Math.floor(i.pos[m.b] / lvl.w);
  let x = i.ox + (px + cell[0] + 0.5) * i.cs;
  let y = i.oy + (py + cell[1] + 0.5) * i.cs;
  await touch(cdp, 'touchStart', x, y);
  for (const a of path.slice(1)) {
    const nx = a % lvl.w;
    const ny = Math.floor(a / lvl.w);
    x += (nx - px) * i.cs;
    y += (ny - py) * i.cs;
    px = nx;
    py = ny;
    await touch(cdp, 'touchMove', x, y);
  }
  if (m.g !== undefined) {
    const [dx, dy] = DIR[lvl.gates[m.g].side];
    for (let k = 1; k <= 5; k++) await touch(cdp, 'touchMove', x + dx * i.cs * 0.25 * k, y + dy * i.cs * 0.25 * k);
  }
  await touch(cdp, 'touchEnd');
  await page.waitForTimeout(m.g !== undefined ? 450 : 150);
  await idle(page);
}

/**
 * Find a trap: follow the optimal solution and, at each step, try every exit
 * that is available; return the prefix plus the first exit that makes the
 * level unsolvable (only shifting gates can do this).
 */
function findDeadEnd(lvl: LevelDef): Move[] | null {
  const c = compile(lvl);
  let s = initialState(c);
  for (let k = 0; k < lvl.solution.length; k++) {
    for (const m of legalMoves(c, s)) {
      if (m.g < 0) continue;
      if (solve(c, applyMove(c, s, m), { maxNodes: 200_000 }).solvable === false)
        return [...lvl.solution.slice(0, k), toMove(c, m)];
    }
    s = applyMove(c, s, fromMove(c, lvl.solution[k]));
  }
  return null;
}

function check(cond: unknown, msg: string) {
  if (!cond) throw new Error(msg);
  console.log('✓ ' + msg);
}

async function open(ctx: any, url: string, index: number) {
  const page: Page = await ctx.newPage();
  await page.goto(`${url}?level=${index}`);
  await page.waitForFunction(() => (window as any).__bgb?.play?.info().index > 0, null, { timeout: 20000 });
  await page.waitForTimeout(400);
  await page.evaluate(() => (window as any).__bgb.play.closeOverlay());
  const cdp = await ctx.newCDPSession(page);
  return { page, cdp };
}

async function main() {
  if (!process.env.E2E_NO_BUILD) await build({ root, logLevel: 'error' });
  const server = await preview({ root, preview: { port: 4323, strictPort: false }, logLevel: 'error' });
  const url = server.resolvedUrls!.local[0];
  const exe = process.env.PW_CHROMIUM ?? (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
  const browser = await chromium.launch({ executablePath: exe, args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ctx = await browser.newContext({ ...devices['Pixel 7'] });
  let ok = true;
  try {
    // --- undo
    {
      const lvl = levels[0];
      const { page, cdp } = await open(ctx, url, lvl.index);
      // level 1 opens with a reposition: use it to check move merging
      const first = lvl.solution[0];
      if (first.g !== undefined) throw new Error('expected a reposition first');
      const home = { b: first.b, x: lvl.blocks[first.b].x, y: lvl.blocks[first.b].y };
      await drag(page, cdp, lvl, first);
      check((await info(page)).moves === 1, 'a drag counts as one move');
      await drag(page, cdp, lvl, home);
      check((await info(page)).moves === 0, 'dragging the same block straight back cancels the move');
      await drag(page, cdp, lvl, first);
      await drag(page, cdp, lvl, lvl.solution[1]);
      let i = await info(page);
      check(i.moves === 2, 'a different block starts a new move');
      const before = 1;
      // tap near the bottom-right of the button: the whole button must be tappable
      const [ux, uy, uw, uh] = i.buttons.undo;
      await tap(page, cdp, ux + uw * 0.38, uy + uh * 0.35);
      await page.waitForTimeout(300);
      i = await info(page);
      check(i.moves === before && i.usedUndo, 'undo takes the move back (tapped at the button corner)');
      check(i.stars === 2, 'undo costs a star (3 → 2 max)');
      // --- hint
      const [hx, hy, hw, hh] = i.buttons.hint;
      await tap(page, cdp, hx - hw * 0.38, hy - hh * 0.35);
      await page.waitForTimeout(700);
      i = await info(page);
      check(i.hintShown && i.usedHint, 'hint shows the next move');
      check(i.stars === 1, 'hint costs a star too');
      await page.screenshot({ path: join(shots, 'flow-hint.png') });
      await page.close();
    }
    // --- stuck detection on a shifting-gate level, and on a posts level
    for (const [set, what] of [[6, 'shifting-gate'], [15, 'posts']] as const) {
    if (!levels.some((l) => l.set === set)) continue;
    let stuckTested = false;
    for (const lvl of levels.filter((l) => l.set === set)) {
      const dead = findDeadEnd(lvl);
      if (!dead) continue;
      const { page, cdp } = await open(ctx, url, lvl.index);
      for (const m of dead) await drag(page, cdp, lvl, m);
      await page.waitForTimeout(1500);
      const i = await info(page);
      check(/No way out/.test(i.toast), `level ${lvl.index}: dead end after ${dead.length} moves is reported`);
      await page.screenshot({ path: join(shots, `flow-stuck-${set}.png`) });
      await tap(page, cdp, i.buttons.undo[0], i.buttons.undo[1]);
      await page.waitForTimeout(400);
      check(!(await info(page)).toast, 'undo clears the warning');
      await page.close();
      stuckTested = true;
      break;
    }
    check(stuckTested, `found a ${what} level with a dead end to test`);
    }
    // --- paint pots: a repaint ends the move, undo takes it back
    const paintLvl = levels.find((l) => l.paints?.length);
    if (paintLvl) {
      const lvl = paintLvl;
      const c = compile(lvl);
      // the first solution move that repaints its block
      let s = initialState(c);
      let k = 0;
      for (; k < lvl.solution.length; k++) {
        const t = applyMove(c, s, fromMove(c, lvl.solution[k]));
        if (lvl.solution[k].g === undefined && t.paint[lvl.solution[k].b] !== s.paint[lvl.solution[k].b]) break;
        s = t;
      }
      check(k < lvl.solution.length, `level ${lvl.index}: its solution repaints a block (move ${k + 1})`);
      const pm = lvl.solution[k];
      const after = replay(c, lvl.solution.slice(0, k + 1));
      const again = legalMoves(c, after).find((m) => m.b === pm.b && m.g < 0);
      const { page, cdp } = await open(ctx, url, lvl.index);
      for (const m of lvl.solution.slice(0, k)) await drag(page, cdp, lvl, m);
      const before = (await info(page)).paint[pm.b];
      await drag(page, cdp, lvl, pm);
      let i = await info(page);
      check(i.moves === k + 1 && i.paint[pm.b] === after.paint[pm.b] && i.paint[pm.b] !== before, 'stopping on a pot repaints the block');
      await page.screenshot({ path: join(shots, 'flow-paint.png') });
      if (again) {
        await drag(page, cdp, lvl, toMove(c, again));
        i = await info(page);
        check(i.moves === k + 2, 'the next drag of a repainted block is a new move');
        await tap(page, cdp, i.buttons.undo[0], i.buttons.undo[1]);
        await page.waitForTimeout(300);
      }
      await tap(page, cdp, i.buttons.undo[0], i.buttons.undo[1]);
      await page.waitForTimeout(300);
      i = await info(page);
      check(i.moves === k && i.paint[pm.b] === before, 'undo takes the paint back');
      await page.close();
    }
    // --- posts: exits swap them, a held one springs up behind its block, undo puts them back
    const postLvls = levels.filter((l) => l.posts?.length);
    if (postLvls.length) {
      const shown = (c: Compiled, lvl: LevelDef, s: State) => {
        const occ = fillOccupancy(c, s);
        return lvl.posts!.map(([x, y, f]) => (postUp(s, f) && occ[y * lvl.w + x] <= 0 ? 1 : 0)).join('');
      };
      /** First solution step of any posts level that changes the posts, by an exit or by a plain move. */
      const find = (exit: boolean) => {
        for (const lvl of postLvls) {
          const c = compile(lvl);
          let s = initialState(c);
          for (let k = 0; k < lvl.solution.length; k++) {
            const t = applyMove(c, s, fromMove(c, lvl.solution[k]));
            const before = shown(c, lvl, s);
            const after = shown(c, lvl, t);
            // a plain move that lets a held post spring up
            const pops = [...after].some((v, i) => v === '1' && before[i] === '0');
            if (exit ? t.exits > s.exits && before !== after : t.exits === s.exits && pops) return { lvl, k, before, after };
            s = t;
          }
        }
        return null;
      };
      for (const exit of [true, false]) {
        const f = find(exit);
        const what = exit ? 'an exit swaps the posts' : 'a post under a block springs up once the block has moved off';
        check(f, `found a level where ${what}`);
        const { lvl, k, before, after } = f!;
        const { page, cdp } = await open(ctx, url, lvl.index);
        for (const m of lvl.solution.slice(0, k)) await drag(page, cdp, lvl, m);
        check((await info(page)).posts.join('') === before, `level ${lvl.index}: posts as expected before move ${k + 1}`);
        await drag(page, cdp, lvl, lvl.solution[k]);
        await page.waitForTimeout(400);
        let i = await info(page);
        check(i.posts.join('') === after, what);
        await page.screenshot({ path: join(shots, `flow-posts-${exit ? 'exit' : 'held'}.png`) });
        await tap(page, cdp, i.buttons.undo[0], i.buttons.undo[1]);
        await page.waitForTimeout(400);
        i = await info(page);
        check(i.moves === k && i.posts.join('') === before, 'undo puts the posts back');
        await page.close();
      }
    }
  } catch (e) {
    ok = false;
    console.log('✗ ' + (e as Error).message);
  }
  await browser.close();
  await server.close();
  process.exit(ok ? 0 : 1);
}

main();
