// ---------- the sample game: a physics playground for up to 7 friends ----------
// Everything here is meant to be replaced. It shows each part of the kit working together:
//   input actions on all three devices, Rapier character + crates, host-authoritative crates with snapshots,
//   client-moved players with interpolation, quality levels, instancing and static merging,
//   and phones as controllers (kit/couch.js): the host moves a phone player's character from its sticks and buttons.
import * as THREE from 'three';
import { CONFIG, TEST } from './kit/config.js';
import { Interp } from './kit/net.js';
import { instanced, mergeStatic } from './kit/quality.js';
import { showResults } from './kit/ui.js';
import { sfx } from './kit/audio.js';
import { lib, animator, fitHeight, libMaterial, libSky } from './kit/assets.js';

// each seat gets a Kenney mini character from the studio library (CC0); the capsule shows until it loads
const CHARS = ['character-male-a', 'character-female-a', 'character-robot', 'character-male-c', 'character-female-c', 'character-alien', 'character-knight'];

const ROUND = +(new URLSearchParams(location.search).get('round') || 120); // seconds a round lasts

// deterministic random from the match seed, so every player builds the same level
export function rng(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export const ACTIONS = {
  jump: { keys: ['Space'], pad: 'A', touch: 'JUMP' },
  shove: { keys: ['KeyE'], mouse: 0, pad: 'RT', touch: 'SHOVE', drag: true },
  sprint: { keys: ['ShiftLeft', 'ShiftRight'], pad: 'LB', touch: 'RUN' },
  pause: { keys: ['Escape'], pad: 'MENU' },
};

export function createGame({ renderer, physics, net, input, quality, hud, settings, couch }) {
  const G = { scene: new THREE.Scene(), cam: new THREE.PerspectiveCamera(70, 1, 0.1, 400), players: new Map(), crates: [], t: 0, snapT: 0, sendT: 0, yaw: 0, pitch: -0.25, running: false, hp: 1, heat: 0, hot: false, shake: 0, scores: {}, endAt: 0, over: false };
  const { scene, cam } = G; const { world, RAPIER } = physics;
  scene.background = new THREE.Color(0x1a2420); scene.fog = new THREE.Fog(0x1a2420, 40, 120);

  // light: one shadowed sun, sky fill
  scene.add(new THREE.HemisphereLight(0xcfe6ff, 0x2a2018, 1.2));
  const sun = new THREE.DirectionalLight(0xffe2c4, 2.4); sun.position.set(20, 30, 12); sun.castShadow = true;
  Object.assign(sun.shadow.camera, { left: -35, right: 35, top: 35, bottom: -35, near: 1, far: 90 }); sun.shadow.bias = -0.0005; scene.add(sun, sun.target);
  G.onQuality = (level, L, shChanged) => {
    sun.shadow.mapSize.set(L.map, L.map); if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
    cam.far = 400 * L.dist; scene.fog.far = 120 * L.dist; cam.updateProjectionMatrix();
    if (shChanged) scene.traverse(o => { if (o.material) o.material.needsUpdate = true; });
  };

  // ----- the level: same on every machine. Built from boxes, then merged into a few draw calls -----
  G.build = seed => {
    const R = rng(seed), lvl = new THREE.Group(), mat = c => new THREE.MeshStandardMaterial({ color: c, roughness: 0.85 });
    const floorM = TEST ? mat(0x2f3d35) : libMaterial('herringbone_concrete_tile_03', { repeat: [24, 24], color: 0x9aa79c }), wallM = mat(0x46564c), accent = mat(0xff6a2b);
    const box = (w, h, d, x, y, z, m = wallM, ry = 0, rx = 0) => { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); b.position.set(x, y, z); b.rotation.set(rx, ry, 0); b.castShadow = b.receiveShadow = true; lvl.add(b); physics.staticBox({ mesh: b }); return b; };
    box(60, 1, 60, 0, -0.5, 0, floorM);
    for (const [x, z, w, d] of [[0, -30, 60, 1], [0, 30, 60, 1], [-30, 0, 1, 60], [30, 0, 1, 60]]) box(w, 3, d, x, 1.5, z);
    box(8, 0.5, 14, -12, 1.8, -6, wallM, 0, -0.28);          // ramp
    box(8, 3.6, 8, -12, 1.8, -17);                          // platform the ramp leads to
    for (let i = 0; i < 6; i++) box(6, 0.4 * (i + 1), 1.2, 12, 0.2 * (i + 1), -4 - i * 1.2, i % 2 ? wallM : accent); // stairs
    box(6, 2.4, 6, 12, 1.2, -13);
    for (let i = 0; i < 5; i++) box(1.2, 0.8, 1.2, -4 + i * 2.2, 0.4 + (i % 2) * 0.1, 14, accent); // stepping blocks
    if (!TEST) libSky(renderer, scene, 'meadow_2', { intensity: 0.45 }).catch(e => console.warn('[game] sky', e)); // soft light and reflections from a Poly Haven sky
    const merged = mergeStatic(lvl); scene.add(merged); G.level = merged;
    // decoration: 80 pillars round the edge, one draw call
    const tr = []; for (let i = 0; i < 80; i++) { const a = (i / 80) * Math.PI * 2, r = 36 + R() * 10; tr.push({ p: [Math.cos(a) * r, 2 + R() * 2, Math.sin(a) * r], s: [1, 1 + R() * 2, 1], r: [0, R() * 3, 0] }); }
    scene.add(instanced(new THREE.CylinderGeometry(0.6, 0.9, 4, 7), mat(0x55665c), tr));
    // crates: the host simulates them, everyone else holds kinematic copies
    const crateM = mat(0xc08a4a), crateG = new THREE.BoxGeometry(1, 1, 1);
    for (let i = 0; i < 24; i++) {
      const m = new THREE.Mesh(crateG, crateM); m.castShadow = m.receiveShadow = true; scene.add(m);
      const pos = [-6 + (i % 4) * 1.05, 0.5 + Math.floor(i / 8) * 1.02, -2 + Math.floor((i % 8) / 4) * 1.05];
      m.position.fromArray(pos);
      const body = physics.box({ mesh: m, size: [1, 1, 1], pos, mass: 8, kinematic: !net.host });
      G.crates.push({ m, body, interp: new Interp(110), home: pos });
    }
  };

  // ----- players -----
  const capG = new THREE.CapsuleGeometry(0.4, 1.0, 4, 10), noseG = new THREE.BoxGeometry(0.25, 0.2, 0.4);
  function tag(name, color) {
    const c = document.createElement('canvas'); c.width = 256; c.height = 64; const x = c.getContext('2d');
    x.font = '700 36px Oxanium, sans-serif'; x.textAlign = 'center'; x.lineWidth = 6; x.strokeStyle = '#0E1512'; x.strokeText(name, 128, 44); x.fillStyle = '#' + color.toString(16).padStart(6, '0'); x.fillText(name, 128, 44);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true })); s.scale.set(2, 0.5, 1); s.position.y = 1.55; s.renderOrder = 5; return s;
  }
  function addPlayer(p) {
    const g = new THREE.Group(); let body = new THREE.Mesh(capG, new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.5 })); body.castShadow = true; g.add(body);
    let nose = new THREE.Mesh(noseG, new THREE.MeshStandardMaterial({ color: 0x0e1512 })); nose.position.set(0, 0.45, -0.4); g.add(nose);
    if (p.id !== net.myId) g.add(tag(p.name, p.color)); scene.add(g);
    const P = { id: p.id, g, interp: new Interp(110), x: 0, y: 0, z: 0, yaw: 0, prev: new THREE.Vector3(), spd: 0 };
    // a ring in the player's color at their feet, then their character
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.38, 0.5, 24), new THREE.MeshBasicMaterial({ color: p.color })); ring.rotation.x = -Math.PI / 2; ring.position.y = -0.88; g.add(ring);
    const seat = Math.max(0, [...net.players.keys()].indexOf(p.id));
    if (!TEST) lib(`kenney-mini-characters/${CHARS[seat % CHARS.length]}.glb`).then(obj => {
      if (!G.players.has(p.id)) return; fitHeight(obj, 1.6); obj.position.y -= 0.9; obj.rotation.y = Math.PI; // Kenney faces +Z, our forward is -Z
      g.add(obj); body.visible = false; nose.visible = false; P.anim = animator(obj); P.anim.play('idle');
    }, e => console.warn('[game] character model', e));
    if (net.host && p.pad) { const a = (seat / CONFIG.maxPlayers) * Math.PI * 2; P.ch = physics.character({ pos: [Math.cos(a) * 8, 0.2, Math.sin(a) * 8 + 6] }); P.yaw = a; P.heat = 0; } // a phone player: the host moves it
    else if (net.host && p.id !== net.myId) P.kin = physics.world.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased().setTranslation(0, -50, 0)), physics.world.createCollider(RAPIER.ColliderDesc.capsule(0.5, 0.4), P.kin);
    G.players.set(p.id, P); return P;
  }
  function dropPlayer(id) { const P = G.players.get(id); if (!P) return; scene.remove(P.g); if (P.kin) physics.world.removeRigidBody(P.kin); if (P.ch) P.ch.free(); G.players.delete(id); }
  const syncRoster = () => { for (const p of net.players.values()) if (!G.players.has(p.id)) addPlayer(p); for (const id of [...G.players.keys()]) if (!net.players.has(id)) dropPlayer(id); };

  // ----- network -----
  // host: hears every player's position and shove; clients: hear snapshots. The host hears its own sends too.
  net.on('msg', (from, m) => {
    if (!G.running) return;
    if (m.t === 'me') { const P = G.players.get(from); if (P && from !== net.myId) { P.interp.push(m); P.last = m; } }
    if (m.t === 'shove') shove(from, m);
  });
  net.on('hostmsg', m => {
    if (!G.running) return;
    if (m.t === 'feed') { hud.feed(m.html); return; }
    if (m.t === 'score') { G.scores = m.s; return; }
    if (m.t === 'end') { roundOver(m.rows); return; }
    if (m.t === 'again') { showResults.close && showResults.close(); G.over = false; G.endAt = performance.now() + m.dur * 1000; G.scores = {}; G.hp = 1; hud.feed('New round!'); return; }
    if (m.t !== 'snap' || net.host) return;
    const now = performance.now();
    for (const [id, x, y, z, yaw] of m.p) { if (id === net.myId) continue; const P = G.players.get(id); if (P) P.interp.push({ x, y, z, yaw }, now); }
    m.c.forEach((c, i) => { const C = G.crates[i]; if (C) C.interp.push(c, now); });
  });
  net.on('roster', () => G.running && syncRoster());
  net.on('join', id => { if (G.running && net.started) net.sendTo(id, { t: 'start', seed: G.seed, dur: Math.max(5, (G.endAt - performance.now()) / 1000) }); }); // late joiners jump straight in
  net.on('join', id => G.running && net.host && net.broadcast({ t: 'feed', html: `<b>${esc(name(id))}</b> joined` }));
  net.on('leave', id => G.running && net.host && net.broadcast({ t: 'feed', html: `${esc(G.names[id] || 'A player')} left` }));
  const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
  G.names = {}; const name = id => (G.names[id] = (net.players.get(id) || {}).name || G.names[id] || 'Player');
  // the host scores every shove: a point per crate it moves
  function shove(from, m) {
    if (!net.host || G.over) return; let hits = 0;
    for (const C of G.crates) { const t = C.body.translation(), dx = t.x - m.x, dz = t.z - m.z, d = Math.hypot(dx, dz); if (d > 3 || Math.abs(t.y - m.y) > 2.5) continue; if ((dx * m.dx + dz * m.dz) / (d || 1) < 0.3) continue; C.body.applyImpulse({ x: m.dx * 70, y: 35, z: m.dz * 70 }, true); hits++; }
    const sc = G.scores[from] ||= { score: 0, shoves: 0, best: 0 }; sc.shoves++; sc.score += hits; sc.best = Math.max(sc.best, hits);
    net.broadcast({ t: 'score', s: G.scores });
    if (hits >= 3) net.broadcast({ t: 'feed', html: `<b>${esc(name(from))}</b> sent ${hits} crates flying` });
    return hits;
  }
  const rowsNow = () => [...net.players.values()].map(p => { const s = G.scores[p.id] || { score: 0, shoves: 0, best: 0 }; return { id: p.id, name: p.name, color: p.color, score: s.score, stats: { Shoves: s.shoves, 'Best shove': s.best } }; });
  async function roundOver(rows) {
    if (G.over) return; G.over = true; input.unlockPointer(); sfx('ding');
    const pick = await showResults({ title: 'Round over', subtitle: 'Crate shove', rows, input, canReplay: net.host, you: net.myId });
    if (pick === 'again' && net.host) { resetCrates(); G.scores = {}; G.over = false; G.endAt = performance.now() + ROUND * 1000; net.broadcast({ t: 'again', dur: ROUND }); }
    else if (pick === 'leave') { net.leave(); location.href = location.pathname; }
    else if (pick !== 'closed') G.over = false;
  }
  function resetCrates() { for (const C of G.crates) { C.body.setTranslation({ x: C.home[0], y: C.home[1], z: C.home[2] }, true); C.body.setRotation({ x: 0, y: 0, z: 0, w: 1 }, true); C.body.setLinvel({ x: 0, y: 0, z: 0 }, true); C.body.setAngvel({ x: 0, y: 0, z: 0 }, true); } }

  // ----- start -----
  G.start = ({ seed, dur = ROUND }) => {
    G.endAt = performance.now() + dur * 1000; for (const p of net.players.values()) name(p.id);
    G.seed = seed; G.build(seed); syncRoster(); G.running = true; document.body.classList.add('nk-ingame');
    const i = [...net.players.keys()].indexOf(net.myId), a = (i / CONFIG.maxPlayers) * Math.PI * 2;
    G.me = physics.character({ pos: [Math.cos(a) * 8, 0.2, Math.sin(a) * 8 + 6] }); G.yaw = a;
    input.wantLock = true; input.showTouch(true);
  };

  const lerpP = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k, z: a.z + (b.z - a.z) * k, yaw: a.yaw + (((b.yaw - a.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * k });
  const Qa = new THREE.Quaternion(), Qb = new THREE.Quaternion();
  const lerpC = (a, b, k) => { Qa.fromArray(a, 3); Qb.fromArray(b, 3); Qa.slerp(Qb, k); return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k, Qa.x, Qa.y, Qa.z, Qa.w]; };
  const r3 = v => Math.round(v * 1000) / 1000;

  // ----- every frame -----
  // draw false: a step nobody will see (a slow machine catching up on its clock): everything but the picture
  G.frame = (dt, draw = true) => {
    if (!G.running) return;
    G.t += dt;
    // look
    G.yaw -= input.look.x; G.pitch = Math.max(-1.2, Math.min(0.5, G.pitch - input.look.y));
    // move my own character, in my own world, right away
    const fx = -Math.sin(G.yaw), fz = -Math.cos(G.yaw), speed = input.down('sprint') ? 9 : 5.5;
    const vx = (fx * input.move.y + -fz * input.move.x) * speed, vz = (fz * input.move.y + fx * input.move.x) * speed;
    const jump = input.pressed('jump') ? 8 : 0; let jumped = jump;
    // phone players (host only): the same moves, from the phone's stick and buttons
    const phones = []; if (net.host && couch) for (const P of G.players.values()) {
      const pad = P.ch && couch.pad(P.id); if (!pad) continue;
      P.yaw -= pad.look.x; const px = -Math.sin(P.yaw), pz = -Math.cos(P.yaw), sp = pad.down('sprint') ? 9 : 5.5;
      phones.push({ P, pad, px, pz, vx: (px * pad.move.y + -pz * pad.move.x) * sp, vz: (pz * pad.move.y + px * pad.move.x) * sp, jump: pad.pressed('jump') ? 8 : 0 });
    }
    physics.step(dt, step => {
      G.me.move(vx, vz, step, jumped); jumped = 0;
      for (const o of phones) { o.P.ch.move(o.vx, o.vz, step, o.jump); o.jump = 0; }
      if (net.host) for (const P of G.players.values()) if (P.kin && P.last) P.kin.setNextKinematicTranslation({ x: P.last.x, y: P.last.y + 0.9, z: P.last.z });
    });
    const f = G.me.feet();
    for (const { P, pad, px, pz } of phones) {
      const pf = P.ch.feet(); if (pf.y < -20) P.ch.teleport(0, 3, 0);
      P.last = { x: r3(pf.x), y: r3(pf.y), z: r3(pf.z), yaw: r3(P.yaw) }; P.g.position.set(pf.x, pf.y + 0.9, pf.z); P.g.rotation.y = P.yaw;
      P.heat = Math.max(0, P.heat - dt * 0.35);
      if (pad.pressed('shove') && P.heat < 0.7) { P.heat += 0.3; const hits = shove(P.id, { x: pf.x, y: pf.y, z: pf.z, dx: px, dz: pz }); couch.vibrate(P.id, hits ? 60 : 20); }
      const sc = G.scores[P.id]; couch.status(P.id, { msg: G.over ? 'Round over' : `Score ${sc ? sc.score : 0} · ${Math.max(0, Math.ceil((G.endAt - performance.now()) / 1000))} s`, hp: 1 - P.heat });
    }
    // shoving heats you up; overheat and you wait until you cool to half
    G.heat = Math.max(0, G.heat - dt * 0.35); if (G.hot && G.heat < 0.5) G.hot = false;
    if (input.pressed('shove')) {
      if (G.hot) sfx('buzz', 0.5);
      else { net.send({ t: 'shove', x: f.x, y: f.y, z: f.z, dx: fx, dz: fz }); input.rumble(0.4, 0.3, 90); sfx('thud'); hud.hit(); G.shake = 0.25; G.heat += 0.3; if (G.heat >= 1) { G.heat = 1; G.hot = true; hud.feed('Overheated: cool down'); } }
    }
    // landing hard hurts (a stand-in for whatever damages players in your game)
    if (G.me.grounded && G.lastVy < -14) { G.hp = Math.max(0, G.hp + (G.lastVy + 14) * 0.04); input.rumble(0.7, 0.4, 160); G.shake = 0.5; if (G.hp <= 0) { G.me.teleport(0, 3, 0); G.hp = 1; hud.feed('You got scrapped. Back in!'); } }
    G.lastVy = G.me.vy; G.hp = Math.min(1, G.hp + dt * 0.02);
    // HUD: bars, compass with a dot per friend, the shove prompt, the round clock
    hud.bar('hp', { label: 'Health', color: '#9dff5a' }).set(G.hp); hud.bar('heat', { label: G.hot ? 'Overheated' : 'Heat', color: '#ff6a2b', high: true }).set(G.heat);
    const marks = []; for (const P of G.players.values()) if (P.id !== net.myId) { const p = net.players.get(P.id); marks.push({ yaw: Math.atan2(-(P.g.position.x - f.x), -(P.g.position.z - f.z)), color: p ? p.color : 0xffffff }); }
    hud.compass(G.yaw, marks);
    let near = false; for (const C of G.crates) { const dx = C.m.position.x - f.x, dz = C.m.position.z - f.z, d = Math.hypot(dx, dz); if (d < 2.6 && (dx * fx + dz * fz) / (d || 1) > 0.3) { near = true; break; } }
    hud.prompt(near && !G.hot ? 'shove' : null, 'Shove'); const left = (G.endAt - performance.now()) / 1000; hud.timer(left);
    if (net.host && !G.over && left <= 0) net.broadcast({ t: 'end', rows: rowsNow() });
    const mine = G.players.get(net.myId); if (mine) { mine.g.position.set(f.x, f.y + 0.9, f.z); mine.g.rotation.y = G.yaw; }
    // tell the host where I am, 20 times a second
    if ((G.sendT += dt) > 1 / CONFIG.tickRate) { G.sendT = 0; if (!net.host) net.send({ t: 'me', x: r3(f.x), y: r3(f.y), z: r3(f.z), yaw: r3(G.yaw) }, true); }
    // host: snapshot of everyone and every crate
    if (net.host && net.online && (G.snapT += dt) > 1 / CONFIG.tickRate) {
      G.snapT = 0; const p = [[net.myId, r3(f.x), r3(f.y), r3(f.z), r3(G.yaw)]];
      for (const P of G.players.values()) if (P.last && P.id !== net.myId) p.push([P.id, P.last.x, P.last.y, P.last.z, P.last.yaw]);
      const c = G.crates.map(C => { const t = C.body.translation(), q = C.body.rotation(); return [r3(t.x), r3(t.y), r3(t.z), r3(q.x), r3(q.y), r3(q.z), r3(q.w)]; });
      net.broadcast({ t: 'snap', p, c }, { fast: true, self: false });
    }
    // draw the others where they were 110 ms ago, smoothly
    for (const P of G.players.values()) { if (P.id === net.myId || P.ch) continue; const s = P.interp.sample(lerpP); if (s) { P.g.position.set(s.x, s.y + 0.9, s.z); P.g.rotation.y = s.yaw; } }
    // pick each character's animation from how fast it moves
    for (const P of G.players.values()) {
      if (!P.anim) continue; const v = P.g.position.distanceTo(P.prev) / Math.max(dt, 1e-3), vy = (P.g.position.y - P.prev.y) / Math.max(dt, 1e-3); P.prev.copy(P.g.position);
      P.spd += (v - P.spd) * Math.min(1, dt * 10); P.anim.play(Math.abs(vy) > 2.5 ? 'jump' : P.spd > 7 ? 'sprint' : P.spd > 0.6 ? 'walk' : 'idle'); P.anim.update(dt);
    }
    if (!net.host) for (const C of G.crates) { const s = C.interp.sample(lerpC); if (s) { C.body.setNextKinematicTranslation({ x: s[0], y: s[1], z: s[2] }); C.body.setNextKinematicRotation({ x: s[3], y: s[4], z: s[5], w: s[6] }); } }
    // third-person camera behind and above
    const d = 6, cp = Math.cos(G.pitch);
    cam.position.set(f.x + Math.sin(G.yaw) * d * cp, f.y + 1.6 - Math.sin(G.pitch) * d, f.z + Math.cos(G.yaw) * d * cp);
    cam.lookAt(f.x, f.y + 1.4, f.z);
    if (G.shake > 0 && G.shakeOn) { cam.position.x += (Math.random() - 0.5) * G.shake * 0.3; cam.position.y += (Math.random() - 0.5) * G.shake * 0.3; } G.shake = Math.max(0, G.shake - dt * 2);
    sun.position.set(f.x + 20, 30, f.z + 12); sun.target.position.set(f.x, 0, f.z);
    if (f.y < -20) G.me.teleport(0, 3, 0); // fell out of the world
    if (draw) { renderer.render(scene, cam); G.lastDraws = renderer.info.render.calls; }
  };
  G.stop = () => { G.running = false; document.body.classList.remove('nk-ingame'); input.wantLock = false; input.showTouch(false); input.unlockPointer(); };
  G.onSettings = S => { cam.fov = S.fov; cam.updateProjectionMatrix(); G.shakeOn = S.shake; };
  G.resize = (w, h) => { cam.aspect = w / h; cam.updateProjectionMatrix(); };
  return G;
}
