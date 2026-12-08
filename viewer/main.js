// Interactive viewer: builds recipes live in the browser with the same core
// the CLI uses, or opens a finished GLB. URL parameters drive it headlessly
// for review renders: ?recipe=beagle&voxel=0.006&view=side&bare=1&bone=NAME

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { assemble } from '../src/assemble.js';
import { exportGLB } from '../src/export/glb.js';
import { buildClips } from '../src/anim/index.js';

const recipes = Object.fromEntries(
  Object.entries(import.meta.glob('/examples/*/recipe.json', { eager: true, import: 'default' }))
    .map(([file, recipe]) => [file.split('/')[2], recipe]),
);

const params = new URLSearchParams(location.search);
if (params.get('bare')) document.body.classList.add('bare');
const $ = (id) => document.getElementById(id);
const status = (text) => { $('status').textContent = text; };

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
$('app').appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0xd9d6d0);
const camera = new THREE.PerspectiveCamera(30, innerWidth / innerHeight, 0.01, 100);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;

scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8478, 1.6));
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(2.5, 4, 3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -2, right: 2, top: 2, bottom: -2, near: 0.1, far: 12 });
scene.add(sun);
const ground = new THREE.Mesh(new THREE.CircleGeometry(4, 64), new THREE.ShadowMaterial({ opacity: 0.18 }));
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);
const grid = new THREE.GridHelper(4, 40, 0x999999, 0xbbbbbb);
grid.material.opacity = 0.35;
grid.material.transparent = true;
scene.add(grid);

let current = null; // { object, mesh, helper, clayColors, mixer, clips, action }
let playing = true;
const clock = new THREE.Clock();

function clear() {
  if (!current) return;
  scene.remove(current.object);
  if (current.helper) scene.remove(current.helper);
  current = null;
}

function show(object, mesh, extra = {}) {
  clear();
  object.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  scene.add(object);
  const helper = new THREE.SkeletonHelper(object);
  helper.visible = $('bones').checked;
  scene.add(helper);
  current = { object, mesh, helper, clayColors: mesh?.geometry.getAttribute('color')?.array.slice(), ...extra };
  const select = $('weights');
  select.length = 1;
  for (const bone of mesh?.skeleton?.bones || []) select.add(new Option(bone.name, bone.name));
  applyWire();
  const clipSelect = $('clip');
  clipSelect.length = 1;
  for (const clip of current.clips || []) clipSelect.add(new Option(`${clip.name} (${clip.duration.toFixed(2)} s)`, clip.name));
  setView(params.get('view') || 'three_quarter');
}

function playClip(name, at = null) {
  if (!current?.mixer) return;
  current.mixer.stopAllAction();
  current.action = null;
  const clip = current.clips.find((c) => c.name === name);
  if (!clip) {
    current.mixer.setTime(0);
    current.object.traverse((o) => { if (o.isBone) o.quaternion.identity(); });
    current.mesh?.skeleton?.pose();
    return;
  }
  current.action = current.mixer.clipAction(clip).play();
  if (at !== null) {
    playing = false;
    current.mixer.setTime(at * clip.duration);
  }
  $('play').textContent = playing ? 'Pause' : 'Play';
}

function bounds() {
  const box = new THREE.Box3().setFromObject(current.object, true);
  return { box, center: box.getCenter(new THREE.Vector3()), size: box.getSize(new THREE.Vector3()) };
}

