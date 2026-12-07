// Digitigrade paw: a metacarpal/metatarsal pad loft carrying four digits, all
// in paw-local space (x lateral, y up, z forward) at size 1, seated so the
// sole rests about 0.045 below the terminal joint. Shapes follow the
// four-pad canine paw described by library/parts/paw_digitigrade.json.

import { loft, roundCone } from '../sdf/primitives.js';
import { vec } from '../recipe.js';

// Pad loft: centre line and elliptical (half-breadth, half-height) radii.
const PAD = [
  [[0, 0.033, -0.007], [0.033, 0.030]],
  [[0, 0.009, 0.018], [0.051, 0.036]],
  [[0, -0.011, 0.053], [0.073, 0.038]],
  [[0, -0.024, 0.093], [0.078, 0.031]],
  [[0, -0.036, 0.131], [0.063, 0.021]],
  [[0, -0.045, 0.146], [0.033, 0.012]],
];
const TOE_REACH = [0.116, 0.137, 0.138, 0.114];

export function pawDigitigrade(ctx, params = {}) {
  const size = (params.size ?? 1) * (ctx.scale ?? 1);
  const { origin, side } = ctx;
  const fwd = vec.norm(ctx.forward || [0, 0, 1]);
  const up = vec.norm(ctx.up || [0, 1, 0]);
  const lat = vec.norm(vec.cross(up, fwd));
  const toWorld = ([x, y, z]) => vec.add(origin, vec.add(
    vec.scale(lat, x * size * side), vec.add(vec.scale(up, y * size), vec.scale(fwd, z * size)),
  ));
  const bone = ctx.bone;
  const tag = `paw${ctx.suffix}`;
  const pts = PAD.map(([p]) => toWorld(p));
  const rings = PAD.map(([, [w, h]], i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const n = vec.norm(vec.sub(b, a));
    const ax = vec.norm(vec.cross(up, n));
    return { c: pts[i], n, a: ax, ra: w * size, b: vec.cross(n, ax), rb: h * size };
  });
  const primitives = [loft(rings, { bone, blend: 0.02 * size, tag })];
  TOE_REACH.forEach((reach, i) => {
    const x = (i - 1.5) * 0.048;
    const chain = [[x * 0.78, -0.017, 0.072], [x * 0.94, -0.026, reach - 0.023], [x, -0.041, reach + 0.027]].map(toWorld);
    const radii = [0.027, 0.028, 0.020].map((r) => r * size);
    for (let k = 0; k < 2; k++) {
      primitives.push(roundCone(chain[k], chain[k + 1], radii[k], radii[k + 1], { bone, blend: 0.012 * size, tag }));
    }
  });
  // Contact points for IK and grounding checks: heel pad and toe tips.
  const contacts = {
    heel: toWorld([0, -0.059, 0.07]),
    toe: toWorld([0, -0.061, 0.16]),
  };
  return { primitives, contacts };
}
