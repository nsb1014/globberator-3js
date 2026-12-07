// Signed-distance primitives for clay assembly. Every primitive returns an
// object with an axis-aligned `bounds` box and an `sdf(x, y, z)` function that
// is negative inside. Distances need only be accurate near the surface and
// correctly signed elsewhere; the mesher and the skin-weight mixer both rely on
// the zero set and on the local ordering of nearby primitives.
//
// Shared optional fields, filled in by part generators:
//   blend  smooth-union radius used when the primitive is added to the field
//   tone   clay value 0..1 written as a vertex colour (default neutral clay)
//   bone   bone name that owns the surface, or
//   bones  (x, y, z) => [[name, weight], ...] for surfaces spanning several bones
//   tag    free-form label for reports

const EPS = 1e-9;

function box(min, max, pad = 0) {
  return {
    min: [min[0] - pad, min[1] - pad, min[2] - pad],
    max: [max[0] + pad, max[1] + pad, max[2] + pad],
  };
}

/** Capsule whose radius varies linearly from `r1` at `a` to `r2` at `b` (exact). */
export function roundCone(a, b, r1, r2, extra = {}) {
  const bax = b[0] - a[0];
  const bay = b[1] - a[1];
  const baz = b[2] - a[2];
  const l2 = bax * bax + bay * bay + baz * baz;
  const rr = r1 - r2;
  const a2 = l2 - rr * rr;
  const il2 = 1 / Math.max(l2, EPS);
  const sdf = (x, y, z) => {
    const pax = x - a[0];
    const pay = y - a[1];
    const paz = z - a[2];
    const yv = pax * bax + pay * bay + paz * baz;
    const zv = yv - l2;
    const qx = pax * l2 - bax * yv;
    const qy = pay * l2 - bay * yv;
    const qz = paz * l2 - baz * yv;
    const x2 = qx * qx + qy * qy + qz * qz;
    const y2 = yv * yv * l2;
    const z2 = zv * zv * l2;
    const k = Math.sign(rr) * rr * rr * x2;
    if (Math.sign(zv) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - r2;
    if (Math.sign(yv) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - r1;
    return (Math.sqrt(x2 * a2 * il2) + yv * rr) * il2 - r1;
  };
  const r = Math.max(r1, r2);
  return {
    kind: 'roundCone',
    a, b, r1, r2,
    bounds: box(
      [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2])],
      [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2])],
      r,
    ),
    sdf,
    ...extra,
  };
}

/**
 * Oriented ellipsoid. `axes` are three orthonormal direction vectors and
 * `radii` the matching semi-axes. Uses the bounded approximation k0(k0-1)/k1.
 */
export function ellipsoid(center, axes, radii, extra = {}) {
  const [u, v, w] = axes;
  const [ra, rb, rc] = radii;
  const sdf = (x, y, z) => {
    const px = x - center[0];
    const py = y - center[1];
    const pz = z - center[2];
    const lu = px * u[0] + py * u[1] + pz * u[2];
    const lv = px * v[0] + py * v[1] + pz * v[2];
    const lw = px * w[0] + py * w[1] + pz * w[2];
    const k0 = Math.hypot(lu / ra, lv / rb, lw / rc);
    const k1 = Math.hypot(lu / (ra * ra), lv / (rb * rb), lw / (rc * rc));
    if (k1 < EPS) return -Math.min(ra, rb, rc);
    return (k0 * (k0 - 1)) / k1;
  };
  const ext = [0, 1, 2].map((i) => Math.sqrt((u[i] * ra) ** 2 + (v[i] * rb) ** 2 + (w[i] * rc) ** 2));
  return {
    kind: 'ellipsoid',
    center, axes, radii,
    bounds: box(
      [center[0] - ext[0], center[1] - ext[1], center[2] - ext[2]],
      [center[0] + ext[0], center[1] + ext[1], center[2] + ext[2]],
    ),
    sdf,
    ...extra,
  };
}