function setView(name) {
  if (!current) return;
  const { center, size } = bounds();
  const radius = size.length() * 0.5;
  const dist = radius / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2)) * 0.95;
  const dirs = {
    side: [1, 0.05, 0], front: [0, 0.08, 1], three_quarter: [0.75, 0.35, 0.85], top: [0.001, 1, 0.0001],
    rear: [0, 0.1, -1],
  };
  let target = center.clone();
  let d = dist;
  let dir = dirs[name];
  if (name === 'paw' || name === 'paw_side') {
    const paw = current.mesh?.skeleton?.getBoneByName('fore_paw_L');
    if (paw) {
      target = paw.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, -size.y * 0.01, size.z * 0.03));
      d = dist * 0.13;
      dir = name === 'paw' ? [0.9, 0.35, 0.8] : [1, 0.08, 0];
    }
  }
  if (name === 'head') {
    const head = current.mesh?.skeleton?.getBoneByName('head');
    if (head) {
      // Offset forward in proportion to body length so it works in metres or creature units.
      target = head.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0, size.z * 0.107));
      d = dist * 0.32;
      dir = [0.8, 0.15, 0.75];
    }
  }
  dir = new THREE.Vector3(...(dir || dirs.three_quarter)).normalize();
  camera.position.copy(target).addScaledVector(dir, d);
  controls.target.copy(target);
  camera.near = d / 100;
  camera.far = d * 10;
  camera.updateProjectionMatrix();
  controls.update();
}

function applyWire() {
  current?.object.traverse((o) => { if (o.isMesh) o.material.wireframe = $('wire').checked; });
}

function showWeights(boneName) {
  const mesh = current?.mesh;
  if (!mesh) return;
  const colors = mesh.geometry.getAttribute('color');
  if (!boneName) {
    colors.array.set(current.clayColors);
  } else {
    const index = mesh.skeleton.bones.findIndex((b) => b.name === boneName);
    const si = mesh.geometry.getAttribute('skinIndex');
    const sw = mesh.geometry.getAttribute('skinWeight');
    for (let v = 0; v < colors.count; v++) {
      let w = 0;
      for (let k = 0; k < 4; k++) if (si.array[4 * v + k] === index) w += sw.array[4 * v + k];
      const c = new THREE.Color().setHSL(0.66 * (1 - w), 0.85, 0.5).convertSRGBToLinear();
      colors.setXYZ(v, c.r, c.g, c.b);
    }
  }
  colors.needsUpdate = true;
}

async function build(name) {
  const recipe = recipes[name];
  const voxel = Number($('voxel').value);
  status(`building ${name} at voxel ${voxel}…`);
  await new Promise((r) => setTimeout(r, 20));
  const asset = assemble(recipe, { voxel });
  const motion = buildClips(asset, recipe);
  show(asset.mesh, asset.mesh, { asset, name, mixer: new THREE.AnimationMixer(asset.mesh), clips: motion.clips, motion: motion.report });
  if (params.get('clip')) {
    $('clip').value = params.get('clip');
    playClip(params.get('clip'), params.has('t') ? Number(params.get('t')) : null);
  }
  const r = asset.report;
  status(`${r.name}: ${r.vertices.toLocaleString()} verts, ${r.triangles.toLocaleString()} tris\n`
    + `${r.bones} bones, ${r.primitives} primitives\nbuilt in ${r.timings.total} ms\n`
    + motion.report.map((c) => `${c.name}: ${c.duration.toFixed(2)} s${c.speed ? `, ${c.speed.toFixed(2)} u/s` : ''}`).join('\n'));
  if (params.get('bone')) { $('weights').value = params.get('bone'); showWeights(params.get('bone')); }
  window.__viewerReady = true;
}

async function openGLB(file) {
  await showGLB(await file.arrayBuffer(), file.name);
}

// Load GLB bytes. Game assets carry NAME_LOD0..N meshes on one skeleton; only
// the selected LOD (?lod=N, default 0) is shown.
async function showGLB(buffer, label) {
  const loader = new GLTFLoader();
  const gltf = await loader.parseAsync(buffer, '');
  const lodWanted = Number(params.get('lod') || 0);
  const lods = [];
  gltf.scene.traverse((o) => {
    const m = o.isMesh && /_LOD(\d+)$/.exec(o.name);
    if (m) lods[Number(m[1])] = o;
  });
  let mesh = lods[lodWanted] || null;
  for (const lod of lods) if (lod) lod.visible = lod === mesh;
  if (!mesh) gltf.scene.traverse((o) => { if (o.isSkinnedMesh || (o.isMesh && !mesh)) mesh = o; });
  const mixer = new THREE.AnimationMixer(gltf.scene);
  show(gltf.scene, mesh, { mixer, clips: gltf.animations });
  if (params.get('clip')) {
    $('clip').value = params.get('clip');
    playClip(params.get('clip'), params.has('t') ? Number(params.get('t')) : null);
  } else if (gltf.animations[0] && !params.has('rest')) { $('clip').value = gltf.animations[0].name; playClip(gltf.animations[0].name); }
  const tris = mesh?.geometry.index ? mesh.geometry.index.count / 3 : 0;
  status(`${label}${lods.length ? `\n${mesh.name}: ${tris.toLocaleString()} tris (${lods.length} LODs)` : ''}\n`
    + `clips: ${gltf.animations.map((c) => c.name).join(', ') || 'none'}`);
  window.__viewerReady = true;
}

