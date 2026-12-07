#!/usr/bin/env node
// One-time conversion of the Python Globberator "Standing Beagle" example
// (examples/land in nsb1014/globberator) into a globberator3js recipe.
//
// Sources, copied as data:
//   recipe.json      spine stations, limb mounts, segments and radii
//   beagle_body.py   OUTLINE: dorsal/ventral trunk profile traced from
//                    BlueIllusions' 800×589 Dog_side_view.jpg
//   head.py          SECTIONS, MOUTH, breadth features, ear levels, ear pivot
// The side photograph supplies projected proportions; widths perpendicular to
// it are estimates (see the original examples/land/references/README.md).
//
// Usage: node tools/convert-beagle.js > examples/beagle/recipe.json

const H = 323.7;

// Original recipe.json (format polyforge.recipe, version 3): spine stations.
const SPINE = [
  ['r0', 0.12, 0.17, 0.7417, -0.7847], ['r1', 0.189, 0.209, 0.7381, -0.7291],
  ['r2', 0.193, 0.212, 0.7429, -0.6117], ['r3', 0.165, 0.21, 0.7284, -0.4819],
  ['r4', 0.175, 0.231, 0.7114, -0.3151], ['r5', 0.192, 0.253, 0.7118, -0.1297],
  ['r6', 0.206, 0.27, 0.7272, 0.0154], ['r7', 0.199, 0.274, 0.7667, 0.1205],
  ['r8', 0.171, 0.21, 0.8581, 0.1884], ['r9', 0.148, 0.155, 0.9795, 0.2224],
  ['r10', 0.13, 0.134, 1.0895, 0.241], ['r11', 0.115, 0.113, 1.1383, 0.2502],
].map(([id, w, h, y, z]) => ({ id, y, z, w, h }));

// beagle_body.py OUTLINE: (dorsal px), (ventral px), half-breadth (units).
const OUTLINE = [
  [[587, 329], [586, 349], 0.052], [[571, 283], [567, 376], 0.144],
  [[545, 264], [540, 395], 0.180], [[502, 260], [498, 397], 0.165],
  [[468, 260], [466, 390], 0.160], [[420, 256], [419, 394], 0.164],
  [[364, 248], [365, 407], 0.190], [[318, 234], [300, 407], 0.201],
  [[294, 222], [257, 410], 0.193], [[277, 205], [226, 381], 0.179],
  [[264, 183], [204, 338], 0.163], [[250, 165], [199, 299], 0.155],
  [[240, 151], [190, 254], 0.151], [[230, 141], [187, 215], 0.135],
  [[219, 135], [188, 183], 0.108], [[216, 140], [196, 167], 0.076],
];
// beagle_body.photo(): image px → (height, forward), with the photo's tilt.
const photo = (px, py) => [(549 + ((px - 236) * 24) / 372 - py) / H, (309 - px) / H];
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const profile = OUTLINE.map(([d, v, w]) => [...photo(...d), ...photo(...v), w].map(r4));

// head.py tables, in trace px.
const SECTIONS = [
  [95, 135, 143, 2], [97, 124, 150, 10], [101, 120, 158, 17],
  [109, 118, 166, 23], [121, 118, 174, 25], [133, 118, 177, 22],
  [142, 116, 180, 25], [151, 110, 184, 35], [163, 105, 190, 42],
  [181, 102, 196, 43], [197, 103, 198, 43], [212, 107, 197, 41],
  [226, 115, 194, 36], [237, 127, 190, 29], [247, 144, 186, 22],
  [254, 159, 182, 14], [258, 169, 179, 5],
];
const EAR_LEVELS = [
  [129, 177, 205, 24, 1.2], [139, 171, 214, 31, 3], [146, 168, 219, 36, 4.4],
  [159, 170, 224, 42, 5.5], [177, 165, 224, 46, 5],
  [196, 153, 221, 46, 4], [212, 142, 218, 46, 3.6],
  [230, 135, 212, 46, 3.0], [244, 133, 205, 45, 2.5],
  [254, 138, 197, 44, 2.4], [260, 145, 181, 43, 2.0],
  [262, 151, 165, 43, 1], [262.6, 154, 160, 43, 0.6],
];
const trace = { scale: H, origin: [220, 155], source: "BlueIllusions, Dog_side_view.jpg (800×589)" };

