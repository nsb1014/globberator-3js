import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { assemble, layout, CLAY_TONE } from '../src/assemble.js';
import { exportGLB } from '../src/export/glb.js';

const recipe = JSON.parse(readFileSync(new URL('../examples/beagle/recipe.json', import.meta.url), 'utf8'));
const asset = assemble(recipe, { voxel: 0.012 });
const geo = asset.mesh.geometry;

test('beagle assembles into one skinned mesh with the expected rig', () => {
  assert.equal(asset.skeleton.bones.length, 34);
  for (const name of ['root', 'pelvis', 'chest', 'head', 'fore_upper_L', 'fore_paw_R', 'hind_lower_L', 'tail_0', 'tail_tip', 'ear_L', 'ear_tip_R']) {
    assert.ok(asset.bones.has(name), `missing bone ${name}`);
  }
  assert.ok(geo.getAttribute('position').count > 10000);
});

test('every vertex has normalised weights on at most four bones', () => {
  const w = geo.getAttribute('skinWeight').array;
  for (let v = 0; v < w.length; v += 4) {
    const s = w[v] + w[v + 1] + w[v + 2] + w[v + 3];
    assert.ok(Math.abs(s - 1) < 1e-4, `vertex ${v / 4} weights sum to ${s}`);
  }
});

test('all four paws rest on the ground', () => {
  for (const [name, p] of Object.entries(asset.contacts)) {
    assert.ok(Math.abs(p[1]) < 0.01, `${name} sole at ${p[1].toFixed(4)}`);
  }
  assert.ok(Math.abs(geo.boundingBox.min.y) < 1e-6);
});

test('trunk silhouette matches the traced side profile', () => {
  // Dorsal and ventral heights of the mesh near the midline, compared with the
  // traced profile rows they were built from (tolerance: two draft voxels).
  const pos = geo.getAttribute('position');
  const shift = asset.report.groundShift;
  const rows = recipe.body.params.profile;
  for (const row of [rows[3], rows[6], rows[7]]) {
    const [dy, dz, vy, vz] = row;
    let top = -Infinity; let bottom = Infinity;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i); const y = pos.getY(i); const z = pos.getZ(i);
      if (Math.abs(x) > 0.03) continue;
      if (Math.abs(z - dz) < 0.012 && y > top) top = y;
      if (Math.abs(z - vz) < 0.012 && y < bottom && y > 0.25) bottom = y;
    }
    assert.ok(Math.abs(top - (dy + shift)) < 0.024, `dorsal ${top.toFixed(3)} vs ${(dy + shift).toFixed(3)}`);
    assert.ok(Math.abs(bottom - (vy + shift)) < 0.024, `ventral ${bottom.toFixed(3)} vs ${(vy + shift).toFixed(3)}`);
  }
  const { min, max } = geo.boundingBox;
  assert.ok(Math.abs(max.x + min.x) < 1e-3, 'left/right symmetric');
});

test('posed bones deform their own region only', () => {
  const pos = geo.getAttribute('position');
  const v = new THREE.Vector3();
  const before = [];
  for (let i = 0; i < pos.count; i++) before.push(asset.mesh.getVertexPosition(i, v).clone());
  asset.bones.get('fore_lower_L').rotation.x = -0.8;
  asset.mesh.updateMatrixWorld(true);
  let movedLeft = 0; let movedRight = 0;
  for (let i = 0; i < pos.count; i++) {
    const d = asset.mesh.getVertexPosition(i, v).distanceTo(before[i]);
    if (d > 1e-3) { if (before[i].x > 0.05) movedLeft++; else if (before[i].x < -0.05) movedRight++; }
  }
  asset.bones.get('fore_lower_L').rotation.x = 0;
  asset.mesh.updateMatrixWorld(true);
  assert.ok(movedLeft > 100, 'left foreleg moved');
  assert.equal(movedRight, 0, 'right side untouched');
});

test('GLB export reimports with skin, joints and clay material', async () => {
  const bytes = await exportGLB(asset.mesh);
  assert.ok(bytes.length > 100000);
  const gltf = await new GLTFLoader().parseAsync(bytes.buffer, '');
  let skinned = null;
  gltf.scene.traverse((o) => { if (o.isSkinnedMesh) skinned = o; });
  assert.ok(skinned, 'skinned mesh present');
  assert.equal(skinned.skeleton.bones.length, 34);
  assert.equal(skinned.geometry.getAttribute('position').count, geo.getAttribute('position').count);
  assert.ok(skinned.geometry.getAttribute('color'), 'vertex tone kept');
  assert.equal(skinned.material.name, 'Globberator Clay');
});

test('ear blades hang clear of the neck and chest at rest', () => {
  const lay = layout(recipe);
  const body = lay.primitives.filter((p) => p.bone !== 'head');
  for (const m of lay.meshes) {
    const n = m.positions.length / 3;
    for (let v = 0; v < n; v++) {
      if (m.weights[v][0][1] > 0.5) continue; // root, embedded in the head by design
      const [x, y, z] = [m.positions[3 * v], m.positions[3 * v + 1], m.positions[3 * v + 2]];
      for (const p of body) assert.ok(p.sdf(x, y, z) > 0, `ear vertex ${v} inside ${p.tag}`);
    }
  }
});

test('clay tone survives the GLB round trip in linear space', async () => {
  // Tones are authored as sRGB values; glTF COLOR_0 is linear, so the stored
  // value is the sRGB→linear conversion and renderers convert back on output.
  const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const gltf = await new GLTFLoader().parseAsync((await exportGLB(asset.mesh)).buffer, '');
  let skinned = null;
  gltf.scene.traverse((o) => { if (o.isSkinnedMesh) skinned = o; });
  const color = skinned.geometry.getAttribute('color');
  const values = new Set();
  for (let i = 0; i < color.count; i += 97) values.add(color.getX(i).toFixed(3));
  assert.ok(values.has(toLinear(CLAY_TONE).toFixed(3)), 'neutral clay present');
  let darkest = 1;
  for (let i = 0; i < color.count; i++) darkest = Math.min(darkest, color.getX(i));
  assert.ok(darkest < toLinear(0.12), 'dark nose and eye tones present');
  // three.js's own linear→sRGB conversion recovers the authored tone.
  const clay = [...values].map(Number).find((v) => Math.abs(v - toLinear(CLAY_TONE)) < 1e-3);
  const srgb = new THREE.Color(clay, clay, clay).convertLinearToSRGB().r;
  assert.ok(Math.abs(srgb - CLAY_TONE) < 2e-3, `clay reads back as sRGB ${srgb}`);
});
