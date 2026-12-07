// Trunk generators. Both produce one loft primitive whose surface is shared
// across the spine bones by arc length (see assemble.js `spineWeights`).

import { loft } from '../sdf/primitives.js';
import { pchip, linspace } from '../util/pchip.js';
import { vec } from '../recipe.js';

/**
 * Generic trunk: an elliptical cross-section at every spine station, w by h,
 * resampled smoothly between stations.
 * params: { samples = 64, blend = 0 }
 */
export function spineBody(ctx, params = {}) {
  const { spine } = ctx;
  const s = spine.stations;
  const arc = spine.arc;
  const f = pchip(arc, s.map((st) => [st.y, st.z, st.w, st.h]));
  const rings = linspace(0, spine.length, params.samples || 64).map((t) => {
    const [y, z, w, h] = f(t);
    const [y2, z2] = f(Math.min(spine.length, t + 1e-3));
    const [y1, z1] = f(Math.max(0, t - 1e-3));
    const n = vec.norm([0, y2 - y1, z2 - z1]);
    const a = [1, 0, 0];
    return { c: [0, y, z], n, a, ra: w, b: vec.cross(n, a), rb: h };
  });
  return { primitives: [loft(rings, { tag: 'body', blend: params.blend || 0, bones: ctx.spineWeights })] };
}

/**
 * Trunk traced from a side profile. Each row is
 *   [dorsalY, dorsalZ, ventralY, ventralZ, halfBreadth]
 * ordered rear to front. Ring planes contain the dorsal–ventral segment and
 * the lateral axis, so they can turn through a rising neck.
 * params: { profile: rows, samples = 82 }
 */
export function profileBody(ctx, params) {
  const rows = params.profile;
  const f = pchip(rows.map((_, i) => i), rows);
  const rings = linspace(0, rows.length - 1, params.samples || 82).map((t) => {
    const [hy, hz, ly, lz, width] = f(t);
    const dorsal = [0, hy, hz];
    const ventral = [0, ly, lz];
    const c = vec.scale(vec.add(dorsal, ventral), 0.5);
    const span = vec.sub(dorsal, ventral);
    const rb = Math.hypot(...span) / 2;
    const b = vec.norm(span);
    const a = [1, 0, 0];
    return { c, n: vec.cross(a, b), a, ra: width, b, rb };
  });
  return { primitives: [loft(rings, { tag: 'body', blend: params.blend || 0, bones: ctx.spineWeights })] };
}
