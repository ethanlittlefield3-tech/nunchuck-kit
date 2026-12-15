// ---------- audio: one master volume, synthesized UI and hit sounds, and sound files from assets/ ----------
//   sfx('click') · sfx('thud', 0.6) · await loadSound('hit', 'assets/audio/hit.ogg'); sfx('hit')
// The browser only allows sound after the first click, tap, key or button press; the kit unlocks it then.
import { CONFIG } from './config.js';
const A = { ctx: null, master: null, vol: 0.8, buf: new Map() };
function ctx() {
  if (!A.ctx) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return null; A.ctx = new C(); A.master = A.ctx.createGain(); A.master.gain.value = A.vol; A.master.connect(A.ctx.destination); }
  if (A.ctx.state === 'suspended') A.ctx.resume(); return A.ctx;
}
// sounds wait for the first gesture before decoding, so the page never makes an audio context the browser refuses
let unlock; const unlocked = new Promise(r => unlock = r);
for (const ev of ['pointerdown', 'keydown']) addEventListener(ev, () => { ctx(); unlock(); }, { once: true });
export function setVolume(v) { A.vol = v; if (A.master) A.master.gain.value = v; }
// a Kenney interface sound from the library: await libSound('click', 'kenney-interface/click_001.ogg')
export const libSound = (name, path) => loadSound(name, CONFIG.library + 'audio/' + path);
export async function loadSound(name, url) { const b0 = fetch(url).then(r => r.arrayBuffer()); await unlocked; const c = ctx(); if (!c) return; const b = await b0; A.buf.set(name, await c.decodeAudioData(b)); }
// small synthesized sounds so a new game makes noise before it has any sound files
const SYN = {
  click: [['square', 660, 990, 0.05, 0.15]],
  back: [['square', 520, 330, 0.06, 0.12]],
  thud: [['sine', 140, 50, 0.18, 0.7], ['triangle', 90, 40, 0.12, 0.3]],
  ding: [['sine', 880, 880, 0.25, 0.3], ['sine', 1320, 1320, 0.2, 0.15]],
  buzz: [['sawtooth', 160, 120, 0.25, 0.2]],
};
// a game's own synthesized sound: defineSfx('roar', [['sawtooth', 150, 60, 0.9, 0.5]]) = [wave, from Hz, to Hz, seconds, volume] layers
export const defineSfx = (name, layers) => { SYN[name] = layers; };
export function sfx(name, gain = 1, rate = 1) {
  const c = ctx(); if (!c || !A.vol) return; const t = c.currentTime;
  if (A.buf.has(name)) { const s = c.createBufferSource(), g = c.createGain(); s.buffer = A.buf.get(name); s.playbackRate.value = rate; g.gain.value = gain; s.connect(g).connect(A.master); s.start(); return; }
  for (const [type, f0, f1, dur, vol] of SYN[name] || []) {
    const o = c.createOscillator(), g = c.createGain(); o.type = type; o.frequency.setValueAtTime(f0 * rate, t); o.frequency.exponentialRampToValueAtTime(Math.max(20, f1 * rate), t + dur);
    g.gain.setValueAtTime(vol * gain, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); o.connect(g).connect(A.master); o.start(t); o.stop(t + dur + 0.02);
  }
}
