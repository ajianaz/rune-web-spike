// Phone probe via Playwright connectOverCDP (robust). Tab already open.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const args = process.argv.slice(2);
const get = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : d; };
const scene = get('scene', '2000');
const mode = get('mode', 'shape');

const browser = await chromium.connectOverCDP('http://localhost:9222');
const contexts = browser.contexts();
const page = contexts[0]?.pages().find(p => p.url().includes('8123'));
if (!page) { console.error('spike tab not found'); process.exit(1); }
console.log('attached:', page.url().slice(0, 70));
await page.goto(`http://localhost:8123/?scene=${scene}&mode=${mode}&cpu=1`, { timeout: 60000 });
await page.waitForSelector('canvas[data-rune-canvas]', { timeout: 30000 });
await page.waitForTimeout(4000);
const caps = await page.evaluate(() => ({ w: screen.width, h: screen.height, dpr: devicePixelRatio,
  webgl: !!document.createElement('canvas').getContext('webgl2'),
  webgpu: !!navigator.gpu }));
console.log('device:', JSON.stringify(caps));
await page.evaluate(() => { window.__rafLog = []; window.__rafStop = false;
  const loop = (t) => { window.__rafLog.push(t); if (!window.__rafStop) requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  window.__spikePerf.frames.length = 0; });
// warm the first-wheel hole
const vp = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
await page.mouse.move(vp.w / 2, vp.h / 2);
await page.mouse.wheel(0, 120);
await page.waitForTimeout(3500);
await page.evaluate(() => { window.__rafLog.length = 0; window.__spikePerf.frames.length = 0; });
// saturated pan via wheel
for (let i = 0; i < 80; i++) { await page.mouse.wheel(0, 6); }
await page.waitForTimeout(1500);
const pan = await page.evaluate(() => {
  const log = window.__rafLog; window.__rafStop = true;
  const deltas = log.slice(1).map((t, i) => t - log[i]).filter(d => d > 0 && d < 2000).sort((a, b) => a - b);
  const q = p => deltas.length ? +deltas[Math.floor(p * (deltas.length - 1))].toFixed(1) : null;
  const fs = window.__spikePerf.frames;
  const fd = fs.slice(1).map((f, i) => fs[i + 1].t - fs[i].t).filter(d => d > 0 && d < 2000).sort((a, b) => a - b);
  const fq = p => fd.length ? +fd[Math.floor(p * (fd.length - 1))].toFixed(1) : null;
  const over = (ms) => fd.filter(d => d > ms).length;
  return { rafTicks: log.length, rafP50: q(0.5), rafP95: q(0.95), rafMax: deltas[deltas.length - 1] ?? null,
    runeFrames: fs.length, frameP50: fq(0.5), frameP95: fq(0.95), frameMax: fd[fd.length - 1] ?? null,
    framesOver50: over(50) };
});
console.log(JSON.stringify({ side: 'phone', device: 'Redmi Note 10 Pro (M2101K6G)', android: 13, browser: 'Brave 158', scene: Number(scene), mode, panZoom1: pan }));
await browser.close();
process.exit(0);
