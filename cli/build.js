#!/usr/bin/env node
// Build a creature recipe into a rigged clay GLB.
//   node cli/build.js RECIPE.json --out DIR [--voxel 0.006] [--smoothing 3]

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { assemble } from '../src/assemble.js';
import { exportGLB } from '../src/export/glb.js';

function parseArgs(argv) {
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

const USAGE = 'usage: globberator RECIPE.json --out DIR [--voxel V] [--smoothing N] [--name FILE]';

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args._.length !== 1 || !args.out) {
    console.error(USAGE);
    process.exit(args.help ? 0 : 2);
  }
  const recipe = JSON.parse(await readFile(args._[0], 'utf8'));
  const options = {
    onProgress: (stage) => process.stderr.write(`  ${stage}\n`),
  };
  if (args.voxel) options.voxel = Number(args.voxel);
  if (args.smoothing) options.smoothing = Number(args.smoothing);
  const asset = assemble(recipe, options);
  const base = args.name || (recipe.name || 'creature').toLowerCase().replace(/[^a-z0-9]+/g, '_');
  await mkdir(args.out, { recursive: true });
  const glb = await exportGLB(asset.mesh, { animations: [] });
  const glbPath = path.join(args.out, `${base}.glb`);
  await writeFile(glbPath, glb);
  const report = { ...asset.report, contacts: asset.contacts, glb: path.basename(glbPath), bytes: glb.length };
  await writeFile(path.join(args.out, `${base}.report.json`), `${JSON.stringify(report, null, 2)}\n`);
  console.log(JSON.stringify({ glb: glbPath, vertices: report.vertices, triangles: report.triangles, bones: report.bones, ms: report.timings.total }));
}

main().catch((error) => {
  console.error(error.stack || error.message);
  process.exit(1);
});
