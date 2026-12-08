#!/usr/bin/env node
// Build a creature recipe into a game-ready GLB.
//   node cli/build.js RECIPE.json --out DIR [options]

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { buildAsset } from '../src/pipeline.js';

export function parseArgs(argv) {
  const args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) args[key] = true;
      else { args[key] = next; i++; }
    } else args._.push(a);
  }
  return args;
}

export const BUILD_USAGE = `usage: globberator build RECIPE.json --out DIR [options]
  --name FILE          output base name (default: recipe name)
  --no-anim            static asset
  --clips a,b          only these clips
  --root-motion        locomotion clips move the root joint (default: in place, speed in extras)
  --dense              dense vertex-coloured clay, no LODs or textures
  --lods 20000,8000,3000   triangle budgets per LOD
  --texture 1024       baked texture size
  --voxel V --smoothing N  clay resolution
  --textures           also write the baked PNGs beside the GLB`;

export async function build(argv) {
  const args = parseArgs(argv);
  if (args.help || args._.length !== 1 || !args.out) {
    console.error(BUILD_USAGE);
    return args.help ? 0 : 2;
  }
  const recipe = JSON.parse(await readFile(args._[0], 'utf8'));
  const options = {
    onProgress: (stage) => process.stderr.write(`  ${stage}\n`),
    anim: !args['no-anim'],
    dense: Boolean(args.dense),
    rootMotion: Boolean(args['root-motion']),
  };
  if (args.voxel) options.voxel = Number(args.voxel);
  if (args.smoothing) options.smoothing = Number(args.smoothing);
  if (args.clips) options.clips = String(args.clips).split(',');
  if (args.lods) options.triangles = String(args.lods).split(',').map(Number);
  if (args.texture) options.texture = Number(args.texture);

  const result = await buildAsset(recipe, options);
  const base = args.name || (recipe.name || 'creature').toLowerCase().replace(/[^a-z0-9]+/g, '_');
  await mkdir(args.out, { recursive: true });
  const glbPath = path.join(args.out, `${base}.glb`);
  await writeFile(glbPath, result.glb);
  await writeFile(path.join(args.out, `${base}.asset.json`), `${JSON.stringify(result.sidecar, null, 2)}\n`);
  await writeFile(path.join(args.out, `${base}.report.json`), `${JSON.stringify({ ...result.report, glb: path.basename(glbPath) }, null, 2)}\n`);
  if (args.textures) for (const [name, png] of Object.entries(result.textures)) await writeFile(path.join(args.out, name), png);

  const { validation } = result.report;
  console.log(JSON.stringify({
    glb: glbPath,
    lods: result.sidecar.lods.map((l) => l.triangles),
    bones: result.sidecar.skeleton.bones,
    clips: Object.fromEntries(Object.entries(result.sidecar.clips).map(([k, v]) => [k, v.speed])),
    metersPerUnit: result.sidecar.metersPerUnit,
    validation: { errors: validation.errors, warnings: validation.warnings },
    missingClips: result.report.exportChecks.missingClips,
  }));
  if (validation.errors) {
    console.error(validation.messages.join('\n'));
    return 1;
  }
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  build(process.argv.slice(2)).then((code) => process.exit(code), (error) => {
    console.error(error.stack || error.message);
    process.exit(1);
  });
}
