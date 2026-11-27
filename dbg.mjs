import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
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
const browser = await chromium.launch({ args: ['--enable-unsafe-webgpu'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const logs = [];
page.on('console', m => logs.push(m.type() + ': ' + m.text().slice(0, 160)));
page.on('pageerror', e => logs.push('PAGEERROR: ' + String(e).slice(0, 200)));
await page.goto(`http://127.0.0.1:${port}/?scene=200&mode=els&rects=1`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('canvas[data-rune-canvas]', { timeout: 45000 });
await page.waitForTimeout(4000);
const probe = await page.evaluate(() => ({
  perf: JSON.stringify(window.__spikePerf?.frames?.slice(-2) ?? -1),
  measure: window.__spikeTextMeasure ?? null,
  rects: window.__spikeTextRects ?? null,
  measureType: typeof window.__spikeTextMeasure,
}));
console.log('PROBE:', JSON.stringify(probe));
console.log('LOGS:', JSON.stringify(logs.slice(0, 10)));
await browser.close(); server.close();
