// Recipe loading and the spine frame every part mounts to.
//
// Coordinates: creature units, Y up, +Z forward (the glTF front), +X to the
// creature's left. A spine station is { id, y, z, w, h } on the midline, with
// w and h the half-width and half-height of the trunk cross-section there.
// A mount is { bind: [stationA, stationB, t], theta, depth }: the point at t
// between two stations, pushed out from the axis toward angle theta around the
// cross-section (0 = left side, 90 = top, -90 = belly; on an upright spine -90
// faces forward) by `depth` of the local radius.

export const FORMAT = 'globberator3js.recipe';

const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const lerp = (a, b, t) => a + (b - a) * t;
const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const vec = { add, sub, scale, norm, cross, dot, lerp };

export function validateRecipe(recipe) {
  if (!recipe || recipe.format !== FORMAT) throw new Error(`expected a ${FORMAT} recipe`);
  if (!Array.isArray(recipe.spine) || recipe.spine.length < 2) throw new Error('recipe needs at least two spine stations');
  const ids = new Set();
  for (const s of recipe.spine) {
    if (ids.has(s.id)) throw new Error(`duplicate spine station ${s.id}`);
    ids.add(s.id);
  }
  const uids = new Set();
  for (const item of [...(recipe.limbs || []), ...(recipe.parts || [])]) {
    if (!item.uid) throw new Error('every limb and part needs a uid');
    if (uids.has(item.uid)) throw new Error(`duplicate uid ${item.uid}`);
    uids.add(item.uid);
  }
  return recipe;
}

export class Spine {
  constructor(stations) {
    this.stations = stations.map((s) => ({ ...s, p: [0, s.y, s.z] }));
    this.index = new Map(this.stations.map((s, i) => [s.id, i]));
    // Cumulative arc length for projection.
    this.arc = [0];
    for (let i = 1; i < this.stations.length; i++) {
      const d = Math.hypot(...sub(this.stations[i].p, this.stations[i - 1].p));
      this.arc.push(this.arc[i - 1] + d);
    }
  }

  get length() { return this.arc[this.arc.length - 1]; }

  station(id) {
    if (id === '@front') return this.stations.length - 1;
    if (id === '@rear') return 0;
    const i = this.index.get(id);
    if (i === undefined) throw new Error(`unknown spine station ${id}`);
    return i;
  }

  /** Tangent (rear → front) at station index i, central difference. */
  tangent(i) {
    const s = this.stations;
    const a = s[Math.max(0, i - 1)].p;
    const b = s[Math.min(s.length - 1, i + 1)].p;
    return norm(sub(b, a));
  }

  /** Interpolated frame between two stations. */
  frameAt(bind) {
    const [ia, ib] = [this.station(bind[0]), this.station(bind[1])];
    const t = bind[2] ?? 0;
    const A = this.stations[ia];
    const B = this.stations[ib];
    const center = [0, lerp(A.y, B.y, t), lerp(A.z, B.z, t)];
    const ta = this.tangent(ia);
    const tb = this.tangent(ib);
    const tangent = norm([0, lerp(ta[1], tb[1], t), lerp(ta[2], tb[2], t)]);
    const lateral = [1, 0, 0];
    const up = norm(cross(tangent, lateral));
    return { center, tangent, lateral, up, w: lerp(A.w, B.w, t), h: lerp(A.h, B.h, t) };
  }

  /** World point of a mount. `side` is +1 for the left, -1 for the mirrored right. */
  mountPoint(mount, side = 1) {
    const f = this.frameAt(mount.bind);
    const theta = ((mount.theta ?? 0) * Math.PI) / 180;
    const depth = mount.depth ?? 0;
    const off = add(scale(f.lateral, Math.cos(theta) * f.w * depth * side), scale(f.up, Math.sin(theta) * f.h * depth));
    return { point: add(f.center, off), frame: f };
  }

  /** Arc-length parameter of the closest point on the spine polyline. */
  project(x, y, z) {
    let best = Infinity;
    let bestS = 0;
    const s = this.stations;
    for (let i = 0; i < s.length - 1; i++) {
      const a = s[i].p;
      const b = s[i + 1].p;
      const ab = sub(b, a);
      const l2 = dot(ab, ab);
      let t = l2 > 0 ? dot([x - a[0], y - a[1], z - a[2]], ab) / l2 : 0;
      t = Math.max(0, Math.min(1, t));
      const q = add(a, scale(ab, t));
      const d = Math.hypot(x - q[0], y - q[1], z - q[2]);
      if (d < best) {
        best = d;
        bestS = this.arc[i] + t * (this.arc[i + 1] - this.arc[i]);
      }
    }
    return bestS;
  }

  arcOf(id) { return this.arc[this.station(id)]; }
}
