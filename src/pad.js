// ---------- pad.html: a phone as a controller for a game on a TV or laptop ----------
// Opened from the QR code on the host's screen (pad.html?room=CODE). It joins the room as a player with pad: true,
// draws a stick, a look pad and the game's buttons, and sends them to the host the moment they change.
// A phone that drops (it slept, the wifi blinked, the host's page was reloaded) joins again by itself.
// The host answers with the buttons to show (padcfg) and a status line, health and buzzes (padfb). See kit/couch.js.
// No three.js, no physics: it loads in a moment on any phone.
import { CONFIG, QS } from './kit/config.js';
import { Net } from './kit/net.js';
import { LOGO_SVG } from './kit/splash.js';
import { stick } from './kit/input.js';
import { noZoom } from './kit/nozoom.js';

const COLORS = CONFIG.colors;
const hex = c => '#' + (c >>> 0).toString(16).padStart(6, '0');
const $ = id => document.getElementById(id);
// (a browser set to block cookies refuses storage with an error: the page must still work, it only forgets its name)
const mem = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { } return null; };
let saved = {}; try { saved = JSON.parse(mem('nk-me') || '{}') || {}; } catch { }
// uid: this browser's own id. The host gives a page with a known uid the place of the page that had it before,
// so a phone that drops and joins again is the same player, and a full room never refuses one of its own.
let uid = mem('nk-uid'); if (!uid || QS.get('newuid')) { uid = Math.random().toString(36).slice(2, 12); if (!QS.get('newuid')) mem('nk-uid', uid); }
// (a colour under 16 is none: AE's phone page once wrote its own colour, a place in a list, into this key that every studio game shares, and its friends turned up black here)
const me = { name: QS.get('name') || saved.name || 'Phone' + Math.floor(Math.random() * 90 + 10), color: (saved.color > 15 ? saved.color : null) ?? COLORS[Math.floor(Math.random() * COLORS.length)], pad: true, uid };
const save = () => mem('nk-me', JSON.stringify({ name: me.name, color: me.color }));
let net = null;

// ----- the join screen -----
$('pj').innerHTML = `<div class="nk-panel">
  <div class="nk-brand">${LOGO_SVG}<span>NUNCHUCK STUDIOS</span></div>
  <h1>${CONFIG.title.replace(/</g, '&lt;')}</h1>
  <p class="nk-hint">Your phone is the controller. Watch the big screen.</p>
  <label>Name <input id="pjname" maxlength="16" autocomplete="off" spellcheck="false"></label>
  <div class="nk-colors" id="pjcolors"></div>
  <div class="nk-row"><input id="pjcode" maxlength="5" placeholder="CODE" autocomplete="off" spellcheck="false" autocapitalize="characters"><button id="pjgo" class="nk-main">Join</button></div>
  <p class="nk-err" id="pjerr"></p></div>`;
$('pjname').value = me.name; $('pjname').oninput = e => { me.name = e.target.value.trim().slice(0, 16) || 'Phone'; save(); };
$('pjcode').value = (QS.get('room') || '').toUpperCase(); $('pjcode').oninput = e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); };
const paint = () => { $('pjcolors').innerHTML = COLORS.map(c => `<button class="sw${c === me.color ? ' on' : ''}" style="--c:${hex(c)}" data-c="${c}" aria-label="Color"></button>`).join(''); };
$('pjcolors').onclick = e => { const b = e.target.closest('[data-c]'); if (b) { me.color = +b.dataset.c; save(); paint(); } }; paint();

