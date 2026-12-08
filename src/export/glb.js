// GLB export that works in browsers and in Node. GLTFExporter writes binary
// output through FileReader; Node 20+ ships Blob but not FileReader, so a
// minimal shim is installed on demand.

import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';

function ensureFileReader() {
  if (typeof globalThis.FileReader !== 'undefined') return;
  globalThis.FileReader = class FileReader {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((buffer) => {
        this.result = buffer;
        this.onload?.({ target: this });
        this.onloadend?.({ target: this });
      }, (error) => this.onerror?.(error));
    }

    readAsDataURL(blob) {
      blob.arrayBuffer().then((buffer) => {
        const b64 = Buffer.from(buffer).toString('base64');
        this.result = `data:${blob.type || 'application/octet-stream'};base64,${b64}`;
        this.onload?.({ target: this });
        this.onloadend?.({ target: this });
      }, (error) => this.onerror?.(error));
    }
  };
}

/** Export a creature (mesh with its bones, or a whole Scene) and clips to GLB bytes. */
export async function exportGLB(mesh, { animations = [], name } = {}) {
  ensureFileReader();
  // A Scene is exported as given; anything else is wrapped in a scene for the call.
  const own = !mesh.isScene;
  const scene = own ? new THREE.Scene() : mesh;
  if (own) {
    scene.name = name || mesh.name;
    scene.add(mesh);
  }
  const exporter = new GLTFExporter();
  const result = await exporter.parseAsync(scene, { binary: true, animations, onlyVisible: false });
  if (own) scene.remove(mesh);
  return new Uint8Array(result);
}
