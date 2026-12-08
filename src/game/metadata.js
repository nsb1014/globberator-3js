// Engine-facing metadata for a built creature: real-world scale, root
// motion, sockets and collision shapes.
//
// Recipes are authored in creature units (Y up, +Z forward, +X left). The
// game export converts to metres (glTF's unit) from a measured landmark,
// so a beagle declared 0.37 m at the withers imports at true size.

import * as THREE from 'three';

/**
 * Measure a landmark height in creature units on the rest mesh.
 *   withers: top of the trunk above the foreleg mount
 *   height:  top of the whole mesh
 *   length:  nose-to-tail extent along Z
 */
export function measure(asset, what, recipe = {}) {
  const pos = asset.mesh.geometry.attributes.position.array;
  if (what === 'height') return asset.mesh.geometry.boundingBox.max.y;
  if (what === 'length') {
    const b = asset.mesh.geometry.boundingBox;
    return b.max.z - b.min.z;
  }
  if (what === 'withers') {
    // Highest clay owned by the trunk: spine bones from the pelvis up to the
    // foreleg's parent (neck and head excluded).
    const spine = (recipe.rig?.spine || []).map((b) => b.name);
    const fore = (recipe.limbs || []).find((l) => l.role === 'foreleg');
    const parent = fore && Object.values(asset.layout.limbs).find((l) => l.uid === fore.uid)?.parentBone;
    const last = parent ? spine.indexOf(parent) : -1;
    if (last < 0) throw new Error('withers needs a foreleg mounted on the spine');
    const trunk = new Set(spine.slice(0, last + 1));
    const names = asset.skeleton.bones.map((b) => b.name);
    const si = asset.mesh.geometry.attributes.skinIndex.array;
    const sw = asset.mesh.geometry.attributes.skinWeight.array;
    let top = -Infinity;
    for (let v = 0; v < pos.length / 3; v++) {
      let b = si[4 * v]; let w = sw[4 * v];
      for (let k = 1; k < 4; k++) if (sw[4 * v + k] > w) { w = sw[4 * v + k]; b = si[4 * v + k]; }
      if (trunk.has(names[b])) top = Math.max(top, pos[3 * v + 1]);
    }
    return top;
  }
  throw new Error(`unknown measure ${what}`);
}

/**
 * Metres per creature unit from recipe.scale:
 *   { "metersPerUnit": 0.37 }  or  { "measure": "withers", "meters": 0.37 }
 */
export function resolveScale(asset, recipe, override) {
  const scale = override || recipe.scale;
  if (!scale) return { metersPerUnit: 1, source: 'unscaled (1 unit = 1 m)' };
  if (scale.metersPerUnit) return { metersPerUnit: scale.metersPerUnit, source: 'metersPerUnit' };
  const units = measure(asset, scale.measure || 'withers', recipe);
  return { metersPerUnit: scale.meters / units, source: `${scale.measure || 'withers'} = ${scale.meters} m`, measuredUnits: units };
}

/**
 * Scale an assembled creature and its clips in place by `s`.
 * Geometry, bone offsets, rest data and position tracks scale; rotations do not.
 */
export function scaleAsset(asset, clips, s) {
  if (s === 1) return;
  const g = asset.mesh.geometry;
  const pos = g.attributes.position.array;
  for (let i = 0; i < pos.length; i++) pos[i] *= s;
  g.attributes.position.needsUpdate = true;
  g.computeBoundingBox();
  g.computeBoundingSphere();
  for (const bone of asset.bones.values()) bone.position.multiplyScalar(s);
  for (const [k, p] of asset.restWorld) asset.restWorld.set(k, p.map((v) => v * s));
  for (const k of Object.keys(asset.contacts)) asset.contacts[k] = asset.contacts[k].map((v) => v * s);
  asset.mesh.updateMatrixWorld(true);
  asset.skeleton.calculateInverses();
  for (const clip of clips) {
    for (const track of clip.tracks) {
      if (track.name.endsWith('.position')) for (let i = 0; i < track.values.length; i++) track.values[i] *= s;
    }
  }
  asset.metersPerUnit = s;
}

/**
 * Root-motion variant of an in-place locomotion clip: the root joint
 * travels forward (+Z) at the clip's speed, so planted feet stay fixed in
 * the world. Engines extract this as root motion.
 */
export function withRootMotion(clip, speed, rootName = 'root') {
  const out = clip.clone();
  const times = Float32Array.from([0, clip.duration]);
  const values = Float32Array.from([0, 0, 0, 0, 0, speed * clip.duration]);
  out.tracks = out.tracks.filter((t) => t.name !== `${rootName}.position`);
  out.tracks.push(new THREE.VectorKeyframeTrack(`${rootName}.position`, times, values));
  return out;
}

const SIDE = { _L: 'L', _R: 'R' };

/**
 * Socket joints: zero-weight bones appended to the skeleton so engines
 * import them as attach points (Unreal sockets, Unity transforms, Godot
 * BoneAttachment). Defaults: head, mouth (from the nose feature), a sole
 * socket per paw and the tail tip. recipe.sockets adds or overrides:
 *   [{ "name": "mouth", "bone": "head", "at": [x, y, z] }]   (creature units, rest pose)
 * Call after scaleAsset; `at` is converted with asset.metersPerUnit.
 */