let joining = false, tries = 0, retryT = 0, stayOut = false;
async function join() {
  if (joining) return; joining = true; try { await joinNow(); } finally { joining = false; }
}
async function joinNow() {
  const code = $('pjcode').value.trim().toUpperCase(); if (code.length < 4) { $('pjerr').textContent = 'Type the code on the big screen.'; return; }
  $('pjerr').textContent = 'Joining…'; $('pjgo').disabled = true;
  const n = new Net(); net = n; n.on('hostmsg', got); n.on('roster', () => { const p = n.players.get(n.myId); if (p) setColor(p.color); });
  n.on('close', (why, kind) => { if (net === n) lost(why, kind); });
  try { await n.joinRoom(code, me); $('pjerr').textContent = ''; document.body.classList.add('playing'); document.body.classList.remove('lost'); stayOut = false; $('pname').textContent = me.name; setColor(me.color); }
  catch (e) { $('pjerr').textContent = String(e); if (net === n) net = null; try { n.leave(); } catch { } }
  $('pjgo').disabled = false;
}
$('pjgo').onclick = () => { fullscreen(); wake(); join(); }; $('pjcode').addEventListener('keydown', e => { if (e.key === 'Enter') join(); });
$('prejoin').onclick = () => { clearTimeout(retryT); if (net) return; document.body.classList.remove('lost', 'playing'); join(); };
// a dropped phone joins again by itself: same browser id (uid), so the host puts it back where it was
function lost(why, kind) {
  document.body.classList.add('lost'); const old = net; net = null; try { old && old.leave(); } catch { } letGo();
  stayOut = kind === 'kicked' || kind === 'moved'; // the host's own doing: joining again unasked would only start a fight with the other page
  $('plostwhy').textContent = (why || 'The connection dropped.') + (stayOut ? '' : ' Joining again…'); $('prejoin').textContent = kind === 'moved' ? 'Play on this page' : 'Join again';
  if (!stayOut) { tries = 0; retry(); }
}
// quick tries first (the wifi blinked), then one every 8 s for about five minutes (the host's page is being reloaded, or woke up late)
function retry() {
  clearTimeout(retryT); if (document.visibilityState !== 'visible') return; // a sleeping phone tries again when it wakes
  if (tries >= 30) { $('plostwhy').textContent = 'Could not get back in. Check the wifi, then tap Join again.'; return; }
  retryT = setTimeout(async () => { if (joining || net) return; tries++; $('plostwhy').textContent = `Joining again… (try ${tries})`; await join(); if (!net) retry(); }, tries < 4 ? 900 * 2 ** tries : 8000);
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') { letGo(); send(); return; } // going to sleep: let go of the sticks first, so the character stops
  if (net) net.checkLink(); // awake again: if the host gave this phone up meanwhile, join again now instead of after seconds of dead buttons
  if (document.body.classList.contains('lost') && !net && !stayOut) { tries = 0; retry(); }
});
// a page brought back by the browser's Back button has no connection any more: join again
addEventListener('pageshow', e => { if (!e.persisted || !document.body.classList.contains('playing')) return; const old = net; net = null; try { old && old.leave(); } catch { } lost('Welcome back.'); });
function setColor(c) { document.documentElement.style.setProperty('--c', hex(c)); }

// ----- what the host tells the phone -----
const S = { lx: 0, ly: 0, mx: 0, my: 0, b: 0, c: [], buttons: [] };
function got(m) {
  if (m.t === 'padcfg') {
    S.buttons = m.buttons || []; S.c = S.buttons.map(() => 0); setColor(m.color); $('pname').textContent = m.name;
    $('pbtns').innerHTML = S.buttons.map((b, i) => `<button data-i="${i}">${String(b.label).replace(/</g, '&lt;')}</button>`).join('');
    $('zr').style.visibility = m.look === false ? 'hidden' : '';
  } else if (m.t === 'padfb') {
    if (m.msg != null) $('pmsg').textContent = m.msg;
    if (m.hp != null) { $('php').style.display = 'block'; $('php').firstChild.style.transform = `scaleX(${Math.max(0, Math.min(1, m.hp))})`; }
    if (m.color != null) setColor(m.color);
    if (m.vib && navigator.vibrate) navigator.vibrate(m.vib); // Android buzzes; iPhone browsers have no vibration
  }
}

