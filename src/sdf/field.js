// Sample a set of primitives onto a regular grid with smooth union.
// Each primitive only touches the cells inside its padded bounding box, so the
// cost scales with the primitives' volume rather than grid size × count.

export const OUTSIDE = 1e3;

/** Polynomial smooth minimum (quadratic). k <= 0 gives a hard union. */
export function smin(a, b, k) {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** Union of the primitives' boxes, padded by blend radius plus two cells. */
export function primitiveBounds(primitives, voxel) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const p of primitives) {
    const pad = (p.blend || 0) + 2 * voxel;
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], p.bounds.min[k] - pad);
      max[k] = Math.max(max[k], p.bounds.max[k] + pad);
    }
  }
  return { min, max };
}

export function createGrid(bounds, voxel) {
  const origin = bounds.min.map((v) => v - voxel);
  const dims = [0, 1, 2].map((k) => Math.ceil((bounds.max[k] - bounds.min[k]) / voxel) + 3);
  const count = dims[0] * dims[1] * dims[2];
  if (count > 6e7) throw new Error(`grid of ${dims.join('×')} is too large; raise the voxel size`);
  const values = new Float32Array(count).fill(OUTSIDE);
  return { origin, dims, voxel, values };
}

/** Add primitives to the grid in order, each with its own blend radius. */
export function sampleField(grid, primitives) {
  const { origin, dims, voxel, values } = grid;
  const [nx, ny] = dims;
  for (const prim of primitives) {
    const k = prim.blend || 0;
    const pad = k + 2 * voxel;
    const lo = [0, 1, 2].map((a) => Math.max(0, Math.floor((prim.bounds.min[a] - pad - origin[a]) / voxel)));
    const hi = [0, 1, 2].map((a) => Math.min(dims[a] - 1, Math.ceil((prim.bounds.max[a] + pad - origin[a]) / voxel)));
    const subtract = prim.operation === 'subtract';
    for (let z = lo[2]; z <= hi[2]; z++) {
      const pz = origin[2] + z * voxel;
      for (let y = lo[1]; y <= hi[1]; y++) {
        const py = origin[1] + y * voxel;
        let index = lo[0] + nx * (y + ny * z);
        for (let x = lo[0]; x <= hi[0]; x++, index++) {
          const d = prim.sdf(origin[0] + x * voxel, py, pz);
          const f = values[index];
          // Smooth subtraction is a smooth max(f, -d).
          values[index] = subtract ? -smin(-f, d, k) : smin(f, d, k);
        }
      }
    }
  }
  return grid;
}
