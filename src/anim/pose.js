// Posing helpers over an assembled creature. Bones carry no rest rotation, so
// a bone's world rotation is the product of local rotations from the root,
// and the rest frame of every bone is the world frame.

import * as THREE from 'three';

const X = new THREE.Vector3(1, 0, 0);

export class Poser {
  constructor(asset) {
    this.asset = asset;
    this.bones = asset.bones;
    this.root = asset.root;
    this.restLocal = new Map([...this.bones].map(([n, b]) => [n, b.position.clone()]));
    this.rest = asset.restWorld; // name -> [x, y, z]
    this._q = new THREE.Quaternion();
    this._v = new THREE.Vector3();
  }

  reset() {
    for (const [name, bone] of this.bones) {
      bone.quaternion.identity();
      bone.position.copy(this.restLocal.get(name));
    }
    this.update();
  }

  update() { this.root.updateMatrixWorld(true); }

  restPos(name) { return new THREE.Vector3(...this.rest.get(name)); }

  worldPos(name, out = new THREE.Vector3()) {
    return this.bones.get(name).getWorldPosition(out);
  }

  worldQuat(name, out = new THREE.Quaternion()) {
    return this.bones.get(name).getWorldQuaternion(out);
  }

  /** Local rotation from Euler angles in degrees (XYZ order: pitch, yaw, roll). */
  rotate(name, pitch = 0, yaw = 0, roll = 0) {
    const d = THREE.MathUtils.DEG2RAD;
    this.bones.get(name).quaternion.setFromEuler(new THREE.Euler(pitch * d, yaw * d, roll * d, 'XYZ'));
  }

  /** Multiply an extra local rotation (axis in the bone's local frame). */
  turn(name, axis, degrees) {
    this._q.setFromAxisAngle(axis, degrees * THREE.MathUtils.DEG2RAD);
    this.bones.get(name).quaternion.multiply(this._q);
  }

  /** Set a bone's local rotation so its world rotation becomes `q`, given its parent's world rotation. */
  setWorld(name, q, parentWorld) {
    this.bones.get(name).quaternion.copy(parentWorld).invert().multiply(q);
  }

  /** World position of a point rigidly attached to `bone`, given its rest world position. */
  carried(bone, restPoint, out = new THREE.Vector3()) {
    out.copy(restPoint).sub(this.restPos(bone));
    return out.applyQuaternion(this.worldQuat(bone)).add(this.worldPos(bone, this._v));
  }
}

/**
 * Rotation taking the frame (restDir, restNormal) onto (newDir, newNormal):
 * the direction is matched exactly, the normal as closely as possible.
 */
export function alignQuat(restDir, restNormal, newDir, newNormal) {
  const basis = (d, n) => {
    const e1 = d.clone().normalize();
    const e2 = n.clone().addScaledVector(e1, -n.dot(e1));
    if (e2.lengthSq() < 1e-10) e2.copy(Math.abs(e1.x) < 0.9 ? X : new THREE.Vector3(0, 1, 0)).addScaledVector(e1, -e1.dot(X));
    e2.normalize();
    const e3 = new THREE.Vector3().crossVectors(e1, e2);
    return new THREE.Matrix4().makeBasis(e1, e2, e3);
  };
  const a = basis(restDir, restNormal);
  const b = basis(newDir, newNormal);
  return new THREE.Quaternion().setFromRotationMatrix(b.multiply(a.transpose()));
}

/**
 * Two-bone IK. Returns the middle joint position and whether the target was
 * out of reach (and so clamped). `pole` points to the side the joint bends toward.
 */
export function twoBone(root, target, l1, l2, pole) {
  const D = target.clone().sub(root);
  const raw = D.length();
  let d = raw;
  const max = (l1 + l2) * 0.9995;
  const min = Math.abs(l1 - l2) + 1e-4;
  const clamped = d > max || d < min;
  d = THREE.MathUtils.clamp(d, min, max);
  const dir = D.normalize();
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  const p = pole.clone().addScaledVector(dir, -pole.dot(dir)).normalize();
  const joint = root.clone().addScaledVector(dir, a).addScaledVector(p, h);
  const end = root.clone().addScaledVector(dir, d);
  return { joint, end, clamped, reach: raw / (l1 + l2) };
}
