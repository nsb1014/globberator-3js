// Recipe → rest-pose skinned clay mesh.
//
//  1. Lay out the skeleton from the spine and every limb/part mount.
//  2. Ask each part generator for clay primitives (and direct meshes for
//     features thinner than a voxel, such as ear blades).
//  3. Smooth-union all primitives into one field and mesh its zero set.
//  4. Skin each clay vertex by the primitives that lie closest to it: a
//     primitive's influence falls off exponentially with its distance beyond
//     the nearest one, so weights blend exactly where the clay blends.
//  5. Drop the asset so its lowest point rests on y = 0.

import * as THREE from 'three';
import { Spine, validateRecipe, vec } from './recipe.js';
import { createGrid, sampleField, primitiveBounds } from './sdf/field.js';
import { meshField } from './sdf/meshing.js';
import {
  BODY_GENERATORS, LIMB_GENERATORS, TIP_GENERATORS, PART_GENERATORS, generatorFor,
} from './parts/index.js';

export const CLAY_TONE = 0.55;
const MAX_INFLUENCES = 4;

function sides(item) {
  return item.mirror === false ? [{ side: 1, suffix: '' }] : [{ side: 1, suffix: '_L' }, { side: -1, suffix: '_R' }];
}

/** Lay out the trunk bones and return a weight function for trunk surfaces. */
function spineRig(spine, rig) {
  const chain = rig?.spine?.length ? rig.spine : [
    { name: 'pelvis', station: spine.stations[0].id },
    { name: 'chest', station: spine.stations[Math.floor(spine.stations.length / 2)].id },
    { name: 'head', station: spine.stations[spine.stations.length - 1].id },
  ];
  const bones = [{ name: 'root', parent: null, position: [0, 0, 0] }];
  let parent = 'root';
  const arcs = [];
  for (const { name, station } of chain) {
    const st = spine.stations[spine.station(station)];
    bones.push({ name, parent, position: [0, st.y, st.z] });
    arcs.push(spine.arcOf(station));
    parent = name;
  }
  const names = chain.map((c) => c.name);
  // Hat functions centred on each bone's segment midpoint; the last bone
  // (normally the head) owns everything past its station.
  const mids = arcs.map((a, i) => (i < arcs.length - 1 ? (a + arcs[i + 1]) / 2 : a + 1e-3));
  const weights = (x, y, z) => {
    const s = spine.project(x, y, z);
    if (s <= mids[0]) return [[names[0], 1]];
    for (let i = 0; i < mids.length - 1; i++) {
      if (s <= mids[i + 1]) {
        const t = (s - mids[i]) / (mids[i + 1] - mids[i]);
        return [[names[i], 1 - t], [names[i + 1], t]];
      }
    }
    return [[names[names.length - 1], 1]];
  };
  /** The trunk bone that owns a given arc-length position. */
  const boneAt = (s) => {
    let k = 0;
    for (let i = 0; i < arcs.length; i++) if (s >= arcs[i] - 1e-9) k = i;
    return names[k];
  };
  return { bones, weights, boneAt, names };
}

