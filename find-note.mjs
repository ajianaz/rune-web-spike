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
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
await page.goto(`http://127.0.0.1:${port}/?scene=500&mode=shape`, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('canvas[data-rune-canvas]', { timeout: 45000 });
await page.waitForTimeout(1500);
const found = await page.evaluate(() => {
  const out = [];
  const rootEl = document.querySelector('[data-rune-a11y]');
  for (const el of (rootEl?.querySelectorAll('*') ?? [])) {
    const r = el.getBoundingClientRect();
    const label = el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 20);
    if (r.y > 800) out.push({ tag: el.tagName, label, x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) });
  }
  const ta = document.querySelector('textarea[aria-label="Text input"]');
  const tar = ta?.getBoundingClientRect();
  return { bottomEls: out.slice(0, 12), textarea: tar ? { x: Math.round(tar.x), y: Math.round(tar.y), w: Math.round(tar.width), h: Math.round(tar.height) } : null };
});
console.log(JSON.stringify(found, null, 1));
await browser.close(); server.close();
