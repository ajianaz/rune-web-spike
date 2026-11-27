import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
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
const browser = await chromium.launch({ headless: false, args: ['--enable-unsafe-webgpu'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(`http://127.0.0.1:${port}/?scene=100&mode=shape&cpu=1`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('canvas[data-rune-canvas]', { timeout: 45000 });
await page.waitForTimeout(2000);
const before = await page.screenshot();
await page.mouse.move(720, 450);
await page.mouse.wheel(0, 240);
await page.waitForTimeout(1200);
const after = await page.screenshot();
// diff lengths + a quick hash compare
console.log('shot bytes:', before.length, after.length, 'changed:', before.length !== after.length);
const frames = await page.evaluate(() => window.__spikePerf.frames.map((f, i) => (i === 0 ? 0 : +(f.t - window.__spikePerf.frames[i - 1].t).toFixed(1))));
console.log('gaps:', JSON.stringify(frames));
await browser.close(); server.close();
