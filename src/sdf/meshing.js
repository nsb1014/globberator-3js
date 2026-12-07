// Turn a sampled field into a clean triangle mesh: surface nets, Taubin
// smoothing (shrink-free Laplacian), and quad triangulation along the shorter
// diagonal.

import { surfaceNets } from './surfaceNets.js';

/** Vertex adjacency in CSR form from a quad list. */
export function quadAdjacency(vertexCount, quads) {
  const pairs = [];
  for (let q = 0; q < quads.length; q += 4) {
    for (let e = 0; e < 4; e++) {
      const a = quads[q + e];
      const b = quads[q + ((e + 1) & 3)];
      pairs.push(a, b, b, a);
    }
  }
  const degree = new Uint32Array(vertexCount + 1);
  for (let i = 0; i < pairs.length; i += 2) degree[pairs[i] + 1]++;
  for (let i = 0; i < vertexCount; i++) degree[i + 1] += degree[i];
  const start = degree.slice();
  const fill = degree.slice(0, vertexCount);
  const neighbours = new Uint32Array(pairs.length / 2);
  for (let i = 0; i < pairs.length; i += 2) neighbours[fill[pairs[i]]++] = pairs[i + 1];
  // Each undirected edge appears twice (once per adjacent quad); dedupe per vertex.
  const offsets = new Uint32Array(vertexCount + 1);
  const unique = [];
  for (let v = 0; v < vertexCount; v++) {
    offsets[v] = unique.length;
    const seen = new Set();
    for (let k = start[v]; k < start[v + 1]; k++) {
      const n = neighbours[k];
      if (!seen.has(n)) { seen.add(n); unique.push(n); }
    }
  }
  offsets[vertexCount] = unique.length;
  return { offsets, neighbours: Uint32Array.from(unique) };
}

/** Taubin λ|μ smoothing in place. */
export function taubin(positions, adjacency, iterations = 3, lambda = 0.5, mu = -0.53) {
  const { offsets, neighbours } = adjacency;
  const n = positions.length / 3;
  const tmp = new Float32Array(positions.length);
  const step = (factor) => {
    for (let v = 0; v < n; v++) {
      const s = offsets[v];
      const e = offsets[v + 1];
      if (e === s) {
        tmp[3 * v] = positions[3 * v]; tmp[3 * v + 1] = positions[3 * v + 1]; tmp[3 * v + 2] = positions[3 * v + 2];
        continue;
      }
      let x = 0; let y = 0; let z = 0;
      for (let k = s; k < e; k++) {
        const u = neighbours[k];
        x += positions[3 * u]; y += positions[3 * u + 1]; z += positions[3 * u + 2];
      }
      const inv = 1 / (e - s);
      for (let c = 0; c < 3; c++) {
        const p = positions[3 * v + c];
        tmp[3 * v + c] = p + factor * ([x, y, z][c] * inv - p);
      }
    }
    positions.set(tmp);
  };
  for (let i = 0; i < iterations; i++) {
    step(lambda);
    step(mu);
  }
  return positions;
}

/** Split each quad along its shorter diagonal. */
export function triangulate(positions, quads) {
  const out = new Uint32Array((quads.length / 4) * 6);
  const d2 = (a, b) => {
    const x = positions[3 * a] - positions[3 * b];
    const y = positions[3 * a + 1] - positions[3 * b + 1];
    const z = positions[3 * a + 2] - positions[3 * b + 2];
    return x * x + y * y + z * z;
  };
  for (let q = 0, t = 0; q < quads.length; q += 4, t += 6) {
    const [a, b, c, d] = [quads[q], quads[q + 1], quads[q + 2], quads[q + 3]];
    if (d2(a, c) <= d2(b, d)) out.set([a, b, c, a, c, d], t);
    else out.set([a, b, d, b, c, d], t);
  }
  return out;
}

export function signedVolume(positions, indices) {
  let v = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3 * indices[i]; const b = 3 * indices[i + 1]; const c = 3 * indices[i + 2];
    const [ax, ay, az] = [positions[a], positions[a + 1], positions[a + 2]];
    const [bx, by, bz] = [positions[b], positions[b + 1], positions[b + 2]];
    const [cx, cy, cz] = [positions[c], positions[c + 1], positions[c + 2]];
    v += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return v / 6;
}

/** Field → smoothed triangle mesh. */
export function meshField(grid, { smoothing = 3 } = {}) {
  const { positions, quads } = surfaceNets(grid);
  if (smoothing > 0) taubin(positions, quadAdjacency(positions.length / 3, quads), smoothing);
  const indices = triangulate(positions, quads);
  return { positions, indices, quadCount: quads.length / 4 };
}
