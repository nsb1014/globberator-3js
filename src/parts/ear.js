// Pendant (drop) ear: a thin folded flap built directly as a ring mesh rather
// than through the clay field, because the blade is thinner than a voxel.
// Levels are traced top to bottom in the host head's trace space:
//   [y, frontX, rearX, distanceFromMidline, thickness]
// The leading fold rolls outward and the trailing edge curls in.
// Two bones hang from the host bone: the ear root at `pivot` and a tip bone
// at mid-blade; vertices are weighted by how far down the blade they hang.

import { pchip, linspace } from '../util/pchip.js';
import { traceFrame } from './head.js';

const SIDES = 48;

export function dropEar(ctx, params) {
  const host = ctx.host;
  const frame = traceFrame(params, host.origin, host.size ?? 1, host.pitch ?? 0);
  const side = ctx.side;
  const levels = params.levels;
  const profile = pchip(levels.map((l) => l[0]), levels.map((l) => l.slice(1)));
  const y0 = levels[0][0];
  const y1 = levels[levels.length - 1][0];
  const span = y1 - y0;
  const ys = [...new Set([...linspace(y0, y1, 49), ...(params.extraLevels || [])])].sort((a, b) => a - b);

  const positions = [];
  const hang = [];
  const tmp = [0, 0, 0, 0];
  for (const y of ys) {
    const [front, rear, width, thick] = profile(y, tmp);
    for (let i = 0; i < SIDES; i++) {
      const a = (i * 2 * Math.PI) / SIDES;
      const t = 0.5 + 0.5 * Math.cos(a);
      const fold = (params.foldScale ?? 1) * (6.4 * Math.exp(-(((t - 0.2) / 0.22) ** 2)) - 6 * Math.exp(-(((t - 0.79) / 0.16) ** 2)))
        * Math.sin((Math.PI * (y - (y0 - 1))) / (span + 21));
      const x = front + (rear - front) * t;
      const flare = Math.sin(Math.PI * Math.min(1, (y - y0) / (span * 1.055))) ** 0.55;
      const inset = (7 + 5 * t) * Math.max(0, (y - (y0 + 39)) / (span * 0.71)) ** 1.15;
      const turn = (params.trailingCurl ?? 1) * (8 * t + 9 * t * t) * Math.min(1, (rear - front) / 38);
      const billow = (params.billowScale ?? 1) * 6 * Math.sin(Math.PI * Math.min(1, Math.max(0, (y - (y0 + 22)) / (span * 0.84)))) ** 1.6 * (1 - t) ** 1.5;
      const w = width + fold + thick * Math.sin(a) - inset - turn * flare + billow;
      const p = frame.toWorld(x, y, side * w);
      positions.push(p[0], p[1], p[2]);
      hang.push((y - y0) / span);
    }
  }
  const rings = ys.length;
  const indices = [];
  for (let j = 0; j < rings - 1; j++) {
    for (let i = 0; i < SIDES; i++) {
      const a = j * SIDES + i;
      const b = j * SIDES + ((i + 1) % SIDES);
      indices.push(a, b, b + SIDES, a, b + SIDES, a + SIDES);
    }
  }
  // Fan caps at both ends around an added centre vertex.
  for (const [ring, flip] of [[0, true], [rings - 1, false]]) {
    const c = positions.length / 3;
    let cx = 0; let cy = 0; let cz = 0;
    for (let i = 0; i < SIDES; i++) {
      const k = 3 * (ring * SIDES + i);
      cx += positions[k]; cy += positions[k + 1]; cz += positions[k + 2];
    }
    positions.push(cx / SIDES, cy / SIDES, cz / SIDES);
    hang.push(ring === 0 ? 0 : 1);
    for (let i = 0; i < SIDES; i++) {
      const a = ring * SIDES + i;
      const b = ring * SIDES + ((i + 1) % SIDES);
      if (flip) indices.push(c, b, a);
      else indices.push(c, a, b);
    }
  }
  // Orient outward: positive signed volume.
  let vol = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [3 * indices[i], 3 * indices[i + 1], 3 * indices[i + 2]];
    vol += positions[a] * (positions[b + 1] * positions[c + 2] - positions[b + 2] * positions[c + 1])
      - positions[a + 1] * (positions[b] * positions[c + 2] - positions[b + 2] * positions[c])
      + positions[a + 2] * (positions[b] * positions[c + 1] - positions[b + 1] * positions[c]);
  }
  if (vol < 0) for (let i = 0; i < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];

  const [px, py, pw] = params.pivot;
  const pivot = frame.toWorld(px, py, side * pw);
  // Rest carriage about the pivot: `splay` swings the blade outward from the
  // cheek (about the forward axis), `swing` forward (about the lateral axis).
  const rest = params.rest || {};
  const splay = ((rest.splay ?? 0) * Math.PI) / 180 * side;
  const swing = ((rest.swing ?? 0) * Math.PI) / 180;
  if (splay || swing) {
    const [cs, ss, cw, sw] = [Math.cos(splay), Math.sin(splay), Math.cos(swing), Math.sin(swing)];
    for (let k = 0; k < positions.length; k += 3) {
      let x = positions[k] - pivot[0];
      let y = positions[k + 1] - pivot[1];
      let z = positions[k + 2] - pivot[2];
      // Splay about +Z (a downward blade on the left side turns toward +X).
      [x, y] = [x * cs - y * ss, x * ss + y * cs];
      // Swing about +X (a downward blade turns toward +Z).
      [y, z] = [y * cw - z * sw, y * sw + z * cw];
      positions[k] = x + pivot[0];
      positions[k + 1] = y + pivot[1];
      positions[k + 2] = z + pivot[2];
    }
  }
  if (ctx.clearance && params.clearance !== false) conform(positions, rings, hang, side, ctx.clearance, params.clearance ?? 0.006);
  const root = `${ctx.uid}${ctx.suffix}`;
  const tip = `${ctx.uid}_tip${ctx.suffix}`;
  // Tip bone sits on the blade's centre line, 55% of the way down (after rest carriage).
  const tipRing = Math.round(0.55 * (rings - 1));
  let tx = 0; let ty = 0; let tz = 0;
  for (let i = 0; i < SIDES; i++) {
    const k = 3 * (tipRing * SIDES + i);
    tx += positions[k]; ty += positions[k + 1]; tz += positions[k + 2];
  }
  const bones = [
    { name: root, parent: host.bone, position: pivot },
    { name: tip, parent: root, position: [tx / SIDES, ty / SIDES, tz / SIDES] },
  ];
  const smooth = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const weights = hang.map((h) => {
    const toEar = smooth(0.08, 0.3, h);
    const toTip = smooth(0.45, 0.75, h);
    return [[host.bone, 1 - toEar], [root, toEar * (1 - toTip)], [tip, toEar * toTip]];
  });
  return {
    meshes: [{ positions: Float32Array.from(positions), indices: Uint32Array.from(indices), weights, tone: params.tone }],
    bones,
  };
}

