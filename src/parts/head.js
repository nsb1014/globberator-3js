// Profile-traced head: a skull surface defined by side-view contours and a
// breadth function, plus eyes and nose as darker inset ellipsoids.
//
// All tables are in "trace" units, the pixel space of the side photograph
// they were traced from: image x grows rearward, image y grows downward, and
// w is the half-breadth from the midline. `trace.scale` pixels make one
// creature unit (before `size`), and `trace.origin` is the image point that
// lands on the mount.

import { custom, ellipsoid } from '../sdf/primitives.js';
import { pchip } from '../util/pchip.js';


export function traceFrame(params, mountPoint, size = 1, pitch = params.pitch ?? 0) {
  const H = params.trace.scale;
  const [ox, oy] = params.trace.origin;
  const S = size / H;
  // Pitch in degrees about the lateral axis through the mount; positive
  // raises the nose.
  const a = (pitch * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  return {
    S,
    toWorld: (x, y, w) => {
      const ly = (oy - y) * S;
      const lz = (ox - x) * S;
      return [mountPoint[0] + w * S, mountPoint[1] + ly * c + lz * s, mountPoint[2] - ly * s + lz * c];
    },
    toTrace: (X, Y, Z) => {
      const ly = Y - mountPoint[1];
      const lz = Z - mountPoint[2];
      const ry = ly * c - lz * s;
      const rz = ly * s + lz * c;
      return [ox - rz / S, oy - ry / S, Math.abs(X - mountPoint[0]) / S];
    },
  };
}

export function makeBreadth(params) {
  const sections = params.sections;
  const cross = pchip(sections.map((s) => s[0]), sections.map((s) => s.slice(1)));
  const mouth = params.crease ? pchip(params.crease.line[0], params.crease.line[1]) : null;
  const round = params.roundness || { base: 2, boosts: [] };
  const bumps = params.bumps || [];
  const tmp = [0, 0, 0];
  const breadth = (x, y) => {
    const [top, bottom, width] = cross(x, tmp);
    const h = Math.max(-1, Math.min(1, (2 * y - top - bottom) / (bottom - top)));
    let power = round.base;
    for (const [bx, bs, amp] of round.boosts) power += amp * Math.exp(-(((x - bx) / bs) ** 2));
    let b = width * Math.max(0, 1 - Math.abs(h) ** power) ** (1 / power);
    for (const [bx, by, amp, sx, sy] of bumps) b += amp * Math.exp(-(((x - bx) / sx) ** 2) - (((y - by) / sy) ** 2));
    if (mouth && x < params.crease.xmax) {
      const c = params.crease;
      const crease = y - mouth(x);
      const weight = Math.exp(-(((x - c.center) / c.width) ** 4));
      let t = 0;
      // Offsets are measured upward in the image (toward smaller y).
      for (const [offset, width, amp] of c.terms) t += amp * Math.exp(-(((crease + offset) / width) ** 2));
      b += weight * t;
    }
    return [Math.max(0, b), top, bottom];
  };
  return { breadth, xmin: sections[0][0], xmax: sections[sections.length - 1][0] };
}

export function profileHead(ctx, params) {
  const size = params.size ?? 1;
  const frame = traceFrame(params, ctx.origin, size);
  const { breadth, xmin, xmax } = makeBreadth(params);
  const { S } = frame;
  const bone = ctx.bone;

  const sdf = (X, Y, Z) => {
    const [x, y, w] = frame.toTrace(X, Y, Z);
    const cx = Math.max(xmin, Math.min(xmax, x));
    const [b, top, bottom] = breadth(cx, y);
    const lateral = w - b;
    const vertical = y < top ? top - y : y > bottom ? y - bottom : -Math.min(y - top, bottom - y);
    const axial = Math.max(xmin - x, x - xmax);
    return Math.max(lateral, vertical, axial) * S;
  };
  let minY = Infinity; let maxY = -Infinity; let maxW = 0;
  for (const [, top, bottom, width] of params.sections) {
    minY = Math.min(minY, top); maxY = Math.max(maxY, bottom); maxW = Math.max(maxW, width);
  }
  maxW += 6;
  const corners = [];
  for (const x of [xmin, xmax]) for (const y of [minY, maxY]) for (const w of [-maxW, maxW]) corners.push(frame.toWorld(x, y, w));
  const lo = [0, 1, 2].map((k) => Math.min(...corners.map((p) => p[k])));
  const hi = [0, 1, 2].map((k) => Math.max(...corners.map((p) => p[k])));
  const primitives = [custom(sdf, lo, hi, { bone, blend: params.blend ?? 0.03, tag: 'head' })];

  const a = ((params.pitch ?? 0) * Math.PI) / 180;
  const axes = [[1, 0, 0], [0, Math.cos(a), -Math.sin(a)], [0, Math.sin(a), Math.cos(a)]];
  for (const feature of params.features || []) {
    const [ax, vt, lt] = feature.radii;
    const sides = feature.paired ? [1, -1] : [0];
    for (const side of sides) {
      const w = side ? side * (breadth(feature.x, feature.y)[0] - (feature.inset ?? 0)) : 0;
      primitives.push(ellipsoid(frame.toWorld(feature.x, feature.y, w), axes, [lt * S, vt * S, ax * S], {
        bone,
        blend: (feature.blend ?? 1) * S,
        tone: feature.tone,
        tag: feature.name,
      }));
    }
  }
  return { primitives, frame, pitch: params.pitch ?? 0 };
}
