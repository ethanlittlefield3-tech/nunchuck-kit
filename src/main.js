// ---------- boot: splash, then the lobby, then the game ----------
import { CONFIG, TEST } from './kit/config.js';
import { Net } from './kit/net.js';
import { createInput } from './kit/input.js';
import { createRenderer, createQuality, statsMeter } from './kit/quality.js';
import { createPhysics } from './kit/physics.js';
import { createLobby } from './kit/lobby.js';
import { createCouch } from './kit/couch.js';
import { splash } from './kit/splash.js';
import { createSettings, createHud } from './kit/ui.js';
import { setVolume, sfx, libSound } from './kit/audio.js';
import { createGame, ACTIONS } from './game.js';

const canvas = document.getElementById('cv');
const renderer = createRenderer(canvas);
let game = null;
const quality = createQuality(renderer, { onChange: (...a) => game && game.onQuality(...a) });
const input = createInput(canvas, { actions: ACTIONS });
const net = new Net();
const couch = createCouch({ net, actions: ACTIONS }); // phones as controllers (pad.html); only the host uses it
const stats = statsMeter(renderer, quality);
const settings = createSettings({ quality, input, onChange: S => { setVolume(S.volume); game && game.onSettings(S); } });
const hud = createHud(input);
// Kenney interface sounds replace the synthesized ones once they load (the synth plays until then, or if the browser can't play OGG)
if (!TEST) for (const [n, f] of [['click', 'click_002'], ['back', 'back_001'], ['ding', 'confirmation_002'], ['buzz', 'error_004']]) libSound(n, `kenney-interface/${f}.ogg`).catch(() => { });
// a soft click on every button, for mouse, touch and controller alike
addEventListener('click', e => { if (e.target.closest('button')) sfx('click', 0.5); }, true);

const fit = () => { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); game && game.resize(w, h); };
addEventListener('resize', fit);

// pause: Esc or the Menu button. The match keeps running for everyone else.
const pause = document.getElementById('nk-pause');
const setPause = on => { pause.classList.toggle('hide', !on); input.menu(on ? pause : null); input.enabled = !on; input.showTouch(!on); if (on) input.unlockPointer(); };
document.getElementById('nk-resume').onclick = () => { setPause(false); input.lockPointer(); };
document.getElementById('nk-psettings').onclick = () => settings.open(pause);
document.getElementById('nk-quit').onclick = () => { net.leave(); location.href = location.pathname; };
pause.addEventListener('nk-back', () => setPause(false));
addEventListener('keydown', e => { if (e.code === 'Escape' && !pause.classList.contains('hide') && !document.getElementById('nk-settings')) setPause(false); }); pause.addEventListener('nk-menu', () => setPause(false));
// leaving pointer lock with Esc pauses too (browsers swallow that Esc keypress)
document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && game && game.running && input.device === 'kbm') setPause(true); });

(async () => {
  const [physics] = await Promise.all([createPhysics(), splash()]);
  game = createGame({ renderer, physics, net, input, quality, hud, settings, couch });
  game.onQuality(quality.level, quality.L(), true); game.onSettings(settings.get()); fit();
  const hint = document.getElementById('nk-hud');
  const lobby = createLobby({ net, input, settings, onStart: opts => { game.start(opts); fit(); hint.classList.remove('hide'); hud.show(true); }, onLeave: why => { if (!game.running) return; if (!why) { location.href = location.pathname; return; } lostScreen(why); } });
  // the host left or the link dropped mid-match: say so, and go back to the menu only when the player presses the button
  function lostScreen(why) {
    game.stop(); hud.show(false); hint.classList.add('hide'); lobby.hide();
    const d = document.createElement('div'); d.className = 'nk-overlay'; d.id = 'nk-lost';
    d.innerHTML = `<div class="nk-panel"><h2>Connection lost</h2><p class="nk-hint"></p><div class="nk-row"><button class="nk-main" data-default>Back to menu</button></div></div>`;
    d.querySelector('p').textContent = why; d.querySelector('button').onclick = () => { location.href = location.pathname; };
    d.addEventListener('nk-back', () => d.querySelector('button').click()); document.body.appendChild(d); input.menu(d);
  }
  window.KIT = { net, couch, game, input, quality, physics, lobby, settings, hud, CONFIG }; // for the console and the headless tests
  // the prompts change with the device in use: keys, controller buttons or touch labels
  const hints = () => { hint.innerHTML = `${input.device === 'touch' ? 'Left thumb moves · right thumb looks' : input.device === 'pad' ? '<kbd class="gp gs">LS</kbd> move · <kbd class="gp gs">RS</kbd> look' : '<kbd>WASD</kbd> move · <kbd>Mouse</kbd> look'} · ${input.glyph('jump')} jump · ${input.glyph('shove')} shove · ${input.glyph('sprint')} run`; };
  input.onDevice(hints); hints();
  let last = performance.now(), rafAt = last, seen = last, stepping = false;
  const frame = now => {
    requestAnimationFrame(frame);
    // a slow machine draws fewer frames, but the game's clock keeps time: up to 8 steps of 50 ms a frame, and only the last is drawn
    // (it used to be one step of 50 ms at most, so at 5 frames a second the whole game ran at a quarter speed)
    const el = Math.min(0.4, Math.max(0.001, (now - last) / 1000)), steps = Math.max(1, Math.ceil(el / 0.05 - 1e-6)), dt = el / steps; last = Math.max(last, now); rafAt = performance.now();
    stepping = true;
    for (let k = 0; k < steps; k++) {
      input.update(dt); couch.update(dt);
      if (game.running) { if (input.pressed('pause')) setPause(pause.classList.contains('hide')); game.frame(dt, k === steps - 1); }
      else if (k === steps - 1) renderer.clear();
    }
    stepping = false;
    // (the quality level and the readout go by the time between two pictures, whoever stepped the game in between)
    const real = Math.min(2, Math.max(0.001, (now - seen) / 1000)); seen = now;
    if (game.running) quality.tick(real, true);
    stats(real);
  };
  requestAnimationFrame(frame);
  // The host's world must not wait for the host's picture. A tab that is hidden, behind another window or just slow gets few animation
  // frames or none, and a hidden page's own timers are held to one a second: the game then crawled along in one-second jumps for everyone
  // in the room. So whenever animation frames fall behind, the host steps the game without drawing, by the time that really passed. It
  // is asked to by a worker's timer (a worker's is not held back) and by every message a player sends; the page's own timer is the fallback.
  const catchUp = () => {
    if (stepping || !game.running || !net.host || !net.online) return;
    const now = performance.now(), stalled = now - rafAt > 300, el = (now - last) / 1000; if (el < (stalled ? 0.045 : 0.12)) return;
    const use = Math.min(1.5, el), steps = Math.ceil(use / 0.05 - 1e-6), dt = use / steps; last = now;
    stepping = true;
    try { for (let k = 0; k < steps; k++) { input.update(dt); couch.update(dt); game.frame(dt, false); } } finally { stepping = false; }
  };
  net.on('msg', catchUp);
  try { const w = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 50)'], { type: 'text/javascript' }))); w.onmessage = catchUp; } catch (e) { /* no workers here: the timer below does what it can */ }
  setInterval(() => { if (net.online) catchUp(); else if (document.hidden && game.running && net.host) { input.update(0.1); couch.update(0.1); game.frame(0.1, false); } }, 100); // (alone, a hidden game just ticks over slowly, as it always did)
})();
