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
const url = `http://127.0.0.1:${port}/?scene=2000&mode=els`;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
await page.goto(url, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('canvas[data-rune-canvas]', { timeout: 45000 });
await page.waitForTimeout(2500);
const dump = await page.evaluate(() => {
  const rootEl = document.querySelector('[data-rune-a11y]');
  if (!rootEl) return { mirror: false };
  const tags = {};
  const named = [];
  for (const el of rootEl.querySelectorAll('*')) {
    const tag = el.tagName.toLowerCase();
    tags[tag] = (tags[tag] || 0) + 1;
    const name = el.getAttribute('aria-label') || el.textContent?.trim().slice(0, 30);
    if (name && named.length < 20) named.push(`<${tag}> "${name}"`);
  }
  return { mirror: true, tags, named };
});
console.log(JSON.stringify(dump, null, 2));
await browser.close(); server.close();
