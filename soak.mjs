// Soak: idle behaviour. Frames must stop (Rune requests frames only while work is pending),
// memory must stay flat. Usage: node soak.mjs [--seconds 180] [--mode shape] [--scene 2000]
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { join, extname } from 'node:path';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const get = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; };
const seconds = Number(get('seconds', '180'));
const mode = get('mode', 'shape');
const scene = get('scene', '2000');
const outFile = get('out', '');

const root = new URL('./web/', import.meta.url).pathname;
const mimes = { '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.ttf': 'font/ttf' };
const server = createServer((req, res) => {
  const p = req.url.split('?')[0];
  const f = p === '/' ? 'index.html' : p.slice(1);
  const file = join(root, f);
  if (p === '/poll-data') { res.writeHead(200); res.end('{}'); return; }
  if (!existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': mimes[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const url = `http://127.0.0.1:${port}/?scene=${scene}&mode=${mode}`;
console.log('soaking', url, `${seconds}s`);

const browser = await chromium.launch({ args: ['--enable-unsafe-webgpu'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForSelector('canvas[data-rune-canvas]', { timeout: 45000 });
await page.waitForTimeout(2000);

const snap = () => page.evaluate(() => {
  const w = window.__spikePerf;
  const frames = w?.frames ?? [];
  const mem = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null;
  return { frameCount: frames.length, lastFrameT: frames.at(-1)?.t ?? 0, memMB: mem };
});

const samples = [await snap()];
for (let s = 10; s <= seconds; s += 10) {
  await page.waitForTimeout(10_000);
  samples.push(await snap());
}
// frame delta over the last window: idle app should add ~0 frames after settling
const first = samples[0], last = samples[samples.length - 1];
const mid = samples[Math.floor(samples.length / 2)];
const result = {
  seconds, mode, scene,
  framesStart: first.frameCount, framesMid: mid.frameCount, framesEnd: last.frameCount,
  framesAddedInSecondHalf: last.frameCount - mid.frameCount,
  memStartMB: first.memMB, memEndMB: last.memMB,
  memGrowthMB: (first.memMB != null && last.memMB != null) ? last.memMB - first.memMB : null,
  samples: samples.map(s => ({ f: s.frameCount, m: s.memMB })),
};
console.log(JSON.stringify(result, null, 2));
if (outFile) writeFileSync(outFile, JSON.stringify(result, null, 2));
await browser.close();
server.close();
process.exit(0);
