# Build game creatures with Globberator 3JS

You turn a brief and a reference into a rigged, animated, game-ready GLB.
Everything is JSON in and JSON out: edit a recipe with the commands below,
build it, look at renders, and repeat. `g` below means `node cli/globberator.js`.

Recipes are in creature units (Y up, +Z forward, +X the creature's left).
The export converts to metres from `recipe.scale`. Keep working recipes and
renders in a scratch directory. Commit only finished examples under `examples/`.

## Loop

| Step | Command | Done when |
| --- | --- | --- |
| Start | `g new --out work/NAME.json --name NAME` (`--template quadruped` or `blank`) | The template builds. It always does; start from it, not from an empty file. |
| Measure | From the reference, pick 3–5 visible spans with clear endpoints (withers height, body length, leg length, head length) and write each as a ratio to one stable span in the same view. Mark hidden dimensions as estimates. | Ratios are written down with the build. |
| Block out | `g apply RECIPE OPS.json --out NEXT.json` on spine stations, limb `segments`/`radii` and mounts. Then `g render NEXT.json --out DIR --views side,front` | The side silhouette matches the reference ratios and the front view shows sensible width and leg spacing. |
| Fit features | `g search TERM`, `g describe --part ID`. Then `g surface RECIPE X Y Z` to find a mount and `g attach RECIPE SHAPE.json --out NEXT.json ...` | Each feature sits on its host from two views, with no gaps or interpenetration. |
| Build | `g build RECIPE --out DIR` | Validator errors 0 and `missingClips` empty. Clip speeds are plausible in m/s. |
| Review | `g render --glb DIR/NAME.glb --out DIR/r --lod 0` and `--lod 2`, plus `--clip walk --frames 8` | LODs keep the silhouette, maps have no seams or blotches, feet plant, nothing detaches. |

Run `g describe RECIPE` at any point to see every uid, its mount, its bones
and the available generators.

## Commands

- `g search TERM [--category C] [--host H]`: ranked part specs from
  `library/parts/`, each marked `implemented` or `pending`.
- `g describe --part ID` shows the spec's controls, attach rules, motion, fit and limits.
  `g describe --generators` lists the generator ids a recipe can use.
- `g surface RECIPE X Y Z`: a recipe-space point gives the exact spine mount
  (`bind`, `theta`, `depth`, `u`) and the signed clay distance with the
  nearest owner. Feeding the mount back reproduces the point.
- `g attach RECIPE SHAPE.json --out NEXT.json` mounts a shape. A shape with
  `segments` is a limb; one with `part` is a part.
  - Where: `--u U --theta DEG --depth D`, `--bind A,B,T`, `--on PART_UID` (on a host part) or
    `--on-limb LIMB_UID` (a tip such as a paw).
  - Attaching an existing uid replaces it in place, so parts mounted on it stay.
- `g apply RECIPE OPS.json --out NEXT.json` applies ops in order and rejects the whole
  batch on any error:

  ```json
  [{ "op": "set",    "uid": "fore", "path": "mount.theta", "value": -30 },
   { "op": "set",    "path": "scale.meters", "value": 0.4 },
   { "op": "scale",  "uid": "hind", "path": "radii", "factor": 1.1 },
   { "op": "add",    "to": "parts", "item": { "uid": "crest", "part": "blob", "on": "head", "mirror": false, "params": { "radii": [0.02, 0.04, 0.06] } } },
   { "op": "remove", "uid": "crest" },
   { "op": "rename", "uid": "eye", "to": "eyes" }]
  ```

  `uid` also addresses spine stations by id (`"uid": "r3", "path": "h"`).
- `g build RECIPE --out DIR [--root-motion] [--clips a,b] [--no-anim] [--lods 20000,8000,3000] [--texture 1024] [--dense] [--textures]`
- `g render RECIPE --out DIR [--views ...] [--clip NAME --frames N] [--bone NAME]`,
  or `g render --glb FILE --out DIR [--lod N]` for a built asset.
- `g video RECIPE --out FILE.mp4 [--clips ...] [--view side]`

## Parts

Only ids with a generator build. Today those are the trunks `spine_body` and
`profile_body`, limb `chain`, tip `paw_digitigrade`, and parts `profile_head`,
`drop_ear` and `blob`. The other library specs describe the target shape,
controls and motion, so use them as design references.

- **Stock part:** use it when its form and motion match.
- **Adapt:** change `params`, `offset` or `radii`, keeping the uid so attached
  parts follow.
- **Build locally:** block out a missing feature with `blob` (an ellipsoid with
  `radii`, `offset`, `pitch`, `yaw`, `tone`, `tag`, and `bone: true` for its own
  joint) or a `chain` limb. Say in your report which library part it stands
  in for.
- **New generator:** add one in `src/parts/`, register it in
  `src/parts/index.js` and add a test when several creatures need it.

Tag the nose primitive `"tag": "nose"` so sniff and the mouth socket find it.
Give limbs a `role` (`foreleg`, `hindleg`, `tail`) so motion finds them.

## Motion

Quadrupeds get `idle`, `walk`, `trot`, `run` (transverse gallop) and `sniff`
from `src/anim/quadruped.js`. Override per clip under `recipe.motion.clips`:

- Gaits: `period`, `duty`, `stride`, `lift`, `offsets`, `bob`, `pitch`, `flex`, `tail`,
  and `legs.<role>.{pastern, curl, center}`. `center` moves a leg's stride window
  forward when it runs out of reach.
- Every gait puts the left-hind touchdown at time 0, so gaits sync-blend by
  normalised time.

List the clips the brief needs in `expectations.clips` before building.
Missing clips show up in `missingClips`.

Read the build report per clip:

- `clamped` must be 0. `stanceError` and `minSole` stay under 1 mm (creature
  units × 1000).
- `drop` is how far the body lowers to keep reach. Above about 10% of hip height
  it reads as a crouch, so shorten `stride` or adjust `center`.
- `speedMetersPerSecond` should be plausible for the animal.

## What a build delivers

- `NAME.glb`:
  - `NAME_LOD0/1/2` share one skeleton and one material with baked base
    colour, a tangent-space normal map and ORM (R occlusion, G roughness,
    B metalness).
  - Clips are in place by default. With `--root-motion`, locomotion moves the
    `root` joint.
  - Socket joints carry zero weight: `socket_head`, `socket_mouth`,
    `socket_<leg>` at each sole, and `socket_tail_tip`.
  - Scene extras hold the asset summary. Animation extras hold `loop`, `speed`
    (m/s), `rootMotion` and footfall `events`.
  - No Draco or meshopt compression, so every engine importer reads it.
- `NAME.asset.json`: the same metadata plus collision capsules (`body` along Z,
  an upright `controller` capsule and `bounds`), for importers that drop extras.
- `NAME.report.json`: build diagnostics (clip checks, LOD and bake stats,
  validator output, bone-naming issues).

The Khronos glTF validator runs on every build, and any error fails the build.
Bone names are lower snake case with `_L`/`_R` suffixes, and every side bone
has a mirror.

## Check before you hand off

1. `npm test` passes.
2. The build prints `validation.errors: 0`, `missingClips: []` and
   `namingIssues: []` (in the report).
3. Render the delivered GLB at LOD0 and LOD2, at rest and through each clip.
   Compare against the reference's measured ratios. Check that feet plant in
   stance, that clips loop cleanly, and that the joins have no gaps or
   detached parts.
4. Report anything unresolved with the artifact, clip, frame and view where it
   shows.
