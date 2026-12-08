#!/usr/bin/env node
// Record clips to an MP4 through the real viewer (Vite + headless Chromium),
// rendering each clip frame by frame and piping the frames into ffmpeg.
//   node tools/video.js examples/beagle/recipe.json --out out/beagle.mp4
//        [--clips idle,walk,run] [--view side] [--seconds 3] [--fps 30]
//        [--size 1280x720] [--voxel 0.008] [--no-label]
// Each clip plays for at least --seconds (whole loops), labelled with its name.
// Needs ffmpeg on PATH (or FFMPEG=/path/to/ffmpeg).

import { mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const require = createRequire(import.meta.url);

function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) { args._.push(a); continue; }
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) args[a.slice(2)] = true;
    else { args[a.slice(2)] = next; i++; }
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args._.length !== 1 || !args.out) {
    console.error('usage: video.js examples/NAME/recipe.json --out FILE.mp4 [--clips a,b] [--view side] [--seconds 3] [--fps 30] [--size 1280x720] [--voxel V] [--no-label]');
    process.exit(2);
  }
  const name = path.basename(path.dirname(path.resolve(args._[0])));
  const fps = Number(args.fps || 30);
  const seconds = Number(args.seconds || 3);
  const view = args.view || 'side';
  const [width, height] = (args.size || '1280x720').split('x').map(Number);
  await mkdir(path.dirname(path.resolve(args.out)), { recursive: true });

  const server = await createServer({ root: path.resolve(import.meta.dirname, '..'), logLevel: 'error', server: { port: 0 } });
  await server.listen();
  let playwright;
  try { playwright = require('playwright'); } catch { playwright = await import('playwright'); }
  const browser = await playwright.chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  const ffmpeg = spawn(process.env.FFMPEG || 'ffmpeg', [
    '-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(fps), '-i', '-',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '18', '-movflags', '+faststart', args.out,
  ], { stdio: ['pipe', 'inherit', 'inherit'] });
  const finished = new Promise((resolve, reject) => {
    ffmpeg.on('error', reject);
    ffmpeg.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg exited with ${code}`))));
  });
  const write = (buffer) => new Promise((resolve) => { if (ffmpeg.stdin.write(buffer)) resolve(); else ffmpeg.stdin.once('drain', resolve); });

  try {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => console.error('page error:', e.message));
    const q = new URLSearchParams({ recipe: name, bare: '1', view });
    if (args.voxel) q.set('voxel', args.voxel);
    await page.goto(`${server.resolvedUrls.local[0]}?${q}`);
    await page.waitForFunction(() => window.__viewerReady || window.__viewerError, null, { timeout: 180000 });
    const error = await page.evaluate(() => window.__viewerError);
    if (error) throw new Error(error);
    const available = await page.evaluate(() => [...document.getElementById('clip').options].map((o) => o.value).filter(Boolean));
    const clips = args.clips ? String(args.clips).split(',') : available;
    for (const clip of clips) if (!available.includes(clip)) throw new Error(`no clip "${clip}" (have ${available.join(', ')})`);

    // Frame the camera on the rest pose once so every clip shares it.
    await page.evaluate((v) => window.__restView(v), view);
    let total = 0;
    for (const clip of clips) {
      const duration = await page.evaluate((c) => {
        const o = [...document.getElementById('clip').options].find((x) => x.value === c);
        return Number(o.textContent.match(/\(([\d.]+) s\)/)[1]);
      }, clip);
      const loops = Math.max(1, Math.ceil(seconds / duration));
      const frames = Math.round(loops * duration * fps);
      const label = args['no-label'] ? '' : clip;
      for (let i = 0; i < frames; i++) {
        const t = ((i / fps) % duration) / duration;
        const url = await page.evaluate(([c, x, l]) => window.__captureFrame(c, x, l), [clip, t, label]);
        await write(Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
      }
      total += frames;
      console.error(`  ${clip}: ${loops} loop(s), ${frames} frames`);
    }
    ffmpeg.stdin.end();
    await finished;
    console.log(JSON.stringify({ mp4: args.out, clips, frames: total, seconds: +(total / fps).toFixed(2), fps, size: `${width}x${height}` }));
  } catch (e) {
    ffmpeg.stdin.destroy();
    ffmpeg.kill();
    throw e;
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
