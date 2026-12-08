// Game-asset GLB: simplified LODs sharing one skeleton and one baked
// texture set (base colour, tangent-space normal, ORM), plus clips.
//
// No mesh compression is applied: Draco and meshopt need importer support
// that engines do not all ship. Textures are plain PNG.

import * as THREE from 'three';
import { NodeIO } from '@gltf-transform/core';
import { PNG } from 'pngjs';
import { buildLODs } from '../game/lod.js';
import { mikkTangents } from '../game/tangents.js';
import { bakeMaps } from '../game/bake.js';
import { exportGLB } from './glb.js';

export function encodePNG(size, rgba) {
  const png = new PNG({ width: size, height: size, colorType: 6 });
  png.data = Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength);
  return new Uint8Array(PNG.sync.write(png));
}

function denseArrays(mesh) {
  const g = mesh.geometry;
  if (!g.attributes.normal) g.computeVertexNormals();
  return {
    positions: g.attributes.position.array,
    normals: g.attributes.normal.array,
    colors: g.attributes.color.array,
    indices: g.index.array,
    skinIndex: g.attributes.skinIndex.array,
    skinWeight: g.attributes.skinWeight.array,
  };
}

function lodGeometry(lod) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(lod.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(lod.normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(lod.uvs, 2));
  geometry.setAttribute('tangent', new THREE.BufferAttribute(lod.tangents, 4));
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(lod.skinIndex, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(lod.skinWeight, 4));
  geometry.setIndex(new THREE.BufferAttribute(lod.indices, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/**
 * Bake LODs and textures for an assembled creature.
 * @param asset result of assemble() (optionally rescaled)
 * @param options {triangles, resolution, aoRays, onProgress}
 * @returns {meshes: SkinnedMesh[], maps, report}
 */
export async function buildGameMeshes(asset, options = {}) {
  const progress = options.onProgress || (() => {});
  const resolution = options.resolution || 1024;
  const dense = denseArrays(asset.mesh);
  const t0 = performance.now();
  progress('lod');
  const { lods, atlas } = await buildLODs(dense, { triangles: options.triangles, resolution });
  for (const lod of lods) {
    const { tangents, splitCorners } = mikkTangents(lod.positions, lod.normals, lod.uvs, lod.indices);
    lod.tangents = tangents;
    lod.splitCorners = splitCorners;
  }
  const t1 = performance.now();
  progress('bake');
  const maps = bakeMaps(dense, lods[0], { resolution, aoRays: options.aoRays, roughness: options.roughness });
  const t2 = performance.now();

  const base = asset.mesh.name || 'creature';
  const material = new THREE.MeshStandardMaterial({ name: `${base} Clay`, roughness: 1, metalness: 1 });
  const meshes = lods.map((lod, i) => {
    const m = new THREE.SkinnedMesh(lodGeometry(lod), material);
    m.name = `${base}_LOD${i}`;
    return m;
  });
  const report = {
    lods: lods.map((l, i) => ({ name: meshes[i].name, triangles: l.indices.length / 3, vertices: l.positions.length / 3 })),
    atlas,
    texture: { size: maps.size, ...maps.stats },
    timings: { lod: Math.round(t1 - t0), bake: Math.round(t2 - t1) },
  };
  return { meshes, maps, lods, report };
}

/**
 * Write the game GLB. The skeleton is moved from the dense mesh onto a
 * group holding every LOD, so all LODs drive from the same joints.
 */
export async function exportGameGLB(asset, game, { animations = [], extras } = {}) {
  const { meshes, maps } = game;
  // Skinned meshes sit at the scene root (their parent transform would be
  // ignored anyway), beside the skeleton's root joint.
  const group = new THREE.Scene();
  group.name = asset.mesh.name || 'creature';
  const { root, skeleton } = asset;
  const previousParent = root.parent;
  group.add(root);
  for (const m of meshes) group.add(m);
  group.updateMatrixWorld(true);
  for (const m of meshes) m.bind(skeleton, new THREE.Matrix4());
  if (extras) group.userData = extras;

  let bytes;
  try {
    bytes = await exportGLB(group, { animations });
  } finally {
    for (const m of meshes) group.remove(m);
    previousParent?.add(root);
  }

  // Attach baked textures with glTF-Transform (GLTFExporter needs a canvas for images).
  const io = new NodeIO();
  const doc = await io.readBinary(bytes);
  const gltf = doc.getRoot();
  const tex = (name, rgba) => doc.createTexture(name).setMimeType('image/png').setURI(`${name}.png`).setImage(encodePNG(maps.size, rgba));
  const baseColor = tex(`${group.name}_basecolor`, maps.color);
  const normal = tex(`${group.name}_normal`, maps.normal);
  const orm = tex(`${group.name}_orm`, maps.orm);
  for (const material of gltf.listMaterials()) {
    material
      .setBaseColorFactor([1, 1, 1, 1])
      .setBaseColorTexture(baseColor)
      .setNormalTexture(normal)
      .setOcclusionTexture(orm)
      .setMetallicRoughnessTexture(orm)
      .setRoughnessFactor(1)
      .setMetallicFactor(1);
    // Colour texture is sRGB; the others are linear data (glTF fixes this per slot).
  }
  return io.writeBinary(doc);
}
