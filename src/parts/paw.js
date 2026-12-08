// Digitigrade paw (canine): a compact, rounded paw under the end of the
// metacarpus/metatarsus. Four tightly bunched digits arch up at the knuckles
// and curve down onto their digital pads; the two middle toes lead and the
// outer two sit shorter and further back. A wide metacarpal pad carries the
// weight behind them. There is no heel on the ground: the leg stands on the
// pads alone.
//
// All shapes are in paw-local space at size 1 (x lateral, y up, z forward),
// relative to the terminal joint; the sole is 0.06 below it. Follows
// library/parts/paw_digitigrade.json (four digital pads plus one central
// pad, pads in a level support band; optional raised medial dewclaw).

import { loft, roundCone, ellipsoid } from '../sdf/primitives.js';
import { vec } from '../recipe.js';

const SOLE = -0.06;
const PAD_TONE = 0.36; // pads read slightly darker than the clay

// Paw body: blends out of the leg into a low, rounded mass. [centre, [half-breadth, half-height]]
const BODY = [
  [[0, 0.022, -0.012], [0.033, 0.03]],
  [[0, -0.008, 0.012], [0.046, 0.036]],
  [[0, -0.026, 0.04], [0.058, 0.033]],
  [[0, -0.031, 0.066], [0.054, 0.027]],
];

// Digits, medial to lateral for the left paw: lateral offset, forward reach, knuckle lift.
const DIGITS = [
  { x: -0.046, reach: 0.1, lift: 0.0 },
  { x: -0.016, reach: 0.122, lift: 0.004 },
  { x: 0.016, reach: 0.122, lift: 0.004 },
  { x: 0.046, reach: 0.1, lift: 0.0 },
];

export function pawDigitigrade(ctx, params = {}) {
  // 1.15: the compact paw reads right at about this size against the beagle's legs.
  const size = 1.15 * (params.size ?? 1) * (ctx.scale ?? 1);
  const { origin, side } = ctx;
  const fwd = vec.norm(ctx.forward || [0, 0, 1]);
  const up = vec.norm(ctx.up || [0, 1, 0]);
  const lat = vec.norm(vec.cross(up, fwd));
  const dir = ([x, y, z]) => vec.add(vec.scale(lat, x * side), vec.add(vec.scale(up, y), vec.scale(fwd, z)));
  const toWorld = (p) => vec.add(origin, vec.scale(dir(p), size));
  const axes = [vec.scale(lat, side), up, fwd];
  const bone = ctx.bone;
  const tag = `paw${ctx.suffix}`;

  const pts = BODY.map(([p]) => toWorld(p));
  const rings = BODY.map(([, [w, h]], i) => {
    const a = pts[Math.max(0, i - 1)];
    const b = pts[Math.min(pts.length - 1, i + 1)];
    const n = vec.norm(vec.sub(b, a));
    const ax = vec.norm(vec.cross(up, n));
    return { c: pts[i], n, a: ax, ra: w * size, b: vec.cross(n, ax), rb: h * size };
  });
  const primitives = [loft(rings, { bone, blend: 0.022 * size, tag })];

  // Metacarpal pad: wide, low, set under the back of the paw.
  primitives.push(ellipsoid(toWorld([0, SOLE + 0.013, 0.036]), axes, [0.04 * size, 0.013 * size, 0.026 * size], {
    bone, blend: 0.012 * size, tag, tone: PAD_TONE,
  }));

  for (const d of DIGITS) {
    // Knuckle raised above the paw body, toe curving down to its pad.
    const base = [d.x * 0.85, -0.022, d.reach - 0.07];
    const knuckle = [d.x * 0.95, -0.012 + d.lift, d.reach - 0.038];
    const tip = [d.x, SOLE + 0.017, d.reach - 0.004];
    primitives.push(roundCone(toWorld(base), toWorld(knuckle), 0.022 * size, 0.021 * size, { bone, blend: 0.016 * size, tag }));
    primitives.push(roundCone(toWorld(knuckle), toWorld(tip), 0.021 * size, 0.018 * size, { bone, blend: 0.01 * size, tag }));
    // Digital pad under the tip, on the support band.
    primitives.push(ellipsoid(toWorld([d.x, SOLE + 0.01, d.reach - 0.01]), axes, [0.016 * size, 0.01 * size, 0.017 * size], {
      bone, blend: 0.008 * size, tag, tone: PAD_TONE,
    }));
  }

  if (params.dewclaw) {
    // Raised medial digit up the inside of the leg, clear of the ground.
    primitives.push(roundCone(toWorld([-0.04, 0.03, 0.0]), toWorld([-0.048, 0.006, 0.026]), 0.013 * size, 0.01 * size, { bone, blend: 0.01 * size, tag }));
  }

  // Contact points for IK and grounding checks: metacarpal pad and middle digital pads.
  const contacts = {
    heel: toWorld([0, SOLE, 0.036]),
    toe: toWorld([0, SOLE, 0.112]),
  };
  return { primitives, contacts };
}
