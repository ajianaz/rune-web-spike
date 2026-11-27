// Screenshots of the Rune harness for review. Usage: node shots.mjs [--scene N]
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, extname } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const get = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const scene = get('scene', '2000');
const mode = get('mode', 'shape');

const root = new URL('./web/', import.meta.url).pathname;
const mimes = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.ttf': 'font/ttf' };
const server = createServer((req, res) => {
  const p = req.url.split('?')[0];
  const f = p === '/' ? 'index.html' : p.slice(1);
  const file = join(root, f);
  if (!existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': mimes[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const url = `http://127.0.0.1:${port}/?scene=${scene}&mode=${mode}`;
console.log('serving', url);

mkdirSync(new URL('./shots/', import.meta.url).pathname, { recursive: true });
const shot = (name) => new URL(`./shots/${name}.png`, import.meta.url).pathname;

const browser = await chromium.launch({ args: ['--enable-unsafe-webgpu'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('canvas[data-rune-canvas]', { timeout: 45000 });
await page.waitForTimeout(3000); // fonts + first frames

// 1. overview: zoom 1, pan 0 — toolbar, cards top-left, grid, status bar
await page.screenshot({ path: shot('1-overview') });
console.log('shot 1-overview');

// 2. select a card, zoom in a little (ctrl+wheel x4 ≈ 2.9x), pan slightly
await page.mouse.click(80, 62);          // node-0
await page.mouse.move(800, 500);
await page.keyboard.down('Control');
for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, -120); await page.waitForTimeout(50); }
await page.keyboard.up('Control');
await page.mouse.move(700, 450);
await page.mouse.down();
for (let i = 0; i < 6; i++) { await page.mouse.move(700 + i * 14, 450 + i * 6); await page.waitForTimeout(40); }
await page.mouse.up();
await page.waitForTimeout(700);
await page.screenshot({ path: shot('2-zoomed-selection') });
console.log('shot 2-zoomed-selection');

// 3. zoom out to a mosaic: whole scene visible (culled/un-culled boundary case, visual check)
await page.mouse.move(800, 500);
await page.keyboard.down('Control');
for (let i = 0; i < 14; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(40); }
await page.keyboard.up('Control');
await page.waitForTimeout(700);
await page.screenshot({ path: shot('3-mosaic') });
console.log('shot 3-mosaic');

const state = await page.evaluate(() => window.__spikePerf?.frames?.at(-1) ?? null);
console.log('last frame:', JSON.stringify(state));
await browser.close();
server.close();
process.exit(0);
