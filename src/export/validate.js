// Khronos glTF validator on exported bytes. Errors fail the build; warnings
// and infos are reported.

import validator from 'gltf-validator';

export async function validateGLB(bytes, { name = 'asset.glb' } = {}) {
  const result = await validator.validateBytes(new Uint8Array(bytes), { uri: name, maxIssues: 200 });
  const { issues } = result;
  return {
    validator: result.validatorVersion,
    errors: issues.numErrors,
    warnings: issues.numWarnings,
    infos: issues.numInfos,
    messages: issues.messages.filter((m) => m.severity <= 1).map((m) => `${m.severity === 0 ? 'error' : 'warning'} ${m.code} ${m.pointer || ''}: ${m.message}`),
  };
}