/**
 * Drape the blade over whatever it hangs against: shift each ring outward
 * (laterally) until every vertex clears the surface by `gap`. Offsets are
 * smoothed down the blade and never fall below what each ring needs; the
 * root, which is meant to sit inside the head, is left in place.
 */
function conform(positions, rings, hang, side, distance, gap) {
  const need = new Float64Array(rings);
  for (let pass = 0; pass < 3; pass++) {
    for (let j = 0; j < rings; j++) {
      if (hang[j * SIDES] < 0.12) continue;
      let worst = 0;
      for (let i = 0; i < SIDES; i++) {
        const k = 3 * (j * SIDES + i);
        const d = distance(positions[k] + side * need[j], positions[k + 1], positions[k + 2]);
        worst = Math.max(worst, gap - d);
      }
      need[j] += worst;
    }
  }
  // Gaussian-smoothed envelope, at least the raw requirement, eased in from the root.
  const sigma = 3;
  const out = new Float64Array(rings);
  for (let j = 0; j < rings; j++) {
    let sum = 0; let wsum = 0;
    for (let k = 0; k < rings; k++) {
      const w = Math.exp(-(((k - j) / sigma) ** 2) / 2);
      sum += w * need[k]; wsum += w;
    }
    out[j] = Math.max(need[j], sum / wsum);
  }
  for (let pass = 0; pass < 2; pass++) {
    for (let j = 1; j < rings - 1; j++) out[j] = Math.max(need[j], (out[j - 1] + 2 * out[j] + out[j + 1]) / 4);
  }
  for (let j = 0; j < rings; j++) {
    const ease = Math.min(1, Math.max(0, (hang[j * SIDES] - 0.02) / 0.15));
    const dx = side * out[j] * (hang[j * SIDES] < 0.12 ? ease : 1);
    for (let i = 0; i < SIDES; i++) positions[3 * (j * SIDES + i)] += dx;
  }
  // The tip cap centre follows its ring (the root cap stays embedded).
  positions[3 * (rings * SIDES + 1)] += side * out[rings - 1];
}
