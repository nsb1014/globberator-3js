// Jointed limb chains (legs, arms, tails). Segments are offsets in creature
// space from joint to joint, written for the left side; the right side mirrors
// X. Radii are given per joint. One bone per segment, named
// `${uid}_${index}${suffix}`, and a round-cone primitive per segment.

import { roundCone } from '../sdf/primitives.js';
import { vec } from '../recipe.js';

export function limbChain(ctx, limb) {
  const { side, suffix } = ctx;
  const scale = limb.scale ?? 1;
  const joints = [ctx.origin];
  for (const seg of limb.segments) {
    const prev = joints[joints.length - 1];
    joints.push(vec.add(prev, [seg[0] * side * scale, seg[1] * scale, seg[2] * scale]));
  }
  const names = limb.joints || limb.segments.map((_, i) => String(i));
  const radii = limb.radii.map((r) => r * scale);
  const bones = [];
  const primitives = [];
  let parent = ctx.parentBone;
  limb.segments.forEach((_, i) => {
    const name = `${limb.uid}_${names[i]}${suffix}`;
    bones.push({ name, parent, position: joints[i] });
    parent = name;
    primitives.push(roundCone(joints[i], joints[i + 1], radii[i], radii[i + 1], {
      bone: name,
      // Consecutive round cones share their joint sphere, so a hard union is
      // already smooth; blending them would bead the chain at every joint.
      blend: i === 0 ? (limb.rootBlend ?? 0.05) : (limb.blend ?? 0),
      tag: `${limb.uid}${suffix}`,
    }));
  });
  // Terminal joint: carries the tip part (paw, hand) when there is one, and
  // otherwise closes the chain so the last segment has a length for IK.
  const terminal = `${limb.uid}_${limb.terminal || 'end'}${suffix}`;
  bones.push({ name: terminal, parent, position: joints[joints.length - 1], leaf: !limb.tip });
  return { primitives, bones, joints, terminalBone: terminal };
}
