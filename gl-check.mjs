import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const browser = await chromium.launch({ headless: false, args: ['--enable-unsafe-webgpu'] });
const page = await browser.newPage();
await page.goto('about:blank');
const info = await page.evaluate(() => {
  const c = document.createElement('canvas');
  const gl = c.getContext('webgl2');
  const dbg = gl ? gl.getExtension('WEBGL_debug_renderer_info') : null;
  return {
    webgl2: !!gl,
    renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGPU ?? dbg.UNMASKED_RENDERER_WEBGL) : (gl ? gl.getParameter(gl.RENDERER) : null),
  };
});
console.log(JSON.stringify(info));
await browser.close();
