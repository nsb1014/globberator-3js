#!/usr/bin/env node
// Export golden fixtures for the Rust port (globberator-rs). For each recipe:
//   rest.json   rest mesh stats, vertices/indices (dense clay), skin, colours, bones, contacts
//   clips.json  every clip's report and keyframe tracks (creature units, before scaling)
//   game.json   game export sidecar and LOD/bake report
//   recipe.json the recipe itself
//   node tools/export-fixtures.js OUT_DIR

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { assemble } from '../src/assemble.js';
import { buildClips } from '../src/anim/index.js';
import { buildAsset } from '../src/pipeline.js';
import { newRecipe } from '../src/tools/recipeOps.js';

const out = process.argv[2];
if (!out) { console.error('usage: export-fixtures.js OUT_DIR'); process.exit(2); }

const round = (v, d = 7) => Math.round(v * 10 ** d) / 10 ** d;
const arr = (a, d) => Array.from(a, (v) => round(v, d));

const recipes = {
  beagle: JSON.parse(await readFile(new URL('../examples/beagle/recipe.json', import.meta.url), 'utf8')),
  template: newRecipe({ name: 'Template' }),
};

for (const [name, recipe] of Object.entries(recipes)) {
  const dir = path.join(out, name);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'recipe.json'), `${JSON.stringify(recipe, null, 2)}\n`);

  const asset = assemble(recipe);
  const g = asset.mesh.geometry;
  const rest = {
    report: { ...asset.report, timings: undefined },
    bones: asset.layout.bones.map((b) => ({ name: b.name, parent: b.parent || null, position: arr(asset.restWorld.get(b.name)) })),
    contacts: Object.fromEntries(Object.entries(asset.contacts).map(([k, v]) => [k, arr(v)])),
    positions: arr(g.attributes.position.array, 6),
    indices: Array.from(g.index.array),
    colors: arr(g.attributes.color.array, 6),
    skinIndex: Array.from(g.attributes.skinIndex.array),
    skinWeight: arr(g.attributes.skinWeight.array, 6),
  };
  await writeFile(path.join(dir, 'rest.json'), JSON.stringify(rest));

  const motion = buildClips(asset, recipe);
  const clips = motion.clips.map((clip, i) => ({
    name: clip.name,
    duration: clip.duration,
    report: motion.report[i],
    tracks: clip.tracks.map((t) => ({ name: t.name, times: arr(t.times, 6), values: arr(t.values, 7) })),
  }));
  await writeFile(path.join(dir, 'clips.json'), JSON.stringify(clips));

  const built = await buildAsset(recipe, { texture: 512 });
  await writeFile(path.join(dir, 'game.json'), `${JSON.stringify({ sidecar: built.sidecar, game: built.report.game, validation: built.report.validation }, null, 2)}\n`);
  console.log(name, rest.positions.length / 3, 'verts', clips.length, 'clips');
}
