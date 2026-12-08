// Motion entry point. Chooses a motion family from the rig's limb roles.
import { buildQuadrupedClips } from './quadruped.js';

export { PAWED_QUADRUPED_CLIPS, describeRig } from './quadruped.js';

export function buildClips(asset, recipe, options = {}) {
  const roles = new Set((recipe.limbs || []).map((l) => l.role));
  if (roles.has('foreleg') && roles.has('hindleg')) return buildQuadrupedClips(asset, recipe, options);
  return { clips: [], report: [] };
}
