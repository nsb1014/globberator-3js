// Game export: LODs, baked maps, metres, sockets, collision, events, validation.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { NodeIO } from '@gltf-transform/core';
import { buildAsset } from '../src/pipeline.js';
import { measure, withRootMotion } from '../src/game/metadata.js';
import { gaitEvents, PAWED_QUADRUPED_CLIPS } from '../src/anim/quadruped.js';

const recipe = JSON.parse(readFileSync(new URL('../examples/beagle/recipe.json', import.meta.url), 'utf8'));
const BUDGET = [20000, 8000, 3000];
const built = buildAsset(recipe, { texture: 512, triangles: BUDGET });

test('game GLB passes the Khronos validator with no errors or warnings', async () => {
  const { report } = await built;
  assert.equal(report.validation.errors, 0, report.validation.messages.join('\n'));
  assert.equal(report.validation.warnings, 0, report.validation.messages.join('\n'));
});

test('LODs share one skeleton and one textured material within budget', async () => {
  const { glb } = await built;
  const doc = await new NodeIO().readBinary(glb);
  const root = doc.getRoot();
  const meshes = root.listMeshes();
  assert.deepEqual(meshes.map((m) => m.getName()), ['Beagle_LOD0', 'Beagle_LOD1', 'Beagle_LOD2']);
  const tris = meshes.map((m) => m.listPrimitives()[0].getIndices().getCount() / 3);
  tris.forEach((t, i) => assert.ok(t <= BUDGET[i] && t > BUDGET[i] * 0.9, `LOD${i} has ${t} triangles`));
  const skins = root.listSkins();
  const joints = skins.map((s) => s.listJoints().map((j) => j.getName()).join());
  assert.ok(joints.every((j) => j === joints[0]), 'every LOD skin uses the same joints');
  for (const m of meshes) {
    const prim = m.listPrimitives()[0];
    for (const a of ['POSITION', 'NORMAL', 'TANGENT', 'TEXCOORD_0', 'JOINTS_0', 'WEIGHTS_0']) assert.ok(prim.getAttribute(a), `${m.getName()} has ${a}`);
    assert.equal(prim.getAttribute('COLOR_0'), null, 'colour lives in the texture, not vertices');
  }
  const mat = root.listMaterials()[0];
  assert.ok(mat.getBaseColorTexture() && mat.getNormalTexture() && mat.getOcclusionTexture() && mat.getMetallicRoughnessTexture());
  assert.equal(root.listExtensionsUsed().length, 0, 'no compression or other extensions');
});

test('baked normal map rebuilds the dense clay normal at LOD0 vertices', async () => {
  // Every LOD0 vertex is a dense-clay vertex. Decoding the normal map with
  // the exported tangent frame (glTF: B = cross(N, T) * w) must give back
  // the dense normal there; a flipped bitangent or swizzle fails this.
  const { asset, glb } = await built;
  const doc = await new NodeIO().readBinary(glb);
  const prim = doc.getRoot().listMeshes()[0].listPrimitives()[0];
  const tex = doc.getRoot().listMaterials()[0].getNormalTexture();
  const { PNG } = await import('pngjs');
  const png = PNG.sync.read(Buffer.from(tex.getImage()));
  const pos = prim.getAttribute('POSITION').getArray();
  const nrm = prim.getAttribute('NORMAL').getArray();
  const tan = prim.getAttribute('TANGENT').getArray();
  const uv = prim.getAttribute('TEXCOORD_0').getArray();
  const dense = asset.mesh.geometry;
  const dpos = dense.attributes.position.array;
  const dnrm = dense.attributes.normal.array;
  // Map dense positions → normals (LOD0 positions are exact copies).
  const key = (a, i) => `${a[3 * i].toFixed(6)},${a[3 * i + 1].toFixed(6)},${a[3 * i + 2].toFixed(6)}`;
  const byPos = new Map();
  for (let i = 0; i < dpos.length / 3; i++) byPos.set(key(dpos, i), i);
  const angles = [];
  const N = new THREE.Vector3(); const T = new THREE.Vector3(); const B = new THREE.Vector3(); const W = new THREE.Vector3(); const D = new THREE.Vector3();
  for (let v = 0; v < pos.length / 3; v += 7) {
    const d = byPos.get(key(pos, v));
    if (d === undefined) continue;
    const x = Math.min(png.width - 1, Math.floor(uv[2 * v] * png.width));
    const y = Math.min(png.height - 1, Math.floor(uv[2 * v + 1] * png.height));
    const o = 4 * (y * png.width + x);
    const n = [0, 1, 2].map((k) => png.data[o + k] / 255 * 2 - 1);
    N.fromArray(nrm, 3 * v).normalize();
    T.fromArray(tan, 4 * v); T.addScaledVector(N, -T.dot(N)).normalize();
    B.crossVectors(N, T).multiplyScalar(tan[4 * v + 3]);
    W.set(0, 0, 0).addScaledVector(T, n[0]).addScaledVector(B, n[1]).addScaledVector(N, n[2]).normalize();
    D.fromArray(dnrm, 3 * d).normalize();
    angles.push(Math.acos(Math.min(1, W.dot(D))) / THREE.MathUtils.DEG2RAD);
  }
  angles.sort((a, b) => a - b);
  const median = angles[angles.length >> 1];
  assert.ok(angles.length > 500, `sampled ${angles.length}`);
  assert.ok(median < 6, `median normal error ${median.toFixed(2)}°`);
});

