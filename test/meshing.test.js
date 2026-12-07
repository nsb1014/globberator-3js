import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ellipsoid, roundCone, loft } from '../src/sdf/primitives.js';
import { createGrid, sampleField, primitiveBounds } from '../src/sdf/field.js';
import { meshField, signedVolume } from '../src/sdf/meshing.js';
import { pchip } from '../src/util/pchip.js';

const AXES = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

function build(prims, voxel = 0.02, smoothing = 0) {
  const grid = createGrid(primitiveBounds(prims, voxel), voxel);
  sampleField(grid, prims);
  return meshField(grid, { smoothing });
}

function openEdges(indices) {
  const edges = new Map();
  for (let i = 0; i < indices.length; i += 3) {
    for (let e = 0; e < 3; e++) {
      const a = indices[i + e];
      const b = indices[i + ((e + 1) % 3)];
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      edges.set(key, (edges.get(key) || 0) + 1);
    }
  }
  return [...edges.values()].filter((c) => c !== 2).length;
}

test('sphere meshes closed, outward-wound, with the right volume', () => {
  const m = build([ellipsoid([0, 0, 0], AXES, [0.5, 0.5, 0.5])]);
  assert.equal(openEdges(m.indices), 0);
  const v = signedVolume(m.positions, m.indices);
  const exact = (4 / 3) * Math.PI * 0.125;
  assert.ok(Math.abs(v - exact) / exact < 0.02, `volume ${v} vs ${exact}`);
});

test('round cone distance is exact on its axis and surface', () => {
  const c = roundCone([0, 0, 0], [1, 0, 0], 0.3, 0.1);
  assert.ok(Math.abs(c.sdf(-0.3, 0, 0)) < 1e-9);
  assert.ok(Math.abs(c.sdf(1.1, 0, 0)) < 1e-9);
  assert.ok(c.sdf(0.5, 0, 0) < 0);
  assert.ok(c.sdf(0.5, 1, 0) > 0);
});

test('loft follows its rings and caps its ends', () => {
  const rings = [0, 0.5, 1].map((z) => ({ c: [0, 0, z], n: [0, 0, 1], a: [1, 0, 0], ra: 0.2, b: [0, 1, 0], rb: 0.1 }));
  const l = loft(rings);
  assert.ok(Math.abs(l.sdf(0.2, 0, 0.5)) < 1e-6);
  assert.ok(Math.abs(l.sdf(0, 0.1, 0.25)) < 1e-6);
  assert.ok(l.sdf(0, 0, 1.05) > 0.04);
  const m = build([l], 0.02);
  assert.equal(openEdges(m.indices), 0);
  assert.ok(signedVolume(m.positions, m.indices) > 0);
});

test('smooth union stays a single closed surface', () => {
  const m = build([
    ellipsoid([0, 0, 0], AXES, [0.4, 0.4, 0.4]),
    roundCone([0.3, 0, 0], [0.9, 0.2, 0], 0.15, 0.08, { blend: 0.1 }),
  ], 0.02, 3);
  assert.equal(openEdges(m.indices), 0);
});

test('pchip interpolates knots and stays monotone', () => {
  const f = pchip([0, 1, 2, 3], [0, 1, 1, 2]);
  assert.equal(f(1), 1);
  for (let t = 1; t <= 2; t += 0.1) assert.ok(Math.abs(f(t) - 1) < 1e-12);
  let prev = -1;
  for (let t = 0; t <= 3; t += 0.05) { assert.ok(f(t) >= prev - 1e-12); prev = f(t); }
});
