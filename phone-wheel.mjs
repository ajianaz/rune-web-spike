import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const browser = await chromium.connectOverCDP('http://localhost:9222');
const page = browser.contexts()[0]?.pages().find(p => p.url().includes('8123'));
if (!page) { console.error('tab not found'); process.exit(1); }
await page.goto(`http://localhost:8123/?scene=500&mode=shape&cpu=1`, { timeout: 60000 });
await page.waitForSelector('canvas[data-rune-canvas]', { timeout: 30000 });
await page.waitForTimeout(5000);
const vp = await page.evaluate(() => ({ w: window.innerWidth, h: window.innerHeight }));
await page.evaluate(() => { window.__rafLog = []; window.__rafStop = false;
  const loop = (t) => { window.__rafLog.push(t); if (!window.__rafStop) requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  window.__spikePerf.frames.length = 0; });
await page.mouse.move(vp.w / 2, vp.h / 2);
const t0 = Date.now();
await page.mouse.wheel(0, 120);
// wait for first frame after the wheel
await page.waitForFunction(() => window.__spikePerf.frames.length > 0, null, { timeout: 15000 });
const tFrame = Date.now();
await page.waitForTimeout(2000);
const gaps = await page.evaluate(() => {
  const fs = window.__spikePerf.frames;
  const out = [];
  for (let i = 1; i < fs.length; i++) out.push(+(fs[i].t - fs[i - 1].t).toFixed(1));
  return out;
});
console.log(JSON.stringify({ side: 'phone', firstFrameAfterWheelMs: tFrame - t0, gaps }));
await browser.close();
process.exit(0);