test('asset is in metres with the beagle 0.37 m at the withers', async () => {
  const { asset, sidecar } = await built;
  assert.equal(sidecar.units, 'meters');
  const withers = measure(asset, 'withers', recipe);
  assert.ok(Math.abs(withers - 0.37) < 1e-3, `withers ${withers}`);
  const height = asset.mesh.geometry.boundingBox.max.y;
  assert.ok(height > 0.45 && height < 0.75, `overall height ${height} m`);
});

test('sockets are zero-weight joints at their landmarks', async () => {
  const { asset, sidecar } = await built;
  const names = asset.skeleton.bones.map((b) => b.name);
  for (const s of ['socket_head', 'socket_mouth', 'socket_fore_L', 'socket_fore_R', 'socket_hind_L', 'socket_hind_R', 'socket_tail_tip']) {
    assert.ok(names.includes(s), `${s} present`);
  }
  const first = names.indexOf('socket_head');
  const si = asset.mesh.geometry.attributes.skinIndex.array;
  const sw = asset.mesh.geometry.attributes.skinWeight.array;
  for (let i = 0; i < si.length; i++) if (sw[i] > 0) assert.ok(si[i] < first, 'no vertex weighted to a socket');
  for (const k of ['socket_fore_L', 'socket_hind_R']) {
    assert.equal(sidecar.sockets.find((s) => s.name === k).position[1], 0, 'paw sockets sit on the sole');
  }
});

test('collision capsules enclose the trunk and fit the bounds', async () => {
  const { sidecar } = await built;
  const { body, controller, bounds } = sidecar.collision;
  assert.equal(body.axis, 'z');
  assert.ok(body.radius > 0.05 && body.radius < 0.25, `body radius ${body.radius}`);
  assert.ok(body.center[1] - body.radius > 0.05, 'body capsule clears the ground (legs below it)');
  assert.ok(controller.height >= 2 * controller.radius);
  assert.ok(Math.abs(controller.height - bounds.max[1]) < 1e-3);
});

test('bone names follow the naming rule', async () => {
  const { report } = await built;
  assert.deepEqual(report.namingIssues, []);
});

test('gait clips carry footfall events and share a phase reference', async () => {
  const { glb, sidecar } = await built;
  const doc = await new NodeIO().readBinary(glb);
  for (const anim of doc.getRoot().listAnimations()) {
    const extra = anim.getExtras().globberator;
    assert.ok(extra, `${anim.getName()} has extras`);
    assert.equal(extra.speed, sidecar.clips[anim.getName()].speed);
  }
  for (const name of ['walk', 'trot', 'run']) {
    const clip = sidecar.clips[name];
    assert.ok(clip.speed > 0);
    const downs = clip.events.filter((e) => e.type === 'footdown');
    assert.deepEqual(downs.map((e) => e.foot).sort(), ['fore_L', 'fore_R', 'hind_L', 'hind_R']);
    assert.equal(downs.find((e) => e.foot === 'hind_L').time, 0, `${name} starts at left hind touchdown`);
    assert.ok(clip.events.every((e) => e.time >= 0 && e.time < clip.duration));
  }
  const speeds = ['walk', 'trot', 'run'].map((n) => sidecar.clips[n].speed);
  assert.ok(speeds[0] > 0.4 && speeds[1] > 1 && speeds[2] > 2, `speeds m/s ${speeds}`);
});

test('footfall events match the stance windows', () => {
  const spec = PAWED_QUADRUPED_CLIPS.trot;
  const ev = gaitEvents(spec, 1);
  const hindR = ev.filter((e) => e.foot === 'hind_R');
  assert.equal(hindR.find((e) => e.type === 'footdown').phase, 0.5);
  assert.ok(Math.abs(hindR.find((e) => e.type === 'footup').phase - (spec.duty + 0.5) % 1) < 1e-6);
});

test('root motion moves the root at the clip speed', () => {
  const clip = new THREE.AnimationClip('walk', 0.6, [new THREE.VectorKeyframeTrack('pelvis.position', [0, 0.6], [0, 1, 0, 0, 1, 0])]);
  const out = withRootMotion(clip, 0.5);
  const track = out.tracks.find((t) => t.name === 'root.position');
  assert.deepEqual(Array.from(track.values), [0, 0, 0, 0, 0, 0.3].map((v) => Math.fround(v)));
  assert.equal(clip.tracks.length, 1, 'source clip untouched');
});
