// MikkTSpace tangents for an indexed mesh, in the glTF convention.
//
// MikkTSpace works on unindexed corners. Corners of one welded vertex come
// back with the same tangent, so the first corner seen is stored per vertex.
// The sign is flipped as three.js does for glTF, whose UV origin is the top
// left of the image. The normal-map bake reads these exact tangents, so a
// baked map and the exported TANGENT attribute always agree.

import * as mikk from 'mikktspace';

export function mikkTangents(positions, normals, uvs, indices) {
  const corners = indices.length;
  const p = new Float32Array(corners * 3);
  const n = new Float32Array(corners * 3);
  const t = new Float32Array(corners * 2);
  for (let i = 0; i < corners; i++) {
    const v = indices[i];
    p[3 * i] = positions[3 * v]; p[3 * i + 1] = positions[3 * v + 1]; p[3 * i + 2] = positions[3 * v + 2];
    n[3 * i] = normals[3 * v]; n[3 * i + 1] = normals[3 * v + 1]; n[3 * i + 2] = normals[3 * v + 2];
    t[2 * i] = uvs[2 * v]; t[2 * i + 1] = uvs[2 * v + 1];
  }
  const corner = mikk.generateTangents(p, n, t);
  const count = positions.length / 3;
  const out = new Float32Array(count * 4);
  const seen = new Uint8Array(count);
  let split = 0;
  for (let i = 0; i < corners; i++) {
    const v = indices[i];
    const x = corner[4 * i]; const y = corner[4 * i + 1]; const z = corner[4 * i + 2]; const w = -corner[4 * i + 3];
    if (!seen[v]) {
      seen[v] = 1;
      out[4 * v] = x; out[4 * v + 1] = y; out[4 * v + 2] = z; out[4 * v + 3] = w < 0 ? -1 : 1;
    } else if (Math.abs(out[4 * v] - x) + Math.abs(out[4 * v + 1] - y) + Math.abs(out[4 * v + 2] - z) > 1e-3) split++;
  }
  for (let v = 0; v < count; v++) {
    if (seen[v]) continue;
    out[4 * v] = 1; out[4 * v + 3] = 1; // unreferenced vertex: any unit tangent
  }
  return { tangents: out, splitCorners: split };
}
