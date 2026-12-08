// Generator registry. A recipe names parts by library id; each id maps to a
// generator that turns the part's parameters into clay primitives, direct
// meshes, bones and contact points. The full spec for every id lives in
// library/parts/<id>.json; ids without a generator yet are reported by
// `generatorStatus()` so recipes fail loudly instead of silently dropping parts.

import { spineBody, profileBody } from './body.js';
import { limbChain } from './limb.js';
import { pawDigitigrade } from './paw.js';
import { profileHead } from './head.js';
import { dropEar } from './ear.js';
import { blob } from './blob.js';

export const BODY_GENERATORS = {
  spine_body: spineBody,
  profile_body: profileBody,
};

export const LIMB_GENERATORS = {
  chain: limbChain,
};

export const TIP_GENERATORS = {
  paw_digitigrade: pawDigitigrade,
};

export const PART_GENERATORS = {
  profile_head: profileHead,
  drop_ear: dropEar,
  blob,
};

export function generatorFor(table, id, kind) {
  const g = table[id];
  if (!g) {
    throw new Error(`no ${kind} generator for part "${id}" yet (spec: library/parts/${id}.json). `
      + `Implemented ${kind}s: ${Object.keys(table).join(', ')}`);
  }
  return g;
}

export function generatorStatus(libraryIds = []) {
  const implemented = new Set([
    ...Object.keys(BODY_GENERATORS), ...Object.keys(TIP_GENERATORS), ...Object.keys(PART_GENERATORS),
  ]);
  return {
    implemented: [...implemented].sort(),
    pending: libraryIds.filter((id) => !implemented.has(id)).sort(),
  };
}