const recipe = {
  format: 'globberator3js.recipe',
  version: 1,
  name: 'Beagle',
  notes: 'Standing Beagle converted from the Python Globberator example (examples/land). '
    + 'Side-view proportions are traced; transverse breadths, joint centres and limb root depths are estimates.',
  clay: { voxel: 0.008, smoothing: 3, weightFalloff: 0.012 },
  spine: SPINE,
  rig: {
    spine: [
      { name: 'pelvis', station: 'r1' }, { name: 'spine1', station: 'r3' },
      { name: 'spine2', station: 'r5' }, { name: 'chest', station: 'r7' },
      { name: 'neck1', station: 'r8' }, { name: 'neck2', station: 'r10' },
      { name: 'head', station: 'r11' },
    ],
  },
  body: { part: 'profile_body', params: { profile, samples: 82 } },
  limbs: [
    {
      uid: 'fore',
      role: 'foreleg',
      mount: { bind: ['r7', 'r8', 0.4441571], theta: -42, depth: 0.8 },
      joints: ['upper', 'lower', 'pastern'],
      terminal: 'paw',
      segments: [[0.0092, -0.2424, -0.1163], [0.0, -0.379, 0.0803], [0.003, -0.0426, 0.0062]],
      // The Python build sculpted the scapula and brachium separately (fore_shape.py);
      // a single round cone needs a smaller root to sit inside the chest wall.
      radii: [0.09, 0.065, 0.039, 0.036],
      rootBlend: 0.07,
      tip: { part: 'paw_digitigrade', params: { size: 0.75 }, forward: [0, 0, 1], up: [0, 1, 0] },
    },
    {
      uid: 'hind',
      role: 'hindleg',
      mount: { bind: ['r1', 'r2', 0.111409475], theta: 10, depth: 0.53 },
      joints: ['upper', 'lower', 'pastern'],
      terminal: 'paw',
      segments: [[0.0318, -0.2607, 0.0229], [-0.004, -0.2043, -0.2811], [-0.006, -0.2364, 0.0]],
      // Thigh root reduced for the same reason (hind_shape.py carried the profile).
      radii: [0.135, 0.105, 0.049, 0.039],
      rootBlend: 0.07,
      tip: { part: 'paw_digitigrade', params: { size: 0.78 }, forward: [0, 0, 1], up: [0, 1, 0] },
    },
    {
      uid: 'tail',
      role: 'tail',
      mirror: false,
      mount: { bind: ['r0', 'r1', 0.555123108], theta: 90, depth: 0.8 },
      terminal: 'tip',
      rootBlend: 0.04,
      segments: [[0, 0.1443, -0.0393], [0, 0.1561, -0.0247], [0, 0.1417, 0.0062], [0, 0.1127, 0.0247], [0, 0.102, 0.0463]],
      radii: [0.061, 0.053, 0.048, 0.041, 0.031, 0.02],
    },
  ],
  parts: [
    {
      uid: 'head',
      part: 'profile_head',
      mount: { bind: ['r11', '@front', 1], theta: -90, depth: 0 },
      bone: 'head',
      params: {
        size: 1,
        // The trunk trace removes a 3.7° camera tilt (24/372); apply the same to the head.
        pitch: -3.7,
        trace,
        blend: 0.03,
        sections: SECTIONS,
        // Rounder sections at the crown, broad blunt muzzle.
        roundness: { base: 2, boosts: [[110, 33, 0.4]] },
        // Orbital hollow, supraorbital shelf, cheek: [x, y, amplitude, sx, sy].
        bumps: [[147, 135, -1.6, 8.5, 5.4], [149, 127, 2.6, 11, 3.8], [161, 153, 2.6, 14, 12]],
        // Rolling upper lip over the mouth line.
        crease: {
          line: [[94, 101, 113, 127, 137, 148, 160, 180], [149, 155, 165, 170, 170, 168, 169, 176]],
          xmax: 180, center: 125, width: 33,
          terms: [[5, 5, 1.3], [0, 2.6, -1.9]],
        },
        features: [
          { name: 'nose', x: 104, y: 126.5, radii: [9, 11, 14], tone: 0.067, blend: 1.5 },
          { name: 'eye', paired: true, x: 147.4, y: 134.6, radii: [9.5, 5.6, 3.2], inset: 1.8, tone: 0.083, blend: 0.6 },
        ],
      },
    },
    {
      uid: 'ear',
      part: 'drop_ear',
      on: 'head',
      params: {
        trace,
        levels: EAR_LEVELS,
        extraLevels: [259, 261, 261.8, 262.35],
        pivot: [195, 147, 34],
      },
    },
  ],
  expectations: {
    clips: ['idle', 'walk', 'run', 'sniff'],
    views: ['side', 'front', 'three_quarter', 'head'],
  },
};

process.stdout.write(`${JSON.stringify(recipe, null, 1)}\n`);