/**
 * Generalised cylinder through elliptical rings. Each ring is
 *   { c: centre, n: plane normal (pointing to the next ring),
 *     a: lateral unit axis, ra: lateral semi-axis,
 *     b: second unit axis, rb: second semi-axis }
 * A point is located between the two ring planes that bracket it and measured
 * against the interpolated ellipse. Where ring planes fold (tight bends), every
 * bracketing interval is tried and the most interior distance is kept. Ends are
 * flat caps.
 */
export function loft(rings, extra = {}) {
  const n = rings.length;
  const F = (k) => Float64Array.from(rings, k);
  const cx = F((r) => r.c[0]); const cy = F((r) => r.c[1]); const cz = F((r) => r.c[2]);
  const nx = F((r) => r.n[0]); const ny = F((r) => r.n[1]); const nz = F((r) => r.n[2]);
  const ax = F((r) => r.a[0]); const ay = F((r) => r.a[1]); const az = F((r) => r.a[2]);
  const bx = F((r) => r.b[0]); const by = F((r) => r.b[1]); const bz = F((r) => r.b[2]);
  const ra = F((r) => r.ra); const rb = F((r) => r.rb);
  const s = new Float64Array(n);

  const ellipse = (u, v, A, B) => {
    const k0 = Math.hypot(u / A, v / B);
    const k1 = Math.hypot(u / (A * A), v / (B * B));
    if (k1 < EPS) return -Math.min(A, B);
    return (k0 * (k0 - 1)) / k1;
  };

  const atRing = (i, x, y, z) => {
    const px = x - cx[i]; const py = y - cy[i]; const pz = z - cz[i];
    return ellipse(px * ax[i] + py * ay[i] + pz * az[i], px * bx[i] + py * by[i] + pz * bz[i], ra[i], rb[i]);
  };

  const sdf = (x, y, z) => {
    for (let i = 0; i < n; i++) s[i] = (x - cx[i]) * nx[i] + (y - cy[i]) * ny[i] + (z - cz[i]) * nz[i];
    let best = Infinity;
    for (let i = 0; i < n - 1; i++) {
      const s0 = s[i];
      const s1 = s[i + 1];
      if (s0 < 0 || s1 >= 0) continue;
      const t = s0 / (s0 - s1);
      const mt = 1 - t;
      const px = x - (cx[i] * mt + cx[i + 1] * t);
      const py = y - (cy[i] * mt + cy[i + 1] * t);
      const pz = z - (cz[i] * mt + cz[i + 1] * t);
      const u = px * (ax[i] * mt + ax[i + 1] * t) + py * (ay[i] * mt + ay[i + 1] * t) + pz * (az[i] * mt + az[i + 1] * t);
      const v = px * (bx[i] * mt + bx[i + 1] * t) + py * (by[i] * mt + by[i + 1] * t) + pz * (bz[i] * mt + bz[i + 1] * t);
      const d = ellipse(u, v, ra[i] * mt + ra[i + 1] * t, rb[i] * mt + rb[i + 1] * t);
      if (d < best) best = d;
    }
    // Flat end caps.
    const cap = (i, axial) => {
      const dr = atRing(i, x, y, z);
      return dr < 0 ? Math.max(dr, axial) : Math.hypot(dr, axial);
    };
    if (s[0] < 0) best = Math.min(best, cap(0, -s[0]));
    if (s[n - 1] >= 0) best = Math.min(best, cap(n - 1, s[n - 1]));
    return best;
  };

  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const r of rings) {
    for (let k = 0; k < 3; k++) {
      const e = Math.hypot(r.a[k] * r.ra, r.b[k] * r.rb);
      min[k] = Math.min(min[k], r.c[k] - e);
      max[k] = Math.max(max[k], r.c[k] + e);
    }
  }
  return { kind: 'loft', rings, bounds: box(min, max), sdf, ...extra };
}

/** Wrap an arbitrary distance function with explicit bounds. */
export function custom(sdf, min, max, extra = {}) {
  return { kind: 'custom', bounds: box(min, max), sdf, ...extra };
}