// UI wiring.
for (const name of Object.keys(recipes)) $('recipe').add(new Option(name, name));
if (params.get('voxel')) {
  const v = params.get('voxel');
  if (![...$('voxel').options].some((o) => o.value === v)) $('voxel').add(new Option(v, v));
  $('voxel').value = v;
}
$('recipe').value = params.get('recipe') || Object.keys(recipes)[0];
$('recipe').onchange = () => build($('recipe').value);
$('voxel').onchange = () => build($('recipe').value);
document.querySelectorAll('[data-view]').forEach((b) => { b.onclick = () => setView(b.dataset.view); });
$('wire').onchange = applyWire;
$('clip').onchange = () => { playing = true; playClip($('clip').value); };
$('play').onclick = () => { playing = !playing; $('play').textContent = playing ? 'Pause' : 'Play'; };
$('scrub').oninput = () => {
  if (!current?.action) return;
  playing = false;
  $('play').textContent = 'Play';
  current.mixer.setTime(Number($('scrub').value) * current.action.getClip().duration);
};
$('bones').onchange = () => { if (current?.helper) current.helper.visible = $('bones').checked; };
$('weights').onchange = () => showWeights($('weights').value);
$('open').onchange = (e) => e.target.files[0] && openGLB(e.target.files[0]);
$('export').onclick = async () => {
  if (!current?.asset) return;
  const bytes = await exportGLB(current.asset.mesh);
  scene.add(current.asset.mesh); // exporter reparents temporarily
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type: 'model/gltf-binary' }));
  a.download = `${current.name}.glb`;
  a.click();
};
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});
window.__setView = setView;
window.__setClipTime = (name, t) => { playClip(name, t); current?.mixer?.update(0); };
window.__setLabel = (text) => { $('label').textContent = text || ''; };
window.__restView = (view) => { playClip(''); setView(view); };
// Render one frame of a clip on demand and return it as a data URL, with an
// optional label drawn in. Used by tools/video.js (much faster than screenshots).
const captureCanvas = document.createElement('canvas');
window.__captureFrame = (clip, t, label, quality = 0.95) => {
  playClip(clip, t);
  current?.mixer?.update(0);
  controls.update();
  renderer.render(scene, camera);
  const src = renderer.domElement;
  captureCanvas.width = src.width;
  captureCanvas.height = src.height;
  const ctx = captureCanvas.getContext('2d');
  ctx.drawImage(src, 0, 0);
  if (label) {
    const px = Math.round(src.height * 0.032);
    ctx.font = `600 ${px}px system-ui, sans-serif`;
    ctx.fillStyle = '#333';
    ctx.fillText(label, px, src.height - px);
  }
  return captureCanvas.toDataURL('image/jpeg', quality);
};

renderer.setAnimationLoop(() => {
  const dt = clock.getDelta();
  if (playing && current?.mixer) {
    current.mixer.update(dt * Number($('speed').value));
    if (current.action) $('scrub').value = (current.action.time / current.action.getClip().duration) % 1;
  }
  controls.update();
  renderer.render(scene, camera);
});

const start = params.get('glb')
  ? fetch(params.get('glb')).then((r) => { if (!r.ok) throw new Error(`cannot fetch ${params.get('glb')}`); return r.arrayBuffer(); })
    .then((b) => showGLB(b, params.get('glb').split('/').pop()))
  : build($('recipe').value);
start.catch((error) => {
  status(`error: ${error.message}`);
  console.error(error);
  window.__viewerError = error.message;
});
