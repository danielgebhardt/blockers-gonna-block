/** Screenshot a level on a given device: npx tsx e2e/device.ts "iPhone SE" 10 */
import { mkdirSync } from 'node:fs';
import { chromium, devices } from 'playwright';
const [dev = 'iPhone SE', lvl = '10'] = process.argv.slice(2);
mkdirSync('e2e/shots', { recursive: true });
const browser = await chromium.launch();
const page = await (await browser.newContext({ ...devices[dev], deviceScaleFactor: 2 })).newPage();
await page.goto(`http://localhost:4173/?level=${lvl}&all`);
await page.waitForTimeout(800);
await page.screenshot({ path: `e2e/shots/device-${dev.replace(/\W+/g, '_')}-${lvl}.png` });
await browser.close();
