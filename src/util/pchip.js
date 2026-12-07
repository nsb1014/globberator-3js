// Monotone piecewise cubic Hermite interpolation (Fritsch–Carlson), matching
// SciPy's PchipInterpolator closely enough for traced anatomical profiles.
// Values may be scalars or equal-length arrays (interpolated per column).

function slopes(x, y) {
  const n = x.length;
  const h = new Float64Array(n - 1);
  const delta = new Float64Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    h[i] = x[i + 1] - x[i];
    delta[i] = (y[i + 1] - y[i]) / h[i];
  }
  const d = new Float64Array(n);
  if (n === 2) {
    d[0] = d[1] = delta[0];
    return d;
  }
  for (let i = 1; i < n - 1; i++) {
    if (delta[i - 1] * delta[i] <= 0) {
      d[i] = 0;
    } else {
      const w1 = 2 * h[i] + h[i - 1];
      const w2 = h[i] + 2 * h[i - 1];
      d[i] = (w1 + w2) / (w1 / delta[i - 1] + w2 / delta[i]);
    }
  }
  const end = (h0, h1, m0, m1) => {
    let v = ((2 * h0 + h1) * m0 - h0 * m1) / (h0 + h1);
    if (Math.sign(v) !== Math.sign(m0)) v = 0;
    else if (Math.sign(m0) !== Math.sign(m1) && Math.abs(v) > Math.abs(3 * m0)) v = 3 * m0;
    return v;
  };
  d[0] = end(h[0], h[1], delta[0], delta[1]);
  d[n - 1] = end(h[n - 2], h[n - 3], delta[n - 2], delta[n - 3]);
  return d;
}

/**
 * Build an interpolator. `xs` must be strictly increasing. Evaluation outside
 * the knots clamps to the end values.
 */
export function pchip(xs, values) {
  const x = Float64Array.from(xs);
  const columns = Array.isArray(values[0]) ? values[0].length : 0;
  const cols = columns
    ? Array.from({ length: columns }, (_, c) => Float64Array.from(values, (v) => v[c]))
    : [Float64Array.from(values)];
  const ds = cols.map((y) => slopes(x, y));
  const n = x.length;

  function locate(t) {
    let lo = 0;
    let hi = n - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (x[mid] <= t) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  function one(c, i, s, hseg) {
    const y = cols[c];
    const d = ds[c];
    const s2 = s * s;
    const s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * y[i] + (s3 - 2 * s2 + s) * hseg * d[i]
      + (-2 * s3 + 3 * s2) * y[i + 1] + (s3 - s2) * hseg * d[i + 1];
  }

  const evaluate = (t, out) => {
    if (t <= x[0]) t = x[0];
    if (t >= x[n - 1]) t = x[n - 1];
    const i = locate(t);
    const hseg = x[i + 1] - x[i];
    const s = (t - x[i]) / hseg;
    if (!columns) return one(0, i, s, hseg);
    const result = out || new Array(columns);
    for (let c = 0; c < columns; c++) result[c] = one(c, i, s, hseg);
    return result;
  };
  evaluate.domain = [x[0], x[n - 1]];
  return evaluate;
}

export function linspace(a, b, n) {
  if (n === 1) return [a];
  return Array.from({ length: n }, (_, i) => a + ((b - a) * i) / (n - 1));
}
