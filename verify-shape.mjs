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
await page.goto(`http://127.0.0.1:${port}/?scene=2000&mode=shape`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('canvas[data-rune-canvas]', { timeout: 45000 });
await page.waitForTimeout(2000);
// shape mode: node cards are NOT els; click selects only via surface drag; verify no per-node els exist
const info = await page.evaluate(() => {
  const rootEl = document.querySelector('[data-rune-a11y]');
  const buttons = rootEl ? rootEl.querySelectorAll('button').length : -1;
  const perf = window.__spikePerf?.frames?.at(-1);
  return { buttonsInMirror: buttons, elements: perf?.elements, mode: perf?.mode };
});
console.log('shape mode:', JSON.stringify(info));
await browser.close(); server.close();
