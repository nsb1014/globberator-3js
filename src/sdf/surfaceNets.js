// Naive surface nets: one vertex per sign-changing cell, placed at the mean of
// its edge crossings, and one quad per sign-changing grid edge. Produces a
// closed, consistently wound quad mesh for any closed zero set inside the grid.

const CORNERS = [
  [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
  [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
];
const EDGES = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

/**
 * @returns {{positions: Float32Array, quads: Uint32Array}} vertex positions in
 * world space and quad indices wound counter-clockwise seen from outside.
 */
export function surfaceNets(grid) {
  const { origin, dims, voxel, values } = grid;
  const [nx, ny, nz] = dims;
  const cx = nx - 1;
  const cy = ny - 1;
  const cellVertex = new Int32Array(cx * cy * (nz - 1)).fill(-1);
  const positions = [];
  const offsets = CORNERS.map(([a, b, c]) => a + nx * (b + ny * c));
  const f = new Float64Array(8);

  for (let z = 0; z < nz - 1; z++) {
    for (let y = 0; y < ny - 1; y++) {
      for (let x = 0; x < nx - 1; x++) {
        const base = x + nx * (y + ny * z);
        let mask = 0;
        for (let i = 0; i < 8; i++) {
          f[i] = values[base + offsets[i]];
          if (f[i] < 0) mask |= 1 << i;
        }
        if (mask === 0 || mask === 255) continue;
        let sx = 0; let sy = 0; let sz = 0; let count = 0;
        for (const [i, j] of EDGES) {
          const ini = (mask >> i) & 1;
          const inj = (mask >> j) & 1;
          if (ini === inj) continue;
          const t = f[i] / (f[i] - f[j]);
          const a = CORNERS[i];
          const b = CORNERS[j];
          sx += a[0] + (b[0] - a[0]) * t;
          sy += a[1] + (b[1] - a[1]) * t;
          sz += a[2] + (b[2] - a[2]) * t;
          count++;
        }
        cellVertex[x + cx * (y + cy * z)] = positions.length / 3;
        positions.push(
          origin[0] + (x + sx / count) * voxel,
          origin[1] + (y + sy / count) * voxel,
          origin[2] + (z + sz / count) * voxel,
        );
      }
    }
  }

  const quads = [];
  const cell = (x, y, z) => cellVertex[x + cx * (y + cy * z)];
  const emit = (inside, a, b, c, d) => {
    if (inside) quads.push(a, b, c, d);
    else quads.push(a, d, c, b);
  };
  for (let z = 1; z < nz - 1; z++) {
    for (let y = 1; y < ny - 1; y++) {
      for (let x = 1; x < nx - 1; x++) {
        const i0 = x + nx * (y + ny * z);
        const inside = values[i0] < 0;
        // Edge along +x from (x, y, z): shared by cells (x, y-1..y, z-1..z).
        if (x < nx - 1 && inside !== values[i0 + 1] < 0) {
          emit(inside, cell(x, y - 1, z - 1), cell(x, y, z - 1), cell(x, y, z), cell(x, y - 1, z));
        }
        if (y < ny - 1 && inside !== values[i0 + nx] < 0) {
          emit(inside, cell(x - 1, y, z - 1), cell(x - 1, y, z), cell(x, y, z), cell(x, y, z - 1));
        }
        if (z < nz - 1 && inside !== values[i0 + nx * ny] < 0) {
          emit(inside, cell(x - 1, y - 1, z), cell(x, y - 1, z), cell(x, y, z), cell(x - 1, y, z));
        }
      }
    }
  }
  return { positions: Float32Array.from(positions), quads: Uint32Array.from(quads) };
}
