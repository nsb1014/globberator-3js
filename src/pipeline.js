// Recipe → deliverable. Shared by the CLI and the tests.
//
//   assemble → clips → metres → sockets → (LODs + bake | dense clay)
//            → GLB → extras → glTF validation → sidecar JSON

import { assemble } from './assemble.js';
import { buildClips } from './anim/index.js';
import { exportGLB } from './export/glb.js';
import { buildGameMeshes, exportGameGLB, encodePNG } from './export/game.js';
import { annotateGLB } from './export/annotate.js';
import { validateGLB } from './export/validate.js';
import { resolveScale, scaleAsset, addSockets, collisionShapes, withRootMotion, checkBoneNames } from './game/metadata.js';

const round = (v, d = 4) => Math.round(v * 10 ** d) / 10 ** d;

/**
 * @param recipe parsed recipe
 * @param options {
 *   voxel, smoothing, onProgress,
 *   anim: true, clips: [names],
 *   dense: false            dense vertex-coloured clay instead of LODs + textures
 *   triangles: [20000, 8000, 3000], texture: 1024,
 *   rootMotion: false       locomotion clips translate the root joint
 *   scale: override of recipe.scale
 * }
 * @returns {glb: Uint8Array, sidecar, report, textures: {name: png bytes}}
 */
export async function buildAsset(recipe, options = {}) {
  const progress = options.onProgress || (() => {});
  const asset = assemble(recipe, { voxel: options.voxel, smoothing: options.smoothing, onProgress: progress });
  progress('motion');
  const motion = options.anim === false ? { clips: [], report: [] }
    : buildClips(asset, recipe, options.clips ? { only: options.clips } : {});

  const scale = resolveScale(asset, recipe, options.scale);
  const s = scale.metersPerUnit;
  scaleAsset(asset, motion.clips, s);
  const sockets = addSockets(asset, recipe);
  const collision = collisionShapes(asset, recipe);

  const clipMeta = {};
  const clips = motion.clips.map((clip, i) => {
    const r = motion.report[i];
    const speed = (r.speed || 0) * s;
    const rootMotion = Boolean(options.rootMotion && speed);
    clipMeta[clip.name] = {
      type: r.type || 'action',
      loop: r.loop !== false,
      duration: round(r.duration, 6),
      speed: round(speed),
      rootMotion,
      events: (r.events || []).map((e) => ({ ...e })),
      ...(r.gait ? { gait: { ...r.gait, stride: round(r.gait.stride * s) } } : {}),
    };
    return rootMotion ? withRootMotion(clip, speed) : clip;
  });

  let glb; let game = null; const textures = {};
  if (options.dense) {
    glb = await exportGLB(asset.mesh, { animations: clips });
  } else {
    game = await buildGameMeshes(asset, { triangles: options.triangles, resolution: options.texture, onProgress: progress });
    glb = await exportGameGLB(asset, game, { animations: clips });
    const base = asset.mesh.name;
    textures[`${base}_basecolor.png`] = encodePNG(game.maps.size, game.maps.color);
    textures[`${base}_normal.png`] = encodePNG(game.maps.size, game.maps.normal);
    textures[`${base}_orm.png`] = encodePNG(game.maps.size, game.maps.orm);
  }

  const boneNames = asset.skeleton.bones.map((b) => b.name);
  const summary = {
    format: 'globberator3js.asset',
    version: 1,
    name: recipe.name,
    units: 'meters',
    up: '+Y',
    forward: '+Z',
    metersPerUnit: round(s, 6),
    scaleSource: scale.source,
    lods: game ? game.report.lods : [{ name: asset.mesh.name, triangles: asset.report.triangles, vertices: asset.report.vertices }],
    material: game
      ? { baseColor: `${asset.mesh.name}_basecolor.png`, normal: `${asset.mesh.name}_normal.png`, orm: `${asset.mesh.name}_orm.png`, normalConvention: 'glTF / OpenGL (+Y green)', ormChannels: 'R occlusion, G roughness, B metalness' }
      : { vertexColors: true },
    skeleton: { root: 'root', bones: boneNames.length, sockets: sockets.map((k) => k.name) },
    sockets,
    collision,
    clips: clipMeta,
  };
  progress('annotate');
  glb = await annotateGLB(glb, { scene: summary, clips: clipMeta });

  progress('validate');
  const validation = await validateGLB(glb, { name: `${asset.mesh.name}.glb` });
  const namingIssues = checkBoneNames(boneNames);
  const expected = recipe.expectations?.clips || [];
  const names = clips.map((c) => c.name);
  const report = {
    ...asset.report,
    metersPerUnit: s,
    contacts: asset.contacts,
    clips: motion.report.map((r) => ({ ...r, speedMetersPerSecond: round((r.speed || 0) * s) })),
    game: game ? game.report : null,
    validation,
    namingIssues,
    exportChecks: {
      missingClips: options.anim === false ? [] : expected.filter((n) => !names.includes(n)),
      unexpectedClips: expected.length ? names.filter((n) => !expected.includes(n)) : [],
    },
    bytes: glb.length,
  };
  return { glb, sidecar: summary, report, textures, asset, clips };
}
