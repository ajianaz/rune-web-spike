// E3 worst case: zoom OUT until every node is drawn, measure frame times while panning
// with the full scene visible. Usage: node worst.mjs --scene 5000 --out worst.json
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, extname } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const get = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const scene = get('scene', '5000');
const mode = get('mode', 'els');
const headed = args.includes('--headed');
const renderer = get('renderer', '');
const forceCpu = args.includes('--cpu');
const outFile = get('out', '');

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
const url = `http://127.0.0.1:${port}/?scene=${scene}&mode=${mode}` + (forceCpu ? '&cpu=1' : '');
console.log('serving', url);

const launchArgs = ['--enable-unsafe-webgpu'];
if (renderer) launchArgs.push(`--use-gl=${renderer}`);
const browser = await chromium.launch({ headless: !headed, args: launchArgs });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const errors = [];
page.on('pageerror', e => errors.push(String(e).slice(0, 150)));
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('canvas[data-rune-canvas]', { timeout: 45000 });
await page.waitForTimeout(2000);

// zoom out hard: ctrl+wheel down 40 notches → zoom clamps at 0.05
await page.mouse.move(800, 500);
await page.keyboard.down('Control');
for (let i = 0; i < 40; i++) { await page.mouse.wheel(0, 120); await page.waitForTimeout(40); }
await page.keyboard.up('Control');
await page.waitForTimeout(400);

// pan across the whole scene with everything drawn
await page.evaluate(() => { window.__spikePerf.frames.length = 0; });
await page.mouse.move(400, 500);
await page.mouse.down();
for (let i = 0; i < 120; i++) { await page.mouse.move(400 + i * 8, 500 + i * 3); }
await page.mouse.up();
await page.waitForTimeout(300);

const frames = await page.evaluate(() => {
  const w = window.__spikePerf;
  const fs = w.frames;
  const deltas = fs.slice(1).map((f, i) => f.t - fs[i].t).filter(d => d > 0 && d < 1000).sort((a, b) => a - b);
  const q = p => deltas.length ? Math.round(10 * deltas[Math.floor(p * (deltas.length - 1))]) / 10 : null;
  const counts = fs.map(f => f.elements);
  return { n: fs.length, p50: q(0.5), p95: q(0.95), max: deltas[deltas.length - 1] ?? null,
    minEls: Math.min(...counts), maxEls: Math.max(...counts), last: fs[fs.length - 1] ?? null };
});
const result = { scene: Number(scene), mode, headed, forceCpu, frames: frames.n, drawnElements: [frames.minEls, frames.maxEls],
  zoom: frames.last?.zoom ?? null, p50FrameMs: frames.p50, p95FrameMs: frames.p95, maxFrameMs: frames.max, errors: errors.slice(0, 6) };
console.log(JSON.stringify(result, null, 2));
if (outFile) writeFileSync(outFile, JSON.stringify(result, null, 2));
await browser.close();
server.close();
process.exit(0);
