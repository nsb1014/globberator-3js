// Recipe tools for the agent loop. Every function is pure and deterministic:
// JSON in, JSON out, no hidden state, so an agent can chain them and diff
// the results.
//
//   searchParts   rank library specs for a term
//   describePart  the parts of a spec an agent needs to pick and fit a part
//   describeRecipe  uids, mounts, bones and clips of a recipe
//   newRecipe     a starter recipe from a template
//   applyOps      edit a recipe by uid with set/scale/add/remove ops
//   attachItem    mount a shape (part or limb) at u/theta/depth or a bind
//   surfacePoint  world point → spine mount (u, bind, theta, depth) and clay distance

import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { layout } from '../assemble.js';
import { BODY_GENERATORS, LIMB_GENERATORS, TIP_GENERATORS, PART_GENERATORS } from '../parts/index.js';
import { TEMPLATES } from './templates.js';
import { Spine, validateRecipe } from '../recipe.js';

const LIBRARY = path.resolve(import.meta.dirname, '../../library/parts');
let specCache = null;

export function loadSpecs(dir = LIBRARY) {
  if (specCache && dir === LIBRARY) return specCache;
  const specs = readdirSync(dir).filter((f) => f.endsWith('.json')).sort()
    .map((f) => JSON.parse(readFileSync(path.join(dir, f), 'utf8')));
  if (dir === LIBRARY) specCache = specs;
  return specs;
}

const GENERATED = () => new Set([
  ...Object.keys(BODY_GENERATORS), ...Object.keys(TIP_GENERATORS), ...Object.keys(PART_GENERATORS),
]);

export function generatorList() {
  return {
    body: Object.keys(BODY_GENERATORS).sort(),
    limb: Object.keys(LIMB_GENERATORS).sort(),
    tip: Object.keys(TIP_GENERATORS).sort(),
    part: Object.keys(PART_GENERATORS).sort(),
  };
}

const words = (s) => String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

/** Rank specs by term overlap. Id and search terms weigh most; ties break by id. */
export function searchParts(term, { category, host, limit = 15, specs = loadSpecs() } = {}) {
  const q = words(term);
  const gen = GENERATED();
  const fields = (s) => [
    [words(s.id), 5], [words(s.search_terms), 4], [words(s.summary), 2], [words(s.function), 2],
    [words(s.category), 1], [words(s.capability), 2], [words(s.attach?.host), 1], [words(s.purpose), 1],
  ];
  const hits = [];
  for (const s of specs) {
    if (category && s.category !== category) continue;
    if (host && s.attach?.host !== host) continue;
    let score = 0;
    for (const w of q) {
      for (const [ws, weight] of fields(s)) {
        if (ws.includes(w)) score += weight;
        else if (ws.some((x) => x.startsWith(w) || (w.length > 3 && x.includes(w)))) score += weight / 2;
      }
    }
    if (!q.length || score > 0) {
      hits.push({
        id: s.id, score, summary: s.summary, category: s.category, function: s.function,
        attach: s.attach?.kind ? `${s.attach.kind} on ${s.attach.host}` : null,
        generator: gen.has(s.id) ? 'implemented' : 'pending',
      });
    }
  }
  hits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  return { term, count: hits.length, results: hits.slice(0, limit) };
}

/** The fields of a spec that decide whether and how to use a part. */
export function describePart(id, { specs = loadSpecs() } = {}) {
  const s = specs.find((x) => x.id === id);
  if (!s) {
    const near = searchParts(id, { specs, limit: 5 }).results.map((r) => r.id);
    throw new Error(`no part "${id}". Closest ids: ${near.join(', ')}`);
  }
  const controls = Object.fromEntries(Object.entries(s.controls || {}).map(([k, c]) => [k, {
    min: c.min, max: c.max, default: c.default, changes: c.changes,
  }]));
  return {
    id: s.id,
    generator: GENERATED().has(s.id) ? 'implemented' : 'pending (build a local blockout with blob/chain, or add a generator)',
    summary: s.summary,
    purpose: s.purpose,
    category: s.category,
    function: s.function,
    construction: s.construction,
    attach: s.attach,
    controls,
    motion: s.motion || null,
    hinges: s.hinges || null,
    chain: s.chain || null,
    fit: s.fit,
    closest: s.closest,
    differs: s.differs,
    limits: s.limits,
    rest_pose: s.spec_card?.rest_pose || null,
    proportions: s.spec_card?.default_proportions || [],
  };
}

