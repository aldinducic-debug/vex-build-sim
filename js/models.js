// Real VEX part models: STEP files from parts/ converted to compressed GLB in models/.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
export const manifest = {};
const pending = new Map();

// Served next to the page when run from the repo; otherwise straight from the public GitHub repo via jsDelivr.
const BASES = ['models/', 'https://cdn.jsdelivr.net/gh/aldinducic-debug/vex-build-sim@main/models/'];
let base = BASES[0];
// Some hosts serve only text files: there the models come as base64 JSON packs (tools/pack-models.js).
let packIndex = null; const packs = new Map();
export async function loadManifest() {
  for (const b of BASES) {
    try { const r = await fetch(b + 'manifest.json'); if (!r.ok) continue; Object.assign(manifest, await r.json()); base = b; break; } catch { /* try the next place */ }
  }
  const first = Object.keys(manifest)[0];
  if (first) {
    let glb = false; try { glb = (await fetch(url(first), { method: 'HEAD' })).ok; } catch { }
    if (!glb) try { const r = await fetch(base + 'packs/index.json'); if (r.ok) packIndex = await r.json(); } catch { }
  }
  return manifest;
}
const url = name => base + name.split('/').map(encodeURIComponent).join('/') + '.glb';
function fromPack(name) {
  const f = packIndex[name]; if (!f) return Promise.reject(new Error('not packed'));
  if (!packs.has(f)) packs.set(f, fetch(base + 'packs/' + f).then(r => r.json()));
  return packs.get(f).then(items => {
    const bin = atob(items[name]), buf = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
    return loader.parseAsync(buf.buffer, '');
  });
}

// One geometry per model: float positions and normals, a colour per vertex from each material, inches.
export function loadModel(name) {
  if (!manifest[name]) return Promise.resolve(null);
  if (!pending.has(name)) pending.set(name, (packIndex ? fromPack(name) : loader.loadAsync(url(name))).then(g => {
    const parts = [];
    g.scene.updateMatrixWorld(true);
    g.scene.traverse(o => {
      if (!o.isMesh) return;
      const src = o.geometry, n = src.attributes.position.count, out = new THREE.BufferGeometry();
      const pos = new Float32Array(n * 3), v = new THREE.Vector3();
      for (let i = 0; i < n; i++) { v.fromBufferAttribute(src.attributes.position, i).applyMatrix4(o.matrixWorld); v.toArray(pos, i * 3); }
      out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      const c = o.material.color || new THREE.Color(0xbbbbbb), col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) c.toArray(col, i * 3);
      out.setAttribute('color', new THREE.BufferAttribute(col, 3));
      out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2).fill(0.02), 2));
      if (src.index) out.setIndex(Array.from(src.index.array));
      out.computeVertexNormals();
      parts.push(out);
    });
    const geo = parts.length > 1 ? mergeGeometries(parts) : parts[0];
    geo.computeBoundingBox();
    return geo;
  }).catch(e => { console.warn('model', name, e); return null; }));
  return pending.get(name);
}

// Volume of a closed triangle mesh, cubic inches.
export function volume(geo) {
  const p = geo.attributes.position, idx = geo.index, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let s = 0; const n = idx ? idx.count : p.count;
  for (let i = 0; i < n; i += 3) {
    a.fromBufferAttribute(p, idx ? idx.getX(i) : i); b.fromBufferAttribute(p, idx ? idx.getX(i + 1) : i + 1); c.fromBufferAttribute(p, idx ? idx.getX(i + 2) : i + 2);
    s += a.dot(b.cross(c));
  }
  return Math.abs(s / 6);
}
