import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
import { createServer } from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';
const root = new URL('./web/', import.meta.url).pathname;
const server = createServer((req, res) => {
  const p = req.url.split('?')[0];
  const f = p === '/' ? 'browser-wheel.html' : p.slice(1);
  const file = join(root, f);
  if (!existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end(readFileSync(file));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const browser = await chromium.launch({ headless: false, args: ['--enable-unsafe-webgpu'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(2000);
await page.mouse.move(720, 450);
await page.mouse.wheel(0, 120);
await page.waitForTimeout(600);
const gaps = await page.evaluate(() => {
  const g = window.__gaps.slice(1);
  return { ticks: g.length, worst: g.sort((a, b) => b - a).slice(0, 4) };
});
console.log('bare-canvas rAF gaps:', JSON.stringify(gaps));
await browser.close(); server.close();
