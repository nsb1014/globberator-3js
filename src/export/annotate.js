// Write engine metadata into glTF extras: scene extras carry the asset
// summary (units, sockets, collision), each animation's extras carry its
// playback data (loop, speed, events). The same data goes in the sidecar
// JSON for engines whose importers drop extras.

import { NodeIO } from '@gltf-transform/core';

export async function annotateGLB(bytes, { scene, clips = {} } = {}) {
  const io = new NodeIO();
  const doc = await io.readBinary(bytes);
  const root = doc.getRoot();
  // Name meshes after their nodes (GLTFExporter leaves mesh names empty), so
  // importers that key LODs off mesh names see NAME_LOD0, NAME_LOD1, ...
  for (const node of root.listNodes()) {
    const mesh = node.getMesh();
    if (mesh && !mesh.getName()) mesh.setName(node.getName());
  }
  if (scene) for (const s of root.listScenes()) s.setExtras({ ...s.getExtras(), globberator: scene });
  for (const anim of root.listAnimations()) {
    const extra = clips[anim.getName()];
    if (extra) anim.setExtras({ ...anim.getExtras(), globberator: extra });
  }
  return io.writeBinary(doc);
}
