// ---------- quality: Auto / Low / Medium / High, and helpers that keep draw calls down ----------
// Auto starts at Medium (Low on phones), moves up once if a match runs smoothly for 12 s, and after its first
// step down it only ever steps down (autoq.js has the rules). The player's pick is saved in this browser, per game.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { IS_MOBILE, CONFIG } from './config.js';
import { WINDOW, SHRINK, pace, createAuto } from './autoq.js';

// pr: the pixel-ratio cap (a phone's 3x screen at 1x looks fine and costs a ninth); sh: shadows; map: shadow map size
// px: the most pixels the picture may have, in millions. A 4K screen at full size is four times the work of 1080p for
//     the same game, and no level used to hold it back: Low draws 1080p there, Medium 1440p, High a little under 4K
// draw: a scale the game reads for its own extras (particles, decals, far props); dist: a view-distance scale
export const LEVELS = {
  low: { pr: 1, px: 2.1, sh: false, map: 512, draw: 0.4, dist: 0.6 },
  med: { pr: IS_MOBILE ? 1.25 : 1.5, px: 3.7, sh: true, map: 1024, draw: 0.7, dist: 0.8 },
  high: { pr: 2, px: 6.2, sh: true, map: 2048, draw: 1, dist: 1 },
};
const KEY = 'nk-quality-' + CONFIG.gameId; // per game: every studio game is on one site, and a pick made in one must not follow into the next
const mem = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { } return null; }; // (a browser may refuse storage)

export function createQuality(renderer, { onChange } = {}) {
  const frames = new Float32Array(1024);
  const Q = { pick: mem(KEY) || 'auto', level: '', shrink: 0, fps: 60, onChange, auto: null, _t: 0, _n: 0 };
  Q.set = pick => {
    Q.pick = pick === 'auto' || LEVELS[pick] ? pick : 'auto'; mem(KEY, Q.pick);
    const level = Q.pick === 'auto' ? (IS_MOBILE ? 'low' : 'med') : Q.pick; Q.auto = createAuto(level); Q.shrink = 0; Q.apply(level); Q.fit();
  };
  // the picture's pixel ratio: the screen's own, the level's cap, and no more pixels than the level's budget.
  // Call it when the window changes size too: the budget is in pixels, so a bigger window gets a smaller ratio.
  Q.fit = () => {
    const L = LEVELS[Q.level], area = Math.max(1, innerWidth * innerHeight), r = Math.min(devicePixelRatio || 1, L.pr, Math.sqrt(L.px * 1e6 * SHRINK[Q.shrink] / area));
    if (Math.abs(r - renderer.getPixelRatio()) > 0.004) renderer.setPixelRatio(r);
  };
  Q.apply = level => {
    if (Q.level === level) return; Q.level = level; const L = LEVELS[level];
    Q.fit();
    const shChanged = renderer.shadowMap.enabled !== L.sh; renderer.shadowMap.enabled = L.sh;
    Q.onChange && Q.onChange(level, L, shChanged); // the game resizes its shadow map and flips materials' needsUpdate when shChanged
  };
  Q.L = () => LEVELS[Q.level];
  // call once a frame, before the frame is drawn (a change of picture size clears the canvas: drawn after, the screen would blink)
  Q.tick = (dt, inMatch = true) => {
    if (Q._n < frames.length) frames[Q._n] = dt; Q._n++; Q._t += dt; if (Q._t < WINDOW) return;
    const w = pace(frames, Math.min(Q._n, frames.length)); Q.fps = Q._n / Q._t; Q._t = 0; Q._n = 0; if (Q.pick !== 'auto') return;
    const a = Q.auto.judge(w, inMatch); if (!a) return;
    if (a.level) Q.apply(a.level); else { Q.shrink = a.shrink; Q.fit(); }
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
    const g = o.geometry.clone().applyMatrix4(o.matrixWorld); for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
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
  const d = document.createElement('div'); d.id = 'nk-stats'; document.body.appendChild(d); let on = new URLSearchParams(location.search).has('stats'), t = 0, worst = 0, worstT = 0, shown = 0;
  addEventListener('keydown', e => { if (e.code === 'F3') { on = !on; e.preventDefault(); } });
  // (worst: the longest wait for a frame in the last 5 s. A freeze shows up there when the average hides it)
  return dt => { d.style.display = on ? 'block' : 'none'; worst = Math.max(worst, dt); if ((worstT += dt) > 5) { shown = worst; worst = 0; worstT = 0; } if (!on || (t += dt) < 0.5) return; t = 0; const i = renderer.info.render; const c = renderer.domElement; d.textContent = `${quality.fps.toFixed(0)} fps · worst frame ${Math.round(Math.max(shown, worst) * 1000)} ms · ${quality.level}${quality.pick === 'auto' ? ' (auto)' : ''} ${c.width}×${c.height} · ${i.calls} draws · ${(i.triangles / 1000).toFixed(0)}k tris`; };
}