function srgbToLinear(c) {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Layout only: bones, primitives, direct meshes and contacts. Cheap. */
export function layout(recipe) {
  validateRecipe(recipe);
  const spine = new Spine(recipe.spine);
  const trunk = spineRig(spine, recipe.rig);
  const bones = [...trunk.bones];
  const primitives = [];
  const meshes = [];
  const contacts = {};
  const limbs = {};
  const parts = {};

  if (recipe.body) {
    const gen = generatorFor(BODY_GENERATORS, recipe.body.part, 'body');
    const out = gen({ spine, spineWeights: trunk.weights }, recipe.body.params || {});
    primitives.push(...out.primitives);
  }

  for (const limb of recipe.limbs || []) {
    const gen = generatorFor(LIMB_GENERATORS, limb.generator || 'chain', 'limb');
    for (const { side, suffix } of sides(limb)) {
      const { point } = spine.mountPoint(limb.mount, side);
      const parentBone = trunk.boneAt(spine.project(...point));
      const out = gen({ side, suffix, origin: point, parentBone }, limb);
      bones.push(...out.bones);
      primitives.push(...out.primitives);
      const entry = { uid: limb.uid, side, suffix, joints: out.joints, bones: out.bones.map((b) => b.name), parentBone };
      if (limb.tip) {
        const tipGen = generatorFor(TIP_GENERATORS, limb.tip.part, 'tip');
        const tip = tipGen({
          side, suffix, origin: out.joints[out.joints.length - 1], bone: out.terminalBone,
          forward: limb.tip.forward, up: limb.tip.up, scale: limb.scale,
        }, limb.tip.params || {});
        primitives.push(...(tip.primitives || []));
        meshes.push(...(tip.meshes || []));
        entry.contacts = tip.contacts || {};
        for (const [k, p] of Object.entries(entry.contacts)) contacts[`${limb.uid}${suffix}.${k}`] = p;
      }
      limbs[`${limb.uid}${suffix}`] = entry;
    }
  }

  for (const part of recipe.parts || []) {
    const gen = generatorFor(PART_GENERATORS, part.part, 'part');
    for (const { side, suffix } of part.on ? sides(part) : [{ side: 1, suffix: '' }]) {
      let origin;
      let bone;
      let host = null;
      if (part.on) {
        host = parts[part.on];
        if (!host) throw new Error(`part ${part.uid} is mounted on unknown part ${part.on}`);
        origin = host.origin;
        bone = host.bone;
      } else {
        origin = spine.mountPoint(part.mount, 1).point;
        if (part.offset) origin = vec.add(origin, part.offset);
        bone = part.bone || trunk.boneAt(spine.project(...origin));
      }
      // Signed distance to everything already placed except the host's own
      // surfaces, for parts that drape over the body (ears, flaps).
      const others = primitives.filter((p) => p.bone !== bone);
      const clearance = (x, y, z) => {
        let d = Infinity;
        for (const p of others) {
          const b = p.bounds;
          if (x < b.min[0] || y < b.min[1] || z < b.min[2] || x > b.max[0] || y > b.max[1] || z > b.max[2]) continue;
          d = Math.min(d, p.sdf(x, y, z));
        }
        return d;
      };
      const out = gen({ uid: part.uid, side, suffix, origin, bone, host, spine, clearance }, part.params || {});
      bones.push(...(out.bones || []));
      primitives.push(...(out.primitives || []));
      meshes.push(...(out.meshes || []));
      parts[part.uid] = { uid: part.uid, origin, bone, size: part.params?.size ?? 1, pitch: out.pitch ?? 0 };
    }
  }

  const names = new Set();
  for (const b of bones) {
    if (names.has(b.name)) throw new Error(`duplicate bone ${b.name}`);
    if (b.parent && !names.has(b.parent)) throw new Error(`bone ${b.name} has unknown parent ${b.parent}`);
    names.add(b.name);
  }
  return { spine, trunk, bones, primitives, meshes, contacts, limbs, parts };
}

/** Per-vertex bone weights and tone for clay vertices. */
function skinClay(positions, primitives, boneIndex, falloff, toneFalloff) {
  const n = positions.length / 3;
  const skinIndex = new Uint16Array(n * 4);
  const skinWeight = new Float32Array(n * 4);
  const tones = new Float32Array(n);
  const reach = 8 * falloff;
  const boxes = primitives.map((p) => [
    p.bounds.min[0] - reach, p.bounds.min[1] - reach, p.bounds.min[2] - reach,
    p.bounds.max[0] + reach, p.bounds.max[1] + reach, p.bounds.max[2] + reach,
  ]);
  const d = new Float64Array(primitives.length);
  const acc = new Map();
  for (let v = 0; v < n; v++) {
    const x = positions[3 * v]; const y = positions[3 * v + 1]; const z = positions[3 * v + 2];
    let dmin = Infinity;
    for (let i = 0; i < primitives.length; i++) {
      const b = boxes[i];
      if (x < b[0] || y < b[1] || z < b[2] || x > b[3] || y > b[4] || z > b[5]) { d[i] = Infinity; continue; }
      d[i] = primitives[i].sdf(x, y, z);
      if (d[i] < dmin) dmin = d[i];
    }
    acc.clear();
    let toneSum = 0; let toneW = 0;
    for (let i = 0; i < primitives.length; i++) {
      if (d[i] === Infinity) continue;
      const excess = d[i] - dmin;
      const p = primitives[i];
      const tw = Math.exp(-excess / toneFalloff);
      toneSum += tw * (p.tone ?? CLAY_TONE);
      toneW += tw;
      const w = Math.exp(-excess / falloff);
      if (w < 1e-4) continue;
      const parts = p.bones ? p.bones(x, y, z) : [[p.bone, 1]];
      for (const [name, pw] of parts) acc.set(name, (acc.get(name) || 0) + w * pw);
    }
    tones[v] = toneW > 0 ? toneSum / toneW : CLAY_TONE;
    writeInfluences(v, acc, boneIndex, skinIndex, skinWeight);
  }
  return { skinIndex, skinWeight, tones };
}

function writeInfluences(v, acc, boneIndex, skinIndex, skinWeight) {
  const top = [...acc.entries()].filter(([, w]) => w > 0).sort((a, b) => b[1] - a[1]).slice(0, MAX_INFLUENCES);
  const total = top.reduce((s, [, w]) => s + w, 0) || 1;
  top.forEach(([name, w], k) => {
    const index = boneIndex.get(name);
    if (index === undefined) throw new Error(`weight on unknown bone ${name}`);
    skinIndex[4 * v + k] = index;
    skinWeight[4 * v + k] = w / total;
  });
}

/**
 * Build the clay asset.
 * @param {object} recipe a globberator3js.recipe
 * @param {object} [options] { voxel, smoothing, falloff, onProgress }
 * @returns {{ mesh: THREE.SkinnedMesh, skeleton: THREE.Skeleton, bones: Map<string, THREE.Bone>,
 *            root: THREE.Bone, layout: object, report: object }}
 */
export function assemble(recipe, options = {}) {
  const t0 = performance.now();
  const progress = options.onProgress || (() => {});
  const clay = recipe.clay || {};
  const voxel = options.voxel ?? clay.voxel ?? 0.008;
  const smoothing = options.smoothing ?? clay.smoothing ?? 3;
  const falloff = options.falloff ?? clay.weightFalloff ?? 0.012;

  progress('layout');
  const lay = layout(recipe);
  const boneIndex = new Map(lay.bones.map((b, i) => [b.name, i]));

  progress('field');
  const grid = createGrid(primitiveBounds(lay.primitives, voxel), voxel);
  sampleField(grid, lay.primitives);
  const t1 = performance.now();

  progress('mesh');
  const clayMesh = meshField(grid, { smoothing });
  const t2 = performance.now();

  progress('skin');
  // Tone uses a much tighter falloff than weights so dark features keep a crisp edge.
  const skin = skinClay(clayMesh.positions, lay.primitives, boneIndex, falloff, voxel * 0.2);

  // Merge clay with direct meshes.
  const pieces = [{ positions: clayMesh.positions, indices: clayMesh.indices, ...skin }];
  for (const m of lay.meshes) {
    const n = m.positions.length / 3;
    const skinIndex = new Uint16Array(n * 4);
    const skinWeight = new Float32Array(n * 4);
    const acc = new Map();
    for (let v = 0; v < n; v++) {
      acc.clear();
      for (const [name, w] of m.weights[v]) acc.set(name, (acc.get(name) || 0) + w);
      writeInfluences(v, acc, boneIndex, skinIndex, skinWeight);
    }
    pieces.push({ positions: m.positions, indices: m.indices, skinIndex, skinWeight, tones: new Float32Array(n).fill(m.tone ?? CLAY_TONE) });
  }
  const total = pieces.reduce((s, p) => s + p.positions.length / 3, 0);
  const positions = new Float32Array(total * 3);
  const colors = new Float32Array(total * 3);
  const skinIndex = new Uint16Array(total * 4);
  const skinWeight = new Float32Array(total * 4);
  const indices = new Uint32Array(pieces.reduce((s, p) => s + p.indices.length, 0));
  let vo = 0; let io = 0;
  for (const p of pieces) {
    const n = p.positions.length / 3;
    positions.set(p.positions, vo * 3);
    skinIndex.set(p.skinIndex, vo * 4);
    skinWeight.set(p.skinWeight, vo * 4);
    for (let v = 0; v < n; v++) {
      const c = srgbToLinear(p.tones[v]);
      colors[3 * (vo + v)] = c; colors[3 * (vo + v) + 1] = c; colors[3 * (vo + v) + 2] = c;
    }
    for (let i = 0; i < p.indices.length; i++) indices[io + i] = p.indices[i] + vo;
    vo += n; io += p.indices.length;
  }

  // Rest on the ground.
  let minY = Infinity;
  for (let v = 1; v < positions.length; v += 3) minY = Math.min(minY, positions[v]);
  const ground = -minY;
  for (let v = 1; v < positions.length; v += 3) positions[v] += ground;
  const lift = (p) => [p[0], p[1] + ground, p[2]];

  progress('rig');
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndex, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();

  // Bones carry no rest rotation: every bone frame is world-aligned at rest,
  // so a pose is a set of world-space rotations relative to the parent.
  const bones = new Map();
  const restWorld = new Map();
  for (const b of lay.bones) {
    const bone = new THREE.Bone();
    bone.name = b.name;
    const p = lift(b.position);
    restWorld.set(b.name, p);
    if (b.parent) {
      const q = restWorld.get(b.parent);
      bone.position.set(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      bones.get(b.parent).add(bone);
    } else {
      bone.position.set(p[0], p[1], p[2]);
    }
    bones.set(b.name, bone);
  }
  const root = bones.get('root');
  const material = new THREE.MeshStandardMaterial({ name: 'Globberator Clay', vertexColors: true, roughness: 0.85, metalness: 0 });
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.name = recipe.name || 'creature';
  mesh.add(root);
  mesh.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton([...bones.values()]);
  mesh.bind(skeleton);

  const contacts = Object.fromEntries(Object.entries(lay.contacts).map(([k, p]) => [k, lift(p)]));
  const box = geometry.boundingBox;
  const report = {
    name: recipe.name,
    voxel,
    grid: grid.dims,
    vertices: total,
    triangles: indices.length / 3,
    primitives: lay.primitives.length,
    bones: lay.bones.length,
    groundShift: ground,
    bounds: { min: box.min.toArray(), max: box.max.toArray() },
    timings: {
      field: Math.round(t1 - t0),
      mesh: Math.round(t2 - t1),
      total: Math.round(performance.now() - t0),
    },
  };
  progress('done');
  return { mesh, skeleton, bones, root, contacts, restWorld, layout: lay, report };
}
