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
await page.evaluate(() => { window.__spikePerf.frames.length = 0; });
// move + wheel back-to-back
await page.mouse.move(720, 450);
await page.mouse.wheel(0, 240);
await page.waitForTimeout(100);
await gaps();
async function gaps() {
  const r = await page.evaluate(() => {
    const fs = window.__spikePerf.frames;
    const out = [];
    for (let i = 1; i < fs.length; i++) out.push(+(fs[i].t - fs[i - 1].t).toFixed(1));
    return out;
  });
  console.log('gaps:', JSON.stringify(r));
  return r;
}
await page.waitForTimeout(120);
await page.mouse.move(724, 452);  // second wake right after
await page.waitForTimeout(300);
await gaps('with second wake:');


