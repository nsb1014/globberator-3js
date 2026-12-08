#!/usr/bin/env node
// Headless review renders through the real viewer (Vite + Chromium).
//   node tools/render.js examples/beagle/recipe.json --out DIR
//        [--views side,front,three_quarter,top,head] [--voxel 0.006] [--bone NAME] [--size 1200x800]
//        [--clip NAME --frames 8]   frames sampled evenly through the clip
//   node tools/render.js --glb FILE.glb --out DIR [--lod N] [...]   render an exported GLB instead

import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) { args[argv[i].slice(2)] = argv[i + 1]; i++; } else args._.push(argv[i]);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if ((args._.length !== 1 && !args.glb) || !args.out) {
    console.error('usage: render.js examples/NAME/recipe.json --out DIR [--views a,b] [--voxel V] [--bone NAME]');
    process.exit(2);
  }
  const name = args.glb ? '' : path.basename(path.dirname(path.resolve(args._[0])));
  const views = (args.views || 'side,front,three_quarter,top,head').split(',');
  const [width, height] = (args.size || '1200x800').split('x').map(Number);
  await mkdir(args.out, { recursive: true });

  const server = await createServer({ root: path.resolve(import.meta.dirname, '..'), logLevel: 'error', server: { port: 0, fs: { strict: false } } });
  await server.listen();
  const url = server.resolvedUrls.local[0];
  let playwright;
  try { playwright = require('playwright'); } catch { playwright = await import('playwright'); }
  const browser = await playwright.chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => console.error('page error:', e.message));
    const q = new URLSearchParams({ recipe: name, bare: '1', view: views[0] });
    if (args.glb) q.set('glb', `/@fs${path.resolve(args.glb)}`);
    if (args.lod) q.set('lod', args.lod);
    if (args.glb && !args.clip) q.set('rest', '1');
    if (args.voxel) q.set('voxel', args.voxel);
    if (args.bone) q.set('bone', args.bone);
    await page.goto(`${url}?${q}`);
    await page.waitForFunction(() => window.__viewerReady || window.__viewerError, null, { timeout: 180000 });
    const error = await page.evaluate(() => window.__viewerError);
    if (error) throw new Error(error);
    const frames = args.clip ? Number(args.frames || 8) : 0;
    for (const view of views) {
      await page.evaluate((v) => window.__setView(v), view);
      if (!frames) {
        await page.waitForTimeout(400);
        const file = path.join(args.out, `${args.lod ? `lod${args.lod}_` : ''}${view}${args.bone ? `_${args.bone}` : ''}.png`);
        await page.screenshot({ path: file });
        console.log(file);
        continue;
      }
      for (let i = 0; i < frames; i++) {
        await page.evaluate(([c, t]) => window.__setClipTime(c, t), [args.clip, i / frames]);
        await page.waitForTimeout(150);
        const file = path.join(args.out, `${view}_${args.clip}_${String(i).padStart(2, '0')}.png`);
        await page.screenshot({ path: file });
        console.log(file);
      }
    }
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