// ----- the two thumb zones: a floating stick where the thumb lands -----
function zone(el, knob, out) {
  let id = null, ox = 0, oy = 0; const R = 50;
  el.addEventListener('pointerdown', e => { if (id != null) return; id = e.pointerId; el.setPointerCapture(id); ox = e.clientX; oy = e.clientY; knob.style.left = ox - el.getBoundingClientRect().left + 'px'; knob.style.top = oy - el.getBoundingClientRect().top + 'px'; knob.classList.add('on'); e.preventDefault(); });
  el.addEventListener('pointermove', e => {
    if (e.pointerId !== id) return; let dx = (e.clientX - ox) / R, dy = (e.clientY - oy) / R; const m = Math.hypot(dx, dy); if (m > 1) { dx /= m; dy /= m; }
    const [x, y] = stick(dx, dy, 0.12, 1.3); out(x, -y); knob.firstChild.style.transform = `translate(${dx * 33}px,${dy * 33}px)`;
    if (performance.now() - lastSend >= 15 && sig() !== lastSent) send(); // with the touch itself, not with the next tick of the clock below
  });
  const up = e => { if (e.pointerId !== id) return; id = null; out(0, 0); knob.classList.remove('on'); knob.firstChild.style.transform = ''; send(); };
  el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); el.addEventListener('lostpointercapture', up);
}
zone($('zl'), $('sl'), (x, y) => { S.mx = x; S.my = y; });
zone($('zr'), $('sr'), (x, y) => { S.lx = x; S.ly = -y; });

// ----- buttons: held state plus a press count each, so a quick tap is never lost between packets -----
const held = new Map(); // pointerId -> button index
$('pbtns').addEventListener('pointerdown', e => {
  const b = e.target.closest('button'); if (!b) return; e.preventDefault(); const i = +b.dataset.i;
  held.set(e.pointerId, i); b.classList.add('on'); S.c[i] = (S.c[i] + 1) & 255; send(); if (navigator.vibrate) navigator.vibrate(8);
});
const release = e => { const i = held.get(e.pointerId); if (i == null) return; held.delete(e.pointerId); const b = $('pbtns').children[i]; if (b && ![...held.values()].includes(i)) b.classList.remove('on'); send(); };
addEventListener('pointerup', release); addEventListener('pointercancel', release);
const buttonsDown = () => { let b = 0; for (const i of held.values()) b |= 1 << i; return b; };
const r2 = v => Math.round(v * 100) / 100;
const sig = () => `${r2(S.mx)},${r2(S.my)},${r2(S.lx)},${r2(S.ly)},${buttonsDown()},${S.c}`;
let lastSend = 0, lastSent = '';
function send() { if (!net || !net.online) return; lastSend = performance.now(); lastSent = sig(); net.send({ t: 'pad', x: r2(S.mx), y: r2(S.my), lx: r2(S.lx), ly: r2(S.ly), b: buttonsDown(), c: S.c.slice() }, true); }
// let go of every stick and button (the page is going away, or the connection dropped)
function letGo() { S.mx = S.my = S.lx = S.ly = 0; held.clear(); document.querySelectorAll('#pbtns button.on').forEach(b => b.classList.remove('on')); }
// A change goes out at once (66 times a second at most). With nothing new the phone repeats itself 10 times a second:
// "still here", which is also how the host knows this phone has not dropped (see STALE in kit/couch.js).
setInterval(() => { const dt = performance.now() - lastSend; if (sig() !== lastSent ? dt >= 15 : dt > 100) send(); }, 16);
window.PAD = { S, send, held, get net() { return net; }, uid, get zoomed() { return !!zoom && zoom.zoomed; } }; // for the headless test

// ----- keep the phone awake and full screen while it is a controller -----
let lock = null;
async function wake() { try { if ('wakeLock' in navigator && !lock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); } } catch { } }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && document.body.classList.contains('playing')) wake(); });
function fullscreen() { if (QS.get('nofs')) return; try { const el = document.documentElement, p = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : null; if (p && p.catch) p.catch(() => { }); } catch { } }
addEventListener('contextmenu', e => e.preventDefault());
// No zoom by accident: to the browser, mashing a button is a double tap and two thumbs moving apart are a pinch (see
// kit/nozoom.js). If the page is zoomed anyway it says so, and a tap on that bar opens the page afresh, the one thing
// that always resets the zoom (a plain reload brings the zoom back). A phone that was playing joins again at once, as
// the same player: same browser id, same saved name, and the room goes along in the address.
const zoom = noZoom({ surface: '.zone, #pbtns', reset: () => {
  const u = new URL(location.href), code = (net && net.code) || $('pjcode').value.trim().toUpperCase(); save();
  if (code) u.searchParams.set('room', code);
  if (code && document.body.classList.contains('playing')) u.searchParams.set('autojoin', '1');
  u.searchParams.set('z', Date.now().toString(36)); location.replace(u.href);
} });
if (QS.get('autojoin') && QS.get('room')) join();
