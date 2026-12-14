// ---------- quality: Auto / Low / Medium / High, and helpers that keep draw calls down ----------
// Auto starts at Medium (Low on phones), moves up once if a match runs smoothly for 12 s, and after its first
// step down it only ever steps down. The player's pick is saved in this browser.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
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
    Q._t += dt; Q._n++; if (Q._t < 4) return;
    Q.fps = Q._n / Q._t; Q._t = 0; Q._n = 0; if (Q.pick !== 'auto' || !inMatch) return;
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
// Everything under a group that never moves, merged into one mesh per material. Returns a new group; the old one can be dropped.
export function mergeStatic(group) {
  group.updateMatrixWorld(true); const byMat = new Map();
  group.traverse(o => {
    if (!o.isMesh || o.isInstancedMesh || Array.isArray(o.material)) return;
    const g = o.geometry.clone(); for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    // packed (quantized) models keep whole numbers: unpack to plain floats first, or moving them into place wrecks them and they can't be joined
    for (const k of Object.keys(g.attributes)) { const a = g.attributes[k]; if (a.array instanceof Float32Array && !a.isInterleavedBufferAttribute) continue; const f = new Float32Array(a.count * a.itemSize); for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) f[i * a.itemSize + c] = a.getComponent(i, c); g.setAttribute(k, new THREE.BufferAttribute(f, a.itemSize)); }
    if (!g.attributes.normal) g.computeVertexNormals(); if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.applyMatrix4(o.matrixWorld);
    if (!g.index) g.setIndex([...Array(g.attributes.position.count).keys()]);
    const key = o.material.uuid; if (!byMat.has(key)) byMat.set(key, { mat: o.material, geos: [], cast: false, recv: false });
    const e = byMat.get(key); e.geos.push(g); e.cast ||= o.castShadow; e.recv ||= o.receiveShadow;
  });
  const out = new THREE.Group(); out.name = (group.name || 'static') + '-merged';
  for (const { mat, geos, cast, recv } of byMat.values()) { const g = mergeGeometries(geos, false); if (!g) continue; const m = new THREE.Mesh(g, mat); m.castShadow = cast; m.receiveShadow = recv; out.add(m); }
  return out;
}
// a small on-screen meter: fps, draw calls, triangles (toggle with ?stats=1 or F3)
export function statsMeter(renderer, quality) {
  const d = document.createElement('div'); d.id = 'nk-stats'; document.body.appendChild(d); let on = new URLSearchParams(location.search).has('stats'), t = 0;
  addEventListener('keydown', e => { if (e.code === 'F3') { on = !on; e.preventDefault(); } });
  return dt => { d.style.display = on ? 'block' : 'none'; if (!on || (t += dt) < 0.5) return; t = 0; const i = renderer.info.render; d.textContent = `${quality.fps.toFixed(0)} fps · ${quality.level}${quality.pick === 'auto' ? ' (auto)' : ''} · ${i.calls} draws · ${(i.triangles / 1000).toFixed(0)}k tris`; };
}
