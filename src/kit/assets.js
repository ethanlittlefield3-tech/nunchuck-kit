// ---------- assets: load models, textures and animations from assets/ (copied next to index.html by the build) ----------
//   const crate = await model('assets/models/kenney/crate.glb');  scene.add(crate.clone());
//   const hero = await model('assets/models/hero.glb'); const anim = animator(hero); anim.play('Walk');
//   const wood = texture('assets/textures/wood_diff_1k.jpg', { repeat: [4, 4] });
// Every file in assets/ must be CC0 (or a license we wrote down) and listed in assets/LICENSES.md.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { CONFIG } from './config.js';

// a model from the studio library by its catalog path: await lib('kenney-furniture/loungeSofa.glb')
export const libUrl = path => CONFIG.library + path;
export const lib = (path, opts) => model(libUrl(path), opts);
export const catalog = () => fetch(libUrl('catalog.json')).then(r => r.json());
// scale a model so it stands `height` metres tall with its feet at y = 0
export function fitHeight(obj, height) { const b = new THREE.Box3().setFromObject(obj), h = b.max.y - b.min.y || 1; obj.scale.multiplyScalar(height / h); obj.updateMatrixWorld(true); const b2 = new THREE.Box3().setFromObject(obj); obj.position.y -= b2.min.y; return obj; }

const gltf = new GLTFLoader(), tex = new THREE.TextureLoader(), cache = new Map();
const ready = (g, shadows = true) => { g.scene.traverse(o => { if (o.isMesh) { o.castShadow = shadows === true; o.receiveShadow = true; } }); g.scene.userData.clips = g.animations; return g.scene; };
// a model, loaded once however often it is asked for. Returns a fresh copy each call (skinned meshes cloned properly)
export async function model(url, { shadows = true } = {}) {
  if (!cache.has(url)) cache.set(url, gltf.loadAsync(url).then(g => ready(g, shadows)));
  const src = await cache.get(url), copy = cloneSkinned(src); copy.userData.clips = src.userData.clips; return copy;
}
// Load many models for a loading bar: onProgress(0..1). The files are fetched side by side but opened ONE at a time, and
// with tick (kit's slicer) the page keeps drawing in between: fifty files landing at once no longer freeze it.
export async function preload(urls, onProgress, tick) {
  const need = [...new Set(urls)].filter(u => !cache.has(u)); let n = 0;
  const bufs = need.map(u => fetch(u).then(r => { if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.arrayBuffer(); })); bufs.forEach(p => p.catch(() => { }));
  for (let i = 0; i < need.length; i++) {
    const buf = await bufs[i], p = gltf.parseAsync(buf, THREE.LoaderUtils.extractUrlBase(need[i])).then(ready);
    cache.set(need[i], p); await p; onProgress && onProgress(++n / need.length); if (tick) await tick();
  }
  onProgress && onProgress(1);
}
export function texture(url, { repeat, srgb = true } = {}) {
  const t = tex.load(url); if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...repeat); } t.anisotropy = 4; return t;
}
// animations from the model's own clips (Mixamo, Quaternius and Kenney characters all carry them). Call anim.update(dt) every frame.
export function animator(obj, clips = obj.userData.clips || []) {
  const mixer = new THREE.AnimationMixer(obj), acts = new Map(clips.map(c => [c.name, mixer.clipAction(c)])); let cur = null;
  return {
    names: [...acts.keys()],
    has: name => acts.has(name),
    play(name, fade = 0.2, once = false) { const a = acts.get(name); if (!a || a === cur) return; a.reset().setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity); a.clampWhenFinished = once; a.play(); if (cur) cur.crossFadeTo(a, fade, false); cur = a; },
    update: dt => mixer.update(dt), mixer,
  };
}

// a ready material from a library texture set: libMaterial('oak_veneer_01', { repeat: [4, 4] })
export function libMaterial(name, { repeat = [1, 1], color, normalScale = 1 } = {}) {
  const base = `textures/${name}/${name}_`, o = { repeat };
  const m = new THREE.MeshStandardMaterial({ map: texture(libUrl(base + 'diff_1k.jpg'), o), normalMap: texture(libUrl(base + 'nor_1k.jpg'), { ...o, srgb: false }), roughnessMap: texture(libUrl(base + 'rough_1k.jpg'), { ...o, srgb: false }), roughness: 1, metalness: 0 });
  m.normalScale.setScalar(normalScale); if (color !== undefined) m.color.set(color); return m;
}
// a library sky for lighting (reflections and soft fill): await libSky(renderer, scene, 'meadow_2', { background: true })
export async function libSky(renderer, scene, name, { background = false, intensity = 1 } = {}) {
  const hdr = await new HDRLoader().loadAsync(libUrl(`hdri/${name}_1k.hdr`)); hdr.mapping = THREE.EquirectangularReflectionMapping;
  const pm = new THREE.PMREMGenerator(renderer), env = pm.fromEquirectangular(hdr).texture; pm.dispose();
  scene.environment = env; scene.environmentIntensity = intensity; if (background) { scene.background = hdr; scene.backgroundBlurriness = 0.1; } else hdr.dispose();
  return env;
}
