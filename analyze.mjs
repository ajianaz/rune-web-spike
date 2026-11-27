import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const browser = await chromium.launch();
const page = await browser.newPage();
for (const name of ['1-overview', '2-zoomed-selection', '3-mosaic']) {
  const b64 = readFileSync(`shots/${name}.png`).toString('base64');
  const stats = await page.evaluate(async (b64) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + b64;
    await new Promise(r => { img.onload = r; });
    const c = document.createElement('canvas');
    c.width = img.width; c.height = img.height;
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const colors = new Map();
    for (let i = 0; i < d.length; i += 40) { // sample
      const k = `${d[i]},${d[i+1]},${d[i+2]}`;
      colors.set(k, (colors.get(k) || 0) + 1);
    }
    const top = [...colors.entries()].sort((a,b)=>b[1]-a[1]).slice(0,5);
    return { w: img.width, h: img.height, unique: colors.size, top };
  }, b64);
  console.log(name, JSON.stringify(stats));
}
await browser.close();
