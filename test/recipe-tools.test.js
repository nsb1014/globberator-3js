// Recipe commands for the agent loop.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import {
  searchParts, describePart, describeRecipe, newRecipe, applyOps, attachItem, surfacePoint, bindForU,
} from '../src/tools/recipeOps.js';
import { Spine } from '../src/recipe.js';
import { assemble } from '../src/assemble.js';
import { buildClips } from '../src/anim/index.js';

const beagle = JSON.parse(readFileSync(new URL('../examples/beagle/recipe.json', import.meta.url), 'utf8'));
const cli = (...args) => JSON.parse(execFileSync(process.execPath, [new URL('../cli/globberator.js', import.meta.url).pathname, ...args], { encoding: 'utf8' }));

test('search ranks the matching part first and reports generator status', () => {
  const { results } = searchParts('digitigrade paw');
  assert.equal(results[0].id, 'paw_digitigrade');
  assert.equal(results[0].generator, 'implemented');
  assert.deepEqual(searchParts('digitigrade paw'), searchParts('digitigrade paw'), 'deterministic');
});

test('describe gives controls and attach data, and suggests ids on a typo', () => {
  const d = describePart('paw_digitigrade');
  assert.equal(d.attach.kind, 'tip');
  assert.ok(d.controls.size.min < d.controls.size.default);
  assert.throws(() => describePart('paw_digitgrade'), /Closest ids: .*paw_digitigrade/);
});

test('describe recipe lists every uid with its mount and bones', () => {
  const d = describeRecipe(beagle);
  assert.deepEqual(d.items.map((i) => i.uid), ['fore', 'hind', 'tail', 'head', 'ear']);
  assert.ok(d.items.find((i) => i.uid === 'fore').bones.includes('fore_paw_L'));
  assert.equal(d.items.find((i) => i.uid === 'ear').on, 'head');
});

test('the quadruped template assembles, stands and animates', () => {
  const recipe = newRecipe({ name: 'Template' });
  const asset = assemble(recipe, { voxel: 0.016 });
  for (const [k, p] of Object.entries(asset.contacts)) assert.ok(p[1] < 0.01, `${k} on the ground (${p[1]})`);
  const motion = buildClips(asset, recipe, { only: ['walk', 'idle'] });
  const walk = motion.report.find((r) => r.name === 'walk');
  assert.equal(walk.clamped, 0);
  for (const c of Object.values(walk.legs)) assert.ok(c.stanceError < 1e-3);
});

test('apply edits by uid and rejects a failing batch as a whole', () => {
  const ops = [
    { op: 'set', uid: 'fore', path: 'mount.theta', value: -30 },
    { op: 'scale', uid: 'hind', path: 'radii', factor: 2 },
    { op: 'add', to: 'parts', item: { uid: 'bump', part: 'blob', on: 'head', mirror: false, params: { radii: [0.02, 0.02, 0.02] } } },
    { op: 'rename', uid: 'bump', to: 'crest' },
    { op: 'set', path: 'scale.meters', value: 0.4 },
  ];
  const { recipe, changes } = applyOps(beagle, ops);
  assert.equal(recipe.limbs[0].mount.theta, -30);
  assert.equal(recipe.limbs[1].radii[0], beagle.limbs[1].radii[0] * 2);
  assert.ok(recipe.parts.some((p) => p.uid === 'crest'));
  assert.equal(recipe.scale.meters, 0.4);
  assert.equal(changes.length, 5);
  assert.equal(beagle.limbs[0].mount.theta, -42, 'input untouched');
  assert.throws(() => applyOps(beagle, [{ op: 'set', uid: 'fore', path: 'mount.theta', value: 0 }, { op: 'remove', uid: 'head' }]), /mounted on head/);
  assert.throws(() => applyOps(beagle, [{ op: 'add', to: 'parts', item: { uid: 'x', part: 'no_such_part', mount: beagle.limbs[0].mount } }]), /no part generator/);
});

test('attach mounts by arc fraction, replaces in place and fits limb tips', () => {
  const shape = { uid: 'hump', part: 'blob', params: { radii: [0.05, 0.05, 0.05] } };
  const { recipe } = attachItem(beagle, shape, { u: 0.5, theta: 90, depth: 1 });
  const hump = recipe.parts.find((p) => p.uid === 'hump');
  assert.deepEqual(hump.mount.bind, bindForU(beagle, 0.5));
  // Replacing the head keeps its uid, so the ears stay mounted on it.
  const head = beagle.parts.find((p) => p.uid === 'head');
  const moved = attachItem(beagle, { ...head, offset: [0, 0.08, 0.03] }, {}).recipe;
  assert.equal(moved.parts.findIndex((p) => p.uid === 'head'), 0);
  assert.equal(moved.parts.find((p) => p.uid === 'ear').on, 'head');
  const tipped = attachItem(beagle, { part: 'paw_digitigrade', params: { size: 0.9 } }, { onLimb: 'fore' }).recipe;
  assert.equal(tipped.limbs[0].tip.params.size, 0.9);
});

test('surface inverts every mount exactly', () => {
  const spine = new Spine(beagle.spine);
  for (const limb of beagle.limbs) {
    const p = spine.mountPoint(limb.mount, 1).point;
    const s = surfacePoint(beagle, p);
    const q = spine.mountPoint(s.mount, 1).point;
    assert.ok(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-5, `${limb.uid} round trip`);
    assert.ok(Math.abs(s.mount.theta - limb.mount.theta) < 1e-3 || limb.uid === 'tail', `${limb.uid} theta`);
  }
  const inside = surfacePoint(beagle, [0, 0.74, -0.3]);
  assert.equal(inside.clay.inside, true);
  assert.equal(inside.clay.nearest, 'body');
});

test('CLI prints the same JSON as the library', () => {
  assert.deepEqual(cli('search', 'digitigrade', 'paw'), searchParts('digitigrade paw'));
  assert.deepEqual(cli('describe', '--generators').part.includes('blob'), true);
});