const r4 = (v) => Math.round(v * 1e4) / 1e4;
const r4v = (a) => a.map(r4);

/** Recipe overview: spine, every uid with its mount, bones, generators and clips. */
export function describeRecipe(recipe) {
  const lay = layout(recipe);
  const spine = lay.spine;
  const uFor = (bind) => {
    const a = spine.arcOf(bind[0]); const b = spine.arcOf(bind[1]);
    return r4((a + (b - a) * (bind[2] ?? 0)) / spine.length);
  };
  const items = [];
  for (const l of recipe.limbs || []) {
    items.push({
      uid: l.uid, kind: 'limb', role: l.role || null, mirror: l.mirror !== false,
      mount: l.mount, u: uFor(l.mount.bind), tip: l.tip?.part || null,
      bones: Object.values(lay.limbs).filter((e) => e.uid === l.uid).flatMap((e) => e.bones),
    });
  }
  for (const p of recipe.parts || []) {
    items.push({
      uid: p.uid, kind: 'part', part: p.part, on: p.on || null,
      mount: p.mount || null, u: p.mount ? uFor(p.mount.bind) : null,
      origin: lay.parts[p.uid] ? r4v(lay.parts[p.uid].origin) : null,
      bone: lay.parts[p.uid]?.bone || null,
    });
  }
  return {
    name: recipe.name,
    scale: recipe.scale || null,
    spine: recipe.spine.map((s) => ({ ...s, u: r4(spine.arcOf(s.id) / spine.length) })),
    rig: recipe.rig?.spine || [],
    body: recipe.body?.part || null,
    items,
    bones: lay.bones.map((b) => b.name),
    primitives: lay.primitives.length,
    clips: recipe.expectations?.clips || [],
    generators: generatorList(),
  };
}

export function newRecipe({ name = 'Creature', template = 'quadruped' } = {}) {
  const make = TEMPLATES[template];
  if (!make) throw new Error(`unknown template ${template}; have ${Object.keys(TEMPLATES).join(', ')}`);
  return make(name);
}

// --- ops -------------------------------------------------------------------

function findItem(recipe, uid) {
  for (const key of ['limbs', 'parts']) {
    const i = (recipe[key] || []).findIndex((x) => x.uid === uid);
    if (i >= 0) return { key, index: i, item: recipe[key][i] };
  }
  const s = (recipe.spine || []).findIndex((x) => x.id === uid);
  if (s >= 0) return { key: 'spine', index: s, item: recipe.spine[s] };
  throw new Error(`no limb, part or spine station with uid "${uid}"`);
}

function splitPath(p) {
  return String(p).split('.').filter(Boolean).map((k) => (/^\d+$/.test(k) ? Number(k) : k));
}

