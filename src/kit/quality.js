// ---------- quality: Auto / Low / Medium / High, and helpers that keep draw calls down ----------
// Auto starts at Medium (Low on phones), moves up once if a match runs smoothly for 12 s, and after its first
// step down it only ever steps down. The player's pick is saved in this browser.
import * as THREE from 'three';
import { IS_MOBILE } from './config.js';

// pr: the pixel-ratio cap (a phone's 3x screen at 1x looks fine and costs a ninth); sh: shadows; map: shadow map size
// draw: a scale the game reads for its own extras (particles, decals, far props); dist: a view-distance scale
export const LEVELS = {
  low: { pr: 1, sh: false, map: 512, draw: 0.4, dist: 0.6 },
  med: { pr: IS_MOBILE ? 1.25 : 1.5, sh: true, map: 1024, draw: 0.7, dist: 0.8 },
  high: { pr: 2, sh: true, map: 2048, draw: 1, dist: 1 },
};
const KEY = 'nk-quality';

export function createQuality(renderer, { onChange } = {}) {
  const Q = {
    pick: localStorage.getItem(KEY) || 'auto', level: '', fps: 60, onChange,
    _t: 0, _n: 0, _down: false, _up: 0,
  };
  Q.set = pick => { Q.pick = pick; localStorage.setItem(KEY, pick); Q.apply(pick === 'auto' ? (IS_MOBILE ? 'low' : 'med') : pick); Q._down = false; Q._up = 0; };
  Q.apply = level => {
    if (Q.level === level) return; Q.level = level; const L = LEVELS[level];
    renderer.setPixelRatio(Math.min(devicePixelRatio, L.pr));
    const shChanged = renderer.shadowMap.enabled !== L.sh; renderer.shadowMap.enabled = L.sh;
    Q.onChange && Q.onChange(level, L, shChanged); // the game resizes its shadow map and flips materials' needsUpdate when shChanged
  };
  Q.L = () => LEVELS[Q.level];
  // call once a frame while a match runs
  Q.tick = (dt, inMatch = true) => {
    const now = performance.now(); // real time, not dt: the game caps dt, which would make a slow device look faster than it is
    if (!inMatch) { Q._t = 0; Q._n = 0; return; } // loading or in a menu: nothing to judge
    if (!Q._n++) { Q._t = now; return; } const sec = (now - Q._t) / 1000; if (sec < 4) return;
    Q.fps = (Q._n - 1) / sec; Q._n = 0; if (Q.pick !== 'auto') return;
    if (Q.fps < 45 && Q.level !== 'low') { Q._down = true; Q._up = 0; Q.apply(Q.level === 'high' ? 'med' : 'low'); }
    else if (!Q._down && Q.level !== 'high' && Q.fps > 58) { if (++Q._up >= 3) { Q._up = 0; Q.apply(Q.level === 'low' ? 'med' : 'high'); } }
    else Q._up = 0;
  };
  Q.set(Q.pick);
  return Q;
}

// renderer with sensible defaults for every device; antialias is off on phones (the 2x+ screen already smooths edges)
export function createRenderer(canvas) {
  const r = new THREE.WebGLRenderer({ canvas, antialias: !IS_MOBILE, powerPreference: 'high-performance', stencil: false });
  r.outputColorSpace = THREE.SRGBColorSpace; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1;
  r.shadowMap.type = THREE.PCFShadowMap; // r187 folded PCFSoft into PCF
  return r;
}

