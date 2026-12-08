// Bake the dense clay onto the low-poly UV atlas.
//
// For every texel covered by an LOD0 triangle, a ray along the LOD0 normal
// (outward and inward) finds the nearest dense-clay surface. At the hit the
// dense normal, colour and ambient occlusion are interpolated and written:
//
//   normal   tangent-space, glTF convention (B = cross(N, T.xyz) * T.w)
//   color    base colour, sRGB
//   ao       per dense vertex, cosine-weighted hemisphere rays against the
//            clay itself (no ground plane, so the asset works on any floor)
//
// Texels outside every chart are dilated from their neighbours so mip
// levels and bilinear sampling never bleed in background colour.

import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';

const ray = new THREE.Ray();

function denseBVH(dense) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(dense.positions, 3));
  geometry.setIndex(new THREE.BufferAttribute(dense.indices, 1));
  // MeshBVH reorders the index buffer; keep a private copy.
  geometry.index.array = Uint32Array.from(dense.indices);
  return { bvh: new MeshBVH(geometry), index: geometry.index.array };
}

function bounds(positions) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], positions[i + k]);
      max[k] = Math.max(max[k], positions[i + k]);
    }
  }
  return { min, max, diagonal: Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) };
}

/** Hemisphere AO per dense vertex, 1 = open, 0 = fully occluded. */
export function vertexAO(dense, { rays = 32, distance, bvh } = {}) {
  const { bvh: tree } = bvh || denseBVH(dense);
  const n = dense.positions.length / 3;
  const ao = new Float32Array(n);
  const dist = distance ?? bounds(dense.positions).diagonal * 0.08;
  const eps = dist * 1e-3;
  // Cosine-weighted directions about +Z (Fibonacci spiral), rotated per vertex.
  const dirs = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < rays; i++) {
    const r = Math.sqrt((i + 0.5) / rays);
    const phi = i * golden;
    dirs.push([r * Math.cos(phi), r * Math.sin(phi), Math.sqrt(1 - r * r)]);
  }
  const nrm = new THREE.Vector3();
  const t1 = new THREE.Vector3();
  const t2 = new THREE.Vector3();
  for (let v = 0; v < n; v++) {
    nrm.set(dense.normals[3 * v], dense.normals[3 * v + 1], dense.normals[3 * v + 2]).normalize();
    t1.set(Math.abs(nrm.x) < 0.9 ? 1 : 0, Math.abs(nrm.x) < 0.9 ? 0 : 1, 0).cross(nrm).normalize();
    t2.crossVectors(nrm, t1);
    // A per-vertex twist decorrelates the fixed pattern.
    const twist = (v * 2.399963) % (2 * Math.PI);
    const c = Math.cos(twist); const s = Math.sin(twist);
    let open = 0;
    for (const [dx0, dy0, dz] of dirs) {
      const dx = dx0 * c - dy0 * s; const dy = dx0 * s + dy0 * c;
      ray.origin.set(
        dense.positions[3 * v] + nrm.x * eps * 4,
        dense.positions[3 * v + 1] + nrm.y * eps * 4,
        dense.positions[3 * v + 2] + nrm.z * eps * 4,
      );
      ray.direction.set(
        t1.x * dx + t2.x * dy + nrm.x * dz,
        t1.y * dx + t2.y * dy + nrm.y * dz,
        t1.z * dx + t2.z * dy + nrm.z * dz,
      );
      const hit = tree.raycastFirst(ray, THREE.DoubleSide, eps, dist);
      open += hit ? hit.distance / dist : 1; // near occluders darken more
    }
    ao[v] = open / rays;
  }
  return ao;
}

function barycentric(px, py, ax, ay, bx, by, cx, cy) {
  const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
  if (Math.abs(d) < 1e-20) return null;
  const u = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / d;
  const v = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / d;
  return [u, v, 1 - u - v];
}

function bary3(p, positions, a, b, c) {
  // Barycentric coordinates of p (on the triangle plane) in triangle abc.
  const ax = positions[3 * a]; const ay = positions[3 * a + 1]; const az = positions[3 * a + 2];
  const v0 = [positions[3 * b] - ax, positions[3 * b + 1] - ay, positions[3 * b + 2] - az];
  const v1 = [positions[3 * c] - ax, positions[3 * c + 1] - ay, positions[3 * c + 2] - az];
  const v2 = [p.x - ax, p.y - ay, p.z - az];
  const d00 = v0[0] * v0[0] + v0[1] * v0[1] + v0[2] * v0[2];
  const d01 = v0[0] * v1[0] + v0[1] * v1[1] + v0[2] * v1[2];
  const d11 = v1[0] * v1[0] + v1[1] * v1[1] + v1[2] * v1[2];
  const d20 = v2[0] * v0[0] + v2[1] * v0[1] + v2[2] * v0[2];
  const d21 = v2[0] * v1[0] + v2[1] * v1[1] + v2[2] * v1[2];
  const den = d00 * d11 - d01 * d01 || 1e-30;
  const v = (d11 * d20 - d01 * d21) / den;
  const w = (d00 * d21 - d01 * d20) / den;
  return [1 - v - w, v, w];
}

