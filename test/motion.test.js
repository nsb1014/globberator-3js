import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { assemble } from '../src/assemble.js';
import { buildClips } from '../src/anim/index.js';
import { exportGLB } from '../src/export/glb.js';

const recipe = JSON.parse(readFileSync(new URL('../examples/beagle/recipe.json', import.meta.url), 'utf8'));
const asset = assemble(recipe, { voxel: 0.016 });
const { clips, report } = buildClips(asset, recipe);
const byName = Object.fromEntries(report.map((r) => [r.name, r]));

test('every expected clip is generated', () => {
  assert.deepEqual(clips.map((c) => c.name).sort(), [...recipe.expectations.clips].sort());
});

test('clips loop: last key equals first key on every track', () => {
  for (const clip of clips) {
    for (const track of clip.tracks) {
      const size = track.getValueSize();
      const v = track.values;
      const last = v.length - size;
      for (let k = 0; k < size; k++) {
        assert.ok(Math.abs(v[k] - v[last + k]) < 1e-5, `${clip.name} ${track.name} does not close`);
      }
    }
  }
});

test('planted clips keep every sole fixed', () => {
  for (const name of ['idle', 'sniff']) {
    for (const [leg, c] of Object.entries(byName[name].legs)) {
      assert.ok(c.drift < 1e-3, `${name} ${leg} drifts ${c.drift}`);
    }
    assert.equal(byName[name].clamped, 0);
  }
});

test('gaits keep stance feet on target and soles above the ground', () => {
  for (const name of ['walk', 'trot', 'run']) {
    const r = byName[name];
    assert.ok(r.speed > 0, `${name} has a ground speed`);
    for (const [leg, c] of Object.entries(r.legs)) {
      assert.ok(c.stanceError < 1e-3, `${name} ${leg} stance error ${c.stanceError}`);
      assert.ok(c.minSole > -1e-3, `${name} ${leg} sole sinks ${c.minSole}`);
    }
  }
  assert.ok(byName.walk.speed < byName.trot.speed && byName.trot.speed < byName.run.speed, 'speeds increase walk → trot → run');
});

test('stance feet slide back at the reported ground speed', () => {
  // In-place locomotion: sample a stance foot and compare its velocity.
  const clip = clips.find((c) => c.name === 'walk');
  const mixer = new THREE.AnimationMixer(asset.mesh);
  mixer.clipAction(clip).play();
  const paw = asset.bones.get('hind_paw_L');
  const at = (t) => { mixer.setTime(t); asset.mesh.updateMatrixWorld(true); return paw.getWorldPosition(new THREE.Vector3()); };
  const a = at(0.1); const b = at(0.2);
  mixer.stopAllAction();
  asset.skeleton.pose();
  const v = (a.z - b.z) / 0.1;
  assert.ok(Math.abs(v - byName.walk.speed) / byName.walk.speed < 0.05, `foot speed ${v} vs ${byName.walk.speed}`);
  assert.ok(Math.abs(a.y - b.y) < 1e-3, 'stance foot stays on the ground');
});

test('GLB carries the clips and plays them like the in-memory rig', async () => {
  const bytes = await exportGLB(asset.mesh, { animations: clips });
  const gltf = await new GLTFLoader().parseAsync(bytes.buffer, '');
  assert.deepEqual(gltf.animations.map((c) => c.name).sort(), clips.map((c) => c.name).sort());
  let skinned = null;
  gltf.scene.traverse((o) => { if (o.isSkinnedMesh) skinned = o; });
  const mixerA = new THREE.AnimationMixer(asset.mesh);
  const mixerB = new THREE.AnimationMixer(gltf.scene);
  for (const clip of clips) {
    const loaded = gltf.animations.find((c) => c.name === clip.name);
    assert.ok(Math.abs(loaded.duration - clip.duration) < 1e-4, `${clip.name} duration`);
    mixerA.stopAllAction(); mixerB.stopAllAction();
    mixerA.clipAction(clip).play(); mixerB.clipAction(loaded).play();
    const t = clip.duration * 0.37;
    mixerA.setTime(t); mixerB.setTime(t);
    asset.mesh.updateMatrixWorld(true); gltf.scene.updateMatrixWorld(true);
    for (const name of ['fore_paw_R', 'head', 'tail_tip', 'ear_tip_L']) {
      const pa = asset.bones.get(name).getWorldPosition(new THREE.Vector3());
      const pb = skinned.skeleton.getBoneByName(name).getWorldPosition(new THREE.Vector3());
      assert.ok(pa.distanceTo(pb) < 1e-3, `${clip.name} ${name} differs by ${pa.distanceTo(pb)}`);
    }
  }
  mixerA.stopAllAction();
  asset.skeleton.pose();
});
