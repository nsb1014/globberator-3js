// Generic blockout blob: one ellipsoid at a mount or on a host part. Used to
// rough in heads, snouts, cheeks and bumps before a dedicated generator
// exists. Mirrored copies (on a host, `mirror` not false) flip offset X.
// params: { radii: [x, y, z], offset: [x, y, z], pitch: deg, yaw: deg,
//           blend: 0.04, tone, tag, bone: true }   bone: own joint under the host
import { ellipsoid } from '../sdf/primitives.js';
import { vec } from '../recipe.js';

const D2R = Math.PI / 180;

export function blob(ctx, params = {}) {
  const { origin, side, suffix, uid } = ctx;
  const o = params.offset || [0, 0, 0];
  const center = vec.add(origin, [o[0] * side, o[1], o[2]]);
  const radii = params.radii || [0.1, 0.1, 0.1];
  // Rotate the local axes: pitch about X (positive tips the front down), then yaw about Y.
  const p = (params.pitch || 0) * D2R;
  const y = (params.yaw || 0) * D2R * side;
  const rot = (v) => {
    const a = [v[0], v[1] * Math.cos(p) + v[2] * Math.sin(p), -v[1] * Math.sin(p) + v[2] * Math.cos(p)];
    return [a[0] * Math.cos(y) + a[2] * Math.sin(y), a[1], -a[0] * Math.sin(y) + a[2] * Math.cos(y)];
  };
  const axes = [rot([1, 0, 0]), rot([0, 1, 0]), rot([0, 0, 1])];
  const ownBone = params.bone === true;
  const bone = ownBone ? `${uid}${suffix}` : ctx.bone;
  const prim = ellipsoid(center, axes, radii, {
    bone, blend: params.blend ?? 0.04, tone: params.tone, tag: params.tag || uid,
  });
  return {
    primitives: [prim],
    bones: ownBone ? [{ name: bone, parent: ctx.bone, position: center }] : [],
  };
}
