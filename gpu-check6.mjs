import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
for (const [name, opts] of [
  ['brave', { headless: false, executablePath: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', args: ['--enable-unsafe-webgpu', '--no-sandbox'] }],
  ['edge', { headless: false, executablePath: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', args: ['--enable-unsafe-webgpu', '--no-sandbox'] }],
]) {
  try {
    const browser = await chromium.launch(opts);
    const page = await browser.newPage();
    await page.goto('about:blank');
    const info = await page.evaluate(async () => {
      if (!navigator.gpu) return { webgpu: false };
      const adapter = await navigator.gpu.requestAdapter();
      if (!adapter) return { webgpu: true, adapter: null };
      const di = adapter.info || {};
      return { webgpu: true, vendor: di.vendor, arch: di.architecture, fallback: adapter.isFallbackAdapter };
    });
    console.log(name + ':', JSON.stringify(info));
    await browser.close();
  } catch (e) { console.log(name, 'fail:', String(e).slice(0, 90)); }
}
