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
      const fold = (6.4 * Math.exp(-(((t - 0.2) / 0.22) ** 2)) - 6 * Math.exp(-(((t - 0.79) / 0.16) ** 2)))
        * Math.sin((Math.PI * (y - (y0 - 1))) / (span + 21));
      const x = front + (rear - front) * t;
      const flare = Math.sin(Math.PI * Math.min(1, (y - y0) / (span * 1.055))) ** 0.55;
      const inset = (7 + 5 * t) * Math.max(0, (y - (y0 + 39)) / (span * 0.71)) ** 1.15;
      const turn = (8 * t + 9 * t * t) * Math.min(1, (rear - front) / 38);
      const billow = 6 * Math.sin(Math.PI * Math.min(1, Math.max(0, (y - (y0 + 22)) / (span * 0.84)))) ** 1.6 * (1 - t) ** 1.5;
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
  const root = `${ctx.uid}${ctx.suffix}`;
  const tip = `${ctx.uid}_tip${ctx.suffix}`;
  const tipY = y0 + span * 0.55;
  const [tf, tr] = profile(tipY, tmp);
  const bones = [
    { name: root, parent: host.bone, position: frame.toWorld(px, py, side * pw) },
    { name: tip, parent: root, position: frame.toWorld((tf + tr) / 2, tipY, side * pw) },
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
