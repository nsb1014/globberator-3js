// Game-ready geometry from the dense clay mesh: simplified LODs that share
// one UV atlas.
//
//   dense clay ──simplify──▶ LOD0 ──xatlas──▶ LOD0 (UV) ──simplify──▶ LOD1, LOD2
//
// LOD0 is simplified straight from the clay, so every LOD0 vertex is an
// original clay vertex and keeps its skin weights exactly. LOD1/LOD2 are
// simplified from the unwrapped LOD0; meshoptimizer treats vertices that
// share a position as an attribute seam and keeps seams intact, so the
// smaller LODs sample the same textures without any re-unwrap.

import { MeshoptSimplifier } from 'meshoptimizer';
import createXAtlas from 'xatlas-wasm';

let xatlasModule = null;

async function ready() {
  await MeshoptSimplifier.ready;
  if (!xatlasModule) xatlasModule = await createXAtlas();
  return xatlasModule;
}

/** Simplify to at most `targetTris` triangles; returns new indices into the same vertices. */
function simplify(indices, positions, normals, targetTris, lock) {
  if (indices.length / 3 <= targetTris) return indices;
  const [out] = normals
    ? MeshoptSimplifier.simplifyWithAttributes(indices, positions, 3, normals, 3, [0.25, 0.25, 0.25], lock || null, targetTris * 3, 1, [])
    : MeshoptSimplifier.simplify(indices, positions, 3, targetTris * 3, 1, []);
  return out;
}

/** Keep only referenced vertices. Returns {indices, remap} with remap[new] = old. */
function compact(indices) {
  const map = new Int32Array(indices.reduce((m, i) => Math.max(m, i), 0) + 1).fill(-1);
  const remap = [];
  const out = new Uint32Array(indices.length);
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i];
    if (map[v] < 0) { map[v] = remap.length; remap.push(v); }
    out[i] = map[v];
  }
  return { indices: out, remap: Uint32Array.from(remap) };
}

function gather(src, remap, size) {
  const out = new src.constructor(remap.length * size);
  for (let i = 0; i < remap.length; i++) {
    for (let k = 0; k < size; k++) out[i * size + k] = src[remap[i] * size + k];
  }
  return out;
}

/**
 * Smooth normals that ignore UV seams: faces accumulate onto a weld group
 * (vertices that were one vertex before unwrapping) so both sides of a
 * seam get the identical normal and no shading line appears.
 */
export function weldedNormals(positions, indices, group) {
  const groups = group.reduce((m, g) => Math.max(m, g), 0) + 1;
  const acc = new Float64Array(groups * 3);
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t]; const b = indices[t + 1]; const c = indices[t + 2];
    const ux = positions[3 * b] - positions[3 * a]; const uy = positions[3 * b + 1] - positions[3 * a + 1]; const uz = positions[3 * b + 2] - positions[3 * a + 2];
    const vx = positions[3 * c] - positions[3 * a]; const vy = positions[3 * c + 1] - positions[3 * a + 1]; const vz = positions[3 * c + 2] - positions[3 * a + 2];
    const nx = uy * vz - uz * vy; const ny = uz * vx - ux * vz; const nz = ux * vy - uy * vx;
    for (const v of [a, b, c]) {
      const g = group[v];
      acc[3 * g] += nx; acc[3 * g + 1] += ny; acc[3 * g + 2] += nz;
    }
  }
  const out = new Float32Array(group.length * 3);
  for (let v = 0; v < group.length; v++) {
    const g = group[v];
    const l = Math.hypot(acc[3 * g], acc[3 * g + 1], acc[3 * g + 2]) || 1;
    out[3 * v] = acc[3 * g] / l; out[3 * v + 1] = acc[3 * g + 1] / l; out[3 * v + 2] = acc[3 * g + 2] / l;
  }
  return out;
}

/**
 * Build LODs from dense clay arrays.
 * @param dense {positions, normals, indices, skinIndex, skinWeight}
 * @param options {triangles: [20000, 8000, 3000], resolution: 1024, padding}
 * @returns {lods: [{positions, normals, uvs, indices, skinIndex, skinWeight, source, group}], atlas}
 *   `source[v]` is the dense vertex each LOD vertex came from.
 */
export async function buildLODs(dense, options = {}) {
  const xatlas = await ready();
  const targets = options.triangles || [20000, 8000, 3000];
  const resolution = options.resolution || 1024;
  const padding = options.padding ?? Math.max(2, Math.round(resolution / 256));

  // LOD0 straight from the dense clay.
  const lod0Idx = simplify(dense.indices, dense.positions, dense.normals, targets[0]);
  const base = compact(lod0Idx);
  const basePos = gather(dense.positions, base.remap, 3);
  const baseNrm = gather(dense.normals, base.remap, 3);

  // Unwrap LOD0.
  const atlas = xatlas.createAtlas();
  const err = atlas.addMesh({ positions: basePos, normals: baseNrm, indices: base.indices });
  if (err) { atlas.destroy(); throw new Error(`xatlas addMesh failed (${err})`); }
  atlas.generate({}, { resolution, padding, bilinear: true, blockAlign: false, bruteForce: false });
  const out = atlas.getMesh(0);
  const size = Math.max(atlas.width, atlas.height, 1);
  const atlasInfo = { width: atlas.width, height: atlas.height, charts: out.chartCount, atlases: atlas.atlasCount, resolution, padding };
  const n = out.vertexCount;
  const xref = new Uint32Array(n);
  const uvs = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const v = out.vertices[i];
    xref[i] = v.xref;
    uvs[2 * i] = v.uv[0] / size;
    uvs[2 * i + 1] = v.uv[1] / size;
  }
  const uvIndices = Uint32Array.from(out.indices);
  atlas.destroy();
  if (atlasInfo.atlases > 1) throw new Error(`UV atlas overflowed into ${atlasInfo.atlases} pages; raise the texture resolution`);

  const source = Uint32Array.from(xref, (b) => base.remap[b]);
  const positions = gather(dense.positions, source, 3);
  const group = xref; // weld group = pre-unwrap LOD0 vertex
  const full = {
    positions,
    uvs,
    indices: uvIndices,
    skinIndex: gather(dense.skinIndex, source, 4),
    skinWeight: gather(dense.skinWeight, source, 4),
    source,
    group,
  };
  full.normals = weldedNormals(full.positions, full.indices, group);

  const lods = [full];
  for (const target of targets.slice(1)) {
    const idx = simplify(full.indices, full.positions, full.normals, target);
    const c = compact(idx);
    const lod = {
      positions: gather(full.positions, c.remap, 3),
      uvs: gather(full.uvs, c.remap, 2),
      indices: c.indices,
      skinIndex: gather(full.skinIndex, c.remap, 4),
      skinWeight: gather(full.skinWeight, c.remap, 4),
      source: gather(full.source, c.remap, 1),
      group: gather(full.group, c.remap, 1),
    };
    lod.normals = weldedNormals(lod.positions, lod.indices, lod.group);
    lods.push(lod);
  }
  return { lods, atlas: atlasInfo };
}