export function addSockets(asset, recipe) {
  const s = asset.metersPerUnit || 1;
  const spine = (recipe.rig?.spine || []).map((b) => b.name);
  const head = spine[spine.length - 1];
  const wanted = new Map();
  const restOf = (name) => asset.restWorld.get(name);
  if (head && asset.bones.has(head)) wanted.set('socket_head', { bone: head, at: restOf(head) });
  const nose = asset.layout.primitives.find((p) => p.tag === 'nose');
  if (nose && head) {
    const g = asset.report.groundShift;
    // Mouth sits below and behind the nose tip.
    const c = nose.center; const r = nose.radii;
    wanted.set('socket_mouth', { bone: head, at: [c[0] * s, (c[1] + g - r[1] * 2.2) * s, (c[2] - r[2] * 0.8) * s] });
  }
  for (const [key, limb] of Object.entries(asset.layout.limbs)) {
    const role = (recipe.limbs || []).find((l) => l.uid === limb.uid)?.role;
    const last = limb.bones[limb.bones.length - 1];
    if (role === 'foreleg' || role === 'hindleg') {
      const heel = asset.contacts[`${key}.heel`]; const toe = asset.contacts[`${key}.toe`];
      const at = heel && toe ? heel.map((v, i) => (v + toe[i]) / 2) : restOf(last);
      wanted.set(`socket_${key}`, { bone: last, at: [at[0], 0, at[2]] });
    } else if (role === 'tail') {
      wanted.set('socket_tail_tip', { bone: last, at: restOf(last) });
    }
  }
  for (const sk of recipe.sockets || []) {
    const name = sk.name.startsWith('socket_') ? sk.name : `socket_${sk.name}`;
    wanted.set(name, { bone: sk.bone, at: sk.at.map((v, i) => (i === 1 ? v + asset.report.groundShift : v) * s) });
  }

  const sockets = [];
  for (const [name, { bone, at }] of wanted) {
    const parent = asset.bones.get(bone);
    if (!parent) throw new Error(`socket ${name}: no bone ${bone}`);
    const pr = restOf(bone);
    const joint = new THREE.Bone();
    joint.name = name;
    joint.position.set(at[0] - pr[0], at[1] - pr[1], at[2] - pr[2]);
    parent.add(joint);
    asset.bones.set(name, joint);
    asset.restWorld.set(name, at);
    sockets.push({ name, bone, position: at.map((v) => Math.round(v * 1e5) / 1e5) });
  }
  // Rebuild the skeleton with sockets appended so existing skin indices stay valid.
  asset.mesh.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton([...asset.skeleton.bones, ...sockets.map((k) => asset.bones.get(k.name))]);
  asset.mesh.bind(skeleton, asset.mesh.bindMatrix);
  asset.skeleton = skeleton;
  return sockets;
}

/**
 * Collision shapes in metres from the rest mesh:
 *   body: horizontal capsule (axis Z) around trunk, neck and head clay
 *   controller: upright capsule for character controllers
 *   bounds: rest-pose AABB
 */
export function collisionShapes(asset, recipe) {
  const g = asset.mesh.geometry;
  const pos = g.attributes.position.array;
  const si = g.attributes.skinIndex.array;
  const sw = g.attributes.skinWeight.array;
  const trunkNames = new Set((recipe.rig?.spine || []).map((b) => b.name));
  const trunkIdx = new Set(asset.skeleton.bones.map((b, i) => (trunkNames.has(b.name) ? i : -1)).filter((i) => i >= 0));
  const min = [Infinity, Infinity, Infinity]; const max = [-Infinity, -Infinity, -Infinity];
  for (let v = 0; v < pos.length / 3; v++) {
    let best = 0; let w = -1;
    for (let k = 0; k < 4; k++) if (sw[4 * v + k] > w) { w = sw[4 * v + k]; best = si[4 * v + k]; }
    if (!trunkIdx.has(best)) continue;
    for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], pos[3 * v + k]); max[k] = Math.max(max[k], pos[3 * v + k]); }
  }
  const r3 = (a) => a.map((v) => Math.round(v * 1e4) / 1e4);
  const r = (v) => Math.round(v * 1e4) / 1e4;
  const center = min.map((v, i) => (v + max[i]) / 2);
  const radius = Math.max(max[0] - min[0], max[1] - min[1]) / 2;
  const length = max[2] - min[2];
  const box = g.boundingBox;
  const size = box.getSize(new THREE.Vector3());
  const ctrlRadius = Math.min(size.x, size.z) / 2;
  return {
    body: { type: 'capsule', axis: 'z', center: r3(center), radius: r(radius), height: r(Math.max(length, 2 * radius)), halfSegment: r(Math.max(0, length / 2 - radius)) },
    controller: { type: 'capsule', axis: 'y', center: r3([0, Math.max(size.y, 2 * ctrlRadius) / 2, (box.min.z + box.max.z) / 2]), radius: r(ctrlRadius), height: r(Math.max(size.y, 2 * ctrlRadius)) },
    bounds: { min: r3(box.min.toArray()), max: r3(box.max.toArray()) },
  };
}

/** Bone naming rule: lower snake case, sides as _L / _R suffixes, every side bone mirrored. */
export function checkBoneNames(names) {
  const issues = [];
  const set = new Set(names);
  for (const n of names) {
    if (!/^[a-z][a-z0-9_]*$/.test(n.replace(/_[LR]$/, ''))) issues.push(`${n}: not lower snake case`);
    const m = /_(L|R)$/.exec(n);
    if (m) {
      const twin = n.slice(0, -1) + (m[1] === 'L' ? 'R' : 'L');
      if (!set.has(twin)) issues.push(`${n}: no mirrored ${twin}`);
    }
    if (/_(L|R)_/.test(n)) issues.push(`${n}: side marker must be the suffix`);
  }
  return issues;
}

export { SIDE };