// ---------- draw-call savers ----------
// Many copies of one mesh: one draw call. transforms: [{ p: [x,y,z], r: [x,y,z], s: number | [x,y,z] }]
const M = new THREE.Matrix4(), P = new THREE.Vector3(), S = new THREE.Vector3(), Qt = new THREE.Quaternion(), E = new THREE.Euler();
export function instanced(geometry, material, transforms, { shadows = true } = {}) {
  const m = new THREE.InstancedMesh(geometry, material, transforms.length);
  transforms.forEach((t, i) => { P.fromArray(t.p); E.set(...(t.r || [0, 0, 0])); Qt.setFromEuler(E); typeof t.s === 'number' ? S.setScalar(t.s) : S.fromArray(t.s || [1, 1, 1]); m.setMatrixAt(i, M.compose(P, Qt, S)); if (t.c !== undefined) m.setColorAt(i, new THREE.Color(t.c)); });
  m.instanceMatrix.needsUpdate = true; m.castShadow = m.receiveShadow = shadows; m.computeBoundingSphere();
  return m;
}
// Everything under a group that never moves, merged into as few meshes as it takes. Returns a new group; the old one can be dropped.
//   bake: materials that are one plain color (no texture, not see-through, not shiny, not glowing) are painted onto the corners
//         instead, and all share ONE material: a house of 150 paints and woods draws in a handful of calls
//   cell: also split by place, so what is out of sight is not drawn. A number (cells that many units wide) or c => 'a name for where c is'. Each merged mesh keeps its cell's name in userData.cell
// mergeStaticAsync does the same in small steps: pass tick, an async function it awaits between steps (see slicer below).
let BAKED = null;
export const bakedMaterial = () => BAKED || (BAKED = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }));
const isPlain = m => m.isMeshStandardMaterial && !m.map && !m.normalMap && !m.roughnessMap && !m.metalnessMap && !m.emissiveMap && !m.alphaMap && !m.transparent && !m.vertexColors && m.metalness === 0 && m.side === THREE.FrontSide && m.emissive.getHex() === 0 && m.opacity === 1;
function* mergeSteps(group, { bake = false, cell = 0 } = {}) {
  group.updateMatrixWorld(true); const parts = new Map(), meshes = [], v = new THREE.Vector3(), nm = new THREE.Matrix3(), box = new THREE.Box3(), c = new THREE.Vector3();
  group.traverse(o => { if (o.isMesh && !o.isInstancedMesh && !Array.isArray(o.material) && o.geometry.attributes.position) meshes.push(o); });
  for (const o of meshes) {
    const g = o.geometry, pa = g.attributes.position, na = g.attributes.normal, ua = g.attributes.uv, n = pa.count, W = o.matrixWorld;
    const baked = bake && isPlain(o.material), mat = baked ? bakedMaterial() : o.material;
    let where = ''; if (cell) { if (!g.boundingBox) g.computeBoundingBox(); box.copy(g.boundingBox).applyMatrix4(W).getCenter(c); where = typeof cell === 'function' ? cell(c) : `${Math.floor(c.x / cell)},${Math.floor(c.y / cell)},${Math.floor(c.z / cell)}`; }
    const key = mat.uuid + '|' + where; let e = parts.get(key); if (!e) parts.set(key, e = { mat, baked, where, pos: [], nor: [], ext: [], idx: [], count: 0, tris: 0, cast: false, recv: false });
    // read each corner through its attribute, so packed (quantized) models come out at their true size
    const P = new Float32Array(n * 3); let N = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { v.fromBufferAttribute(pa, i).applyMatrix4(W); P[i * 3] = v.x; P[i * 3 + 1] = v.y; P[i * 3 + 2] = v.z; }
    if (na) { nm.getNormalMatrix(W); for (let i = 0; i < n; i++) { v.fromBufferAttribute(na, i).applyMatrix3(nm).normalize(); N[i * 3] = v.x; N[i * 3 + 1] = v.y; N[i * 3 + 2] = v.z; } }
    else { const t = new THREE.BufferGeometry(); t.setAttribute('position', new THREE.BufferAttribute(P, 3)); if (g.index) t.setIndex(g.index); t.computeVertexNormals(); N = t.attributes.normal.array; }
    let X; if (baked) { X = new Float32Array(n * 3); const col = o.material.color; for (let i = 0; i < n; i++) { X[i * 3] = col.r; X[i * 3 + 1] = col.g; X[i * 3 + 2] = col.b; } }
    else { X = new Float32Array(n * 2); if (ua) for (let i = 0; i < n; i++) { X[i * 2] = ua.getX(i); X[i * 2 + 1] = ua.getY(i); } }
    const src = g.index ? g.index.array : null, m = src ? src.length : n, I = new Uint32Array(m); for (let i = 0; i < m; i++) I[i] = (src ? src[i] : i) + e.count;
    e.pos.push(P); e.nor.push(N); e.ext.push(X); e.idx.push(I); e.count += n; e.tris += m; e.cast ||= o.castShadow; e.recv ||= o.receiveShadow;
    yield;
  }
  const out = new THREE.Group(); out.name = (group.name || 'static') + '-merged';
  const join = (list, len, T = Float32Array) => { const a = new T(len); let at = 0; for (const x of list) { a.set(x, at); at += x.length; } return a; };
  for (const e of parts.values()) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(join(e.pos, e.count * 3), 3)); g.setAttribute('normal', new THREE.BufferAttribute(join(e.nor, e.count * 3), 3));
    if (e.baked) g.setAttribute('color', new THREE.BufferAttribute(join(e.ext, e.count * 3), 3)); else g.setAttribute('uv', new THREE.BufferAttribute(join(e.ext, e.count * 2), 2));
    g.setIndex(new THREE.BufferAttribute(join(e.idx, e.tris, e.count > 65535 ? Uint32Array : Uint16Array), 1)); g.computeBoundingSphere(); g.computeBoundingBox();
    const m = new THREE.Mesh(g, e.mat); m.castShadow = e.cast; m.receiveShadow = e.recv; m.userData.cell = e.where; out.add(m); // the cell's name: a game can hide whole places it knows are out of sight
    yield;
  }
  return out;
}
export function mergeStatic(group, opts) { const it = mergeSteps(group, opts); let r = it.next(); while (!r.done) r = it.next(); return r.value; }
export async function mergeStaticAsync(group, opts, tick) { const it = mergeSteps(group, opts); let r = it.next(); while (!r.done) { await tick(); r = it.next(); } return r.value; }
// Long jobs without a frozen screen: const tick = slicer(); then `await tick()` often inside the job. It lets the page draw and
// hear the player whenever the job has held it for `ms`. (A message, not a timer: timers crawl in a hidden tab.)
export function slicer(ms = 10) {
  const ch = new MessageChannel(); let t0 = performance.now(), go = null; ch.port1.onmessage = () => { const g = go; go = null; t0 = performance.now(); g && g(); };
  return () => performance.now() - t0 < ms ? undefined : new Promise(r => { go = r; ch.port2.postMessage(0); });
}
// a small on-screen meter: fps, draw calls, triangles (toggle with ?stats=1 or F3)
export function statsMeter(renderer, quality) {
  const d = document.createElement('div'); d.id = 'nk-stats'; document.body.appendChild(d); let on = new URLSearchParams(location.search).has('stats'), t = 0;
  addEventListener('keydown', e => { if (e.code === 'F3') { on = !on; e.preventDefault(); } });
  return dt => { d.style.display = on ? 'block' : 'none'; if (!on || (t += dt) < 0.5) return; t = 0; const i = renderer.info.render; d.textContent = `${quality.fps.toFixed(0)} fps · ${quality.level}${quality.pick === 'auto' ? ' (auto)' : ''} · ${i.calls} draws · ${(i.triangles / 1000).toFixed(0)}k tris`; };
}
