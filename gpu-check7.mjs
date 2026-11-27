import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const browser = await chromium.launch({
  headless: false,
  executablePath: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  args: ['--enable-unsafe-webgpu', '--use-angle=metal', '--no-first-run', '--disable-features=BraveRewrite'],
});
const page = await browser.newPage();
await page.goto('chrome://gpu');
await page.waitForTimeout(2000);
const gpu = await page.evaluate(() => document.body.innerText.slice(0, 2000));
console.log(gpu.split('\n').filter(l => /webgpu|graphics feature/i.test(l)).slice(0, 8).join('\n'));
await browser.close();