const linearToSrgb = (c) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

/**
 * @param dense {positions, normals, colors (linear RGB), indices}
 * @param low LOD0 {positions, normals, uvs, indices, tangents, source}
 * @returns {size, normal, color, orm: Uint8Array RGBA, stats}
 */
export function bakeMaps(dense, low, options = {}) {
  const size = options.resolution || 1024;
  const box = bounds(dense.positions);
  const cage = options.cage ?? box.diagonal * 0.03;
  const { bvh, index: dIdx } = denseBVH(dense);
  const ao = options.ao || vertexAO(dense, { bvh: { bvh }, rays: options.aoRays ?? 32 });
  const roughness = options.roughness ?? 0.85;

  const texels = size * size;
  const filled = new Uint8Array(texels);
  const nrm = new Float32Array(texels * 3);
  const col = new Float32Array(texels * 3);
  const occ = new Float32Array(texels);
  let hits = 0; let misses = 0;

  const P = new THREE.Vector3();
  const N = new THREE.Vector3();
  const T = new THREE.Vector3();
  const B = new THREE.Vector3();
  const H = new THREE.Vector3();
  const { positions: lp, normals: ln, uvs, indices: li, tangents: lt } = low;

  for (let f = 0; f < li.length; f += 3) {
    const a = li[f]; const b = li[f + 1]; const c = li[f + 2];
    const ax = uvs[2 * a] * size; const ay = uvs[2 * a + 1] * size;
    const bx = uvs[2 * b] * size; const by = uvs[2 * b + 1] * size;
    const cx = uvs[2 * c] * size; const cy = uvs[2 * c + 1] * size;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))); const x1 = Math.min(size - 1, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))); const y1 = Math.min(size - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const w = barycentric(x + 0.5, y + 0.5, ax, ay, bx, by, cx, cy);
        if (!w || w[0] < -1e-4 || w[1] < -1e-4 || w[2] < -1e-4) continue;
        const t = y * size + x;
        if (filled[t]) continue;
        const [wa, wb, wc] = w;
        P.set(
          wa * lp[3 * a] + wb * lp[3 * b] + wc * lp[3 * c],
          wa * lp[3 * a + 1] + wb * lp[3 * b + 1] + wc * lp[3 * c + 1],
          wa * lp[3 * a + 2] + wb * lp[3 * b + 2] + wc * lp[3 * c + 2],
        );
        N.set(
          wa * ln[3 * a] + wb * ln[3 * b] + wc * ln[3 * c],
          wa * ln[3 * a + 1] + wb * ln[3 * b + 1] + wc * ln[3 * c + 1],
          wa * ln[3 * a + 2] + wb * ln[3 * b + 2] + wc * ln[3 * c + 2],
        ).normalize();
        T.set(
          wa * lt[4 * a] + wb * lt[4 * b] + wc * lt[4 * c],
          wa * lt[4 * a + 1] + wb * lt[4 * b + 1] + wc * lt[4 * c + 1],
          wa * lt[4 * a + 2] + wb * lt[4 * b + 2] + wc * lt[4 * c + 2],
        );
        T.addScaledVector(N, -T.dot(N)).normalize();
        B.crossVectors(N, T).multiplyScalar(lt[4 * a + 3]);

        let best = null;
        ray.origin.copy(P); ray.direction.copy(N);
        const out = bvh.raycastFirst(ray, THREE.DoubleSide, 0, cage);
        if (out) best = out;
        ray.direction.copy(N).negate();
        const inn = bvh.raycastFirst(ray, THREE.DoubleSide, 0, cage);
        if (inn && (!best || inn.distance < best.distance)) best = inn;

        let r; let g; let bl; let o;
        if (best) {
          hits++;
          const fi = best.faceIndex * 3;
          const da = dIdx[fi]; const db = dIdx[fi + 1]; const dc = dIdx[fi + 2];
          const [ua, ub, uc] = bary3(best.point, dense.positions, da, db, dc);
          const dn = dense.normals;
          H.set(
            ua * dn[3 * da] + ub * dn[3 * db] + uc * dn[3 * dc],
            ua * dn[3 * da + 1] + ub * dn[3 * db + 1] + uc * dn[3 * dc + 1],
            ua * dn[3 * da + 2] + ub * dn[3 * db + 2] + uc * dn[3 * dc + 2],
          ).normalize();
          const dcol = dense.colors;
          r = ua * dcol[3 * da] + ub * dcol[3 * db] + uc * dcol[3 * dc];
          g = ua * dcol[3 * da + 1] + ub * dcol[3 * db + 1] + uc * dcol[3 * dc + 1];
          bl = ua * dcol[3 * da + 2] + ub * dcol[3 * db + 2] + uc * dcol[3 * dc + 2];
          o = ua * ao[da] + ub * ao[db] + uc * ao[dc];
        } else {
          // No dense surface within the cage: fall back to the LOD's own vertices.
          misses++;
          H.copy(N);
          const sa = low.source[a]; const sb = low.source[b]; const sc = low.source[c];
          const dcol = dense.colors;
          r = wa * dcol[3 * sa] + wb * dcol[3 * sb] + wc * dcol[3 * sc];
          g = wa * dcol[3 * sa + 1] + wb * dcol[3 * sb + 1] + wc * dcol[3 * sc + 1];
          bl = wa * dcol[3 * sa + 2] + wb * dcol[3 * sb + 2] + wc * dcol[3 * sc + 2];
          o = wa * ao[sa] + wb * ao[sb] + wc * ao[sc];
        }
        filled[t] = 1;
        nrm[3 * t] = H.dot(T); nrm[3 * t + 1] = H.dot(B); nrm[3 * t + 2] = H.dot(N);
        col[3 * t] = r; col[3 * t + 1] = g; col[3 * t + 2] = bl;
        occ[t] = o;
      }
    }
  }
  const covered = hits + misses;
  dilate(size, filled, [nrm, col, occ], [3, 3, 1], options.dilate ?? 16);

  // Texels beyond the dilation reach take the mean chart colour, not a fixed grey.
  const mean = [0, 0, 0, 0];
  for (let t = 0; t < texels; t++) {
    if (!filled[t]) continue;
    mean[0] += col[3 * t]; mean[1] += col[3 * t + 1]; mean[2] += col[3 * t + 2]; mean[3] += occ[t];
  }
  const nf = filled.reduce((a, b) => a + b, 0) || 1;
  const normal = new Uint8Array(texels * 4);
  const color = new Uint8Array(texels * 4);
  const orm = new Uint8Array(texels * 4);
  const q = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let t = 0; t < texels; t++) {
    let nx = 0; let ny = 0; let nz = 1;
    let r = mean[0] / nf; let g = mean[1] / nf; let b = mean[2] / nf; let o = mean[3] / nf;
    if (filled[t]) {
      nx = nrm[3 * t]; ny = nrm[3 * t + 1]; nz = Math.max(0, nrm[3 * t + 2]);
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      r = col[3 * t]; g = col[3 * t + 1]; b = col[3 * t + 2]; o = occ[t];
    }
    normal[4 * t] = q(nx * 0.5 + 0.5); normal[4 * t + 1] = q(ny * 0.5 + 0.5); normal[4 * t + 2] = q(nz * 0.5 + 0.5); normal[4 * t + 3] = 255;
    color[4 * t] = q(linearToSrgb(r)); color[4 * t + 1] = q(linearToSrgb(g)); color[4 * t + 2] = q(linearToSrgb(b)); color[4 * t + 3] = 255;
    // glTF packs occlusion in R and roughness/metalness in G/B, so one ORM image serves both slots.
    orm[4 * t] = q(o); orm[4 * t + 1] = q(roughness); orm[4 * t + 2] = 0; orm[4 * t + 3] = 255;
  }
  return {
    size,
    normal,
    color,
    orm,
    ao,
    stats: { texels: covered, coverage: covered / texels, missRate: covered ? misses / covered : 0, cage },
  };
}