function getAt(obj, keys) {
  return keys.reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

function setAt(obj, keys, value) {
  let o = obj;
  keys.slice(0, -1).forEach((k, i) => {
    if (o[k] == null) o[k] = typeof keys[i + 1] === 'number' ? [] : {};
    o = o[k];
  });
  o[keys[keys.length - 1]] = value;
}

/**
 * Apply ops in order to a copy of the recipe. Ops:
 *   { "op": "set",    "uid": "fore", "path": "mount.theta", "value": -30 }
 *   { "op": "set",    "path": "scale.meters", "value": 0.4 }          (no uid: recipe root)
 *   { "op": "scale",  "uid": "fore", "path": "radii", "factor": 1.1 }  (number or array of numbers)
 *   { "op": "add",    "to": "parts" | "limbs" | "spine", "item": {...}, "index"?: n }
 *   { "op": "remove", "uid": "eye" }
 *   { "op": "rename", "uid": "eye", "to": "eyes" }                    (updates `on` references)
 * The result is validated and laid out; any error rejects the whole batch.
 */
export function applyOps(recipe, ops) {
  const next = structuredClone(recipe);
  const changes = [];
  for (const [n, op] of ops.entries()) {
    const where = `op ${n} (${op.op})`;
    try {
      if (op.op === 'set' || op.op === 'scale') {
        const target = op.uid ? findItem(next, op.uid).item : next;
        const keys = splitPath(op.path);
        const before = getAt(target, keys);
        let value = op.value;
        if (op.op === 'scale') {
          const f = op.factor;
          // Rounded to 10 significant digits so repeated edits stay readable in diffs.
          const mul = (v) => Number((v * f).toPrecision(10));
          if (typeof before === 'number') value = mul(before);
          else if (Array.isArray(before)) value = JSON.parse(JSON.stringify(before), (_, v) => (typeof v === 'number' ? mul(v) : v));
          else throw new Error(`${op.path} is not numeric`);
        }
        setAt(target, keys, value);
        changes.push({ op: op.op, uid: op.uid || null, path: op.path, before: before ?? null, after: value });
      } else if (op.op === 'add') {
        const key = op.to;
        if (!['parts', 'limbs', 'spine'].includes(key)) throw new Error('add needs "to": parts, limbs or spine');
        next[key] = next[key] || [];
        const at = op.index ?? next[key].length;
        next[key].splice(at, 0, structuredClone(op.item));
        changes.push({ op: 'add', to: key, uid: op.item.uid || op.item.id, index: at });
      } else if (op.op === 'remove') {
        const { key, index } = findItem(next, op.uid);
        const dependents = (next.parts || []).filter((p) => p.on === op.uid).map((p) => p.uid);
        if (dependents.length) throw new Error(`parts ${dependents.join(', ')} are mounted on ${op.uid}; remove or move them first`);
        next[key].splice(index, 1);
        changes.push({ op: 'remove', uid: op.uid });
      } else if (op.op === 'rename') {
        const { item } = findItem(next, op.uid);
        if (item.uid === undefined) throw new Error('rename applies to limbs and parts');
        item.uid = op.to;
        for (const p of next.parts || []) if (p.on === op.uid) p.on = op.to;
        changes.push({ op: 'rename', uid: op.uid, to: op.to });
      } else {
        throw new Error(`unknown op "${op.op}"`);
      }
    } catch (error) {
      throw new Error(`${where}: ${error.message}`);
    }
  }
  validateRecipe(next);
  layout(next); // throws on unknown generators, bad mounts or bone clashes
  return { recipe: next, changes };
}

/** Spine bind [a, b, t] for arc fraction u ∈ [0, 1] (rear → front). */
export function bindForU(recipe, u) {
  const spine = new Spine(recipe.spine);
  const s = Math.max(0, Math.min(1, u)) * spine.length;
  let i = 0;
  while (i < spine.arc.length - 2 && spine.arc[i + 1] < s) i++;
  const a = spine.arc[i]; const b = spine.arc[i + 1];
  return [spine.stations[i].id, spine.stations[i + 1].id, r4(b > a ? (s - a) / (b - a) : 0)];
}

/**
 * Mount a shape. A shape with `segments` is a limb; one with `part` is a
 * part; with `onLimb` a tip part becomes that limb's `tip`.
 *   where: { u, theta, depth } | { bind, theta, depth } | { on: partUid } | { onLimb: limbUid }
 */
export function attachItem(recipe, shape, where = {}) {
  const item = structuredClone(shape);
  if (where.uid) item.uid = where.uid;
  if (where.onLimb) {
    const next = structuredClone(recipe);
    const limb = (next.limbs || []).find((l) => l.uid === where.onLimb);
    if (!limb) throw new Error(`no limb ${where.onLimb}`);
    if (!item.part) throw new Error('a limb tip needs a "part"');
    limb.tip = { part: item.part, params: item.params || {}, forward: item.forward || [0, 0, 1], up: item.up || [0, 1, 0] };
    validateRecipe(next);
    layout(next);
    return { recipe: next, change: { op: 'attach', tip: item.part, on: where.onLimb } };
  }
  if (!item.uid) throw new Error('shape needs a uid (or pass --uid)');
  const isLimb = Array.isArray(item.segments);
  if (where.on) {
    if (isLimb) throw new Error('limbs mount on the spine, not on parts');
    item.on = where.on;
    delete item.mount;
  } else if (where.bind || where.u !== undefined || where.theta !== undefined || where.depth !== undefined) {
    const prev = item.mount || {};
    item.mount = {
      bind: where.bind || (where.u !== undefined ? bindForU(recipe, where.u) : prev.bind),
      theta: where.theta ?? prev.theta ?? 0,
      depth: where.depth ?? prev.depth ?? 1,
    };
    if (!item.mount.bind) throw new Error('give --u or --bind');
    delete item.on;
  }
  const key = isLimb ? 'limbs' : 'parts';
  const exists = (recipe[key] || []).some((x) => x.uid === item.uid);
  // Replacing in place keeps the uid, so parts mounted on it keep their host.
  if (exists) {
    const next = structuredClone(recipe);
    const i = next[key].findIndex((x) => x.uid === item.uid);
    next[key][i] = item;
    validateRecipe(next);
    layout(next);
    return { recipe: next, change: { op: 'replace', uid: item.uid, mount: item.mount || null, on: item.on || null } };
  }
  const ops = [{ op: 'add', to: key, item }];
  const { recipe: next } = applyOps(recipe, ops);
  return { recipe: next, change: { op: 'attach', uid: item.uid, mount: item.mount || null, on: item.on || null } };
}

/**
 * Where is a world point (creature units) relative to the spine and clay?
 * Returns the mount that reaches it (u, bind, theta, depth; side), and the
 * signed distance to the nearest clay primitive with its owner.
 */
export function surfacePoint(recipe, [x, y, z]) {
  const lay = layout(recipe);
  const spine = lay.spine;
  // Find the cross-section whose plane holds the point: g(t) = (p - c(t)) · tangent(t) = 0,
  // so mountPoint(bind, theta, depth) lands back on the point exactly.
  const P = [x, y, z];
  const g = (bind) => {
    const f = spine.frameAt(bind);
    return (P[0] - f.center[0]) * f.tangent[0] + (P[1] - f.center[1]) * f.tangent[1] + (P[2] - f.center[2]) * f.tangent[2];
  };
  let bind = null; let bestDist = Infinity;
  const st = spine.stations;
  for (let i = 0; i < st.length - 1; i++) {
    const at = (t) => [st[i].id, st[i + 1].id, t];
    const N = 24;
    for (let k = 0; k < N; k++) {
      let lo = k / N; let hi = (k + 1) / N;
      let glo = g(at(lo)); const ghi = g(at(hi));
      if (glo * ghi > 0) continue;
      for (let it = 0; it < 40; it++) {
        const mid = (lo + hi) / 2; const gm = g(at(mid));
        if (glo * gm <= 0) hi = mid; else { lo = mid; glo = gm; }
      }
      const t = (lo + hi) / 2;
      const c = spine.frameAt(at(t)).center;
      const dist = Math.hypot(P[0] - c[0], P[1] - c[1], P[2] - c[2]);
      if (dist < bestDist) { bestDist = dist; bind = at(t); }
    }
  }
  if (!bind) bind = bindForU(recipe, spine.project(x, y, z) / spine.length); // beyond either end
  const f = spine.frameAt(bind);
  const u = (spine.arcOf(bind[0]) + (spine.arcOf(bind[1]) - spine.arcOf(bind[0])) * bind[2]) / spine.length;
  bind = [bind[0], bind[1], Math.round(bind[2] * 1e6) / 1e6];
  const d = [x - f.center[0], y - f.center[1], z - f.center[2]];
  const side = x < 0 ? -1 : 1;
  const lat = (d[0] * f.lateral[0]) * side / f.w;
  const up = (d[0] * f.up[0] + d[1] * f.up[1] + d[2] * f.up[2]) / f.h;
  const theta = Math.atan2(up, lat) * 180 / Math.PI;
  const depth = Math.hypot(lat, up);
  let best = { distance: Infinity, tag: null, bone: null };
  for (const p of lay.primitives) {
    const v = p.sdf(x, y, z);
    if (v < best.distance) best = { distance: v, tag: p.tag || null, bone: p.bone || null };
  }
  return {
    point: [x, y, z],
    u: r4(u),
    mount: { bind, theta: Math.round(theta * 1e4) / 1e4, depth: Math.round(depth * 1e6) / 1e6 },
    side: side > 0 ? 'left (+X)' : 'right (-X, mirror of the left mount)',
    trunkBone: lay.trunk.boneAt(spine.project(x, y, z)),
    clay: { distance: r4(best.distance), inside: best.distance < 0, nearest: best.tag, bone: best.bone },
    note: 'Coordinates are creature units before the ground shift (recipe space).',
  };
}