function dilate(size, filled, layers, widths, passes) {
  // Interleave every channel so each pass is one tight loop.
  const C = widths.reduce((a, b) => a + b, 0);
  const texels = size * size;
  const data = new Float32Array(texels * C);
  const pack = (dir) => {
    for (let t = 0; t < texels; t++) {
      let o = t * C;
      layers.forEach((layer, i) => {
        for (let k = 0; k < widths[i]; k++, o++) {
          if (dir) data[o] = layer[t * widths[i] + k]; else layer[t * widths[i] + k] = data[o];
        }
      });
    }
  };
  pack(true);
  let mask = filled.slice();
  const sum = new Float64Array(C);
  for (let pass = 0; pass < passes; pass++) {
    const next = mask.slice();
    let grew = 0;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const t = y * size + x;
        if (mask[t]) continue;
        let count = 0;
        sum.fill(0);
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= size) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= size) continue;
            const s = yy * size + xx;
            if (!mask[s]) continue;
            count++;
            for (let k = 0; k < C; k++) sum[k] += data[s * C + k];
          }
        }
        if (!count) continue;
        for (let k = 0; k < C; k++) data[t * C + k] = sum[k] / count;
        next[t] = 1;
        grew++;
      }
    }
    mask = next;
    if (!grew) break;
  }
  pack(false);
  filled.set(mask);
}
