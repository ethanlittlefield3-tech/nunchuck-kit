// ---------- input: mouse and keyboard, Xbox controller (Gamepad API), and touch, behind one set of actions ----------
// The game names its actions once; each says its key, its pad button and its touch label:
//   const input = createInput(canvas, { actions: { jump: { keys: ['Space'], pad: 'A', touch: 'JUMP' }, fire: { mouse: 0, pad: 'RT', touch: 'FIRE' } } });
// Every frame: input.update(dt), then read input.move (x right, y forward, -1..1), input.look (radians this frame),
// input.down('jump'), input.pressed('jump') (this frame only), input.released('jump').
// The last device touched wins: input.device is 'kbm', 'pad' or 'touch', and input.glyph('jump') gives the prompt for it.
// In menus, input.menu(rootEl) lets a controller walk the buttons with a focus ring (A picks, B goes back).
import { IS_TOUCH } from './config.js';

export const PB = { A: 0, B: 1, X: 2, Y: 3, LB: 4, RB: 5, LT: 6, RT: 7, VIEW: 8, MENU: 9, L3: 10, R3: 11, UP: 12, DOWN: 13, LEFT: 14, RIGHT: 15 };
const KEYNAME = { Space: 'Space', ShiftLeft: 'Shift', ShiftRight: 'Shift', ControlLeft: 'Ctrl', Escape: 'Esc', Enter: 'Enter', Tab: 'Tab' };
const keyLabel = c => KEYNAME[c] || c.replace(/^Key|^Digit|^Arrow/, '');
const MOUSE = ['L-click', 'Middle', 'R-click'];

// radial deadzone, rescaled so the stick still reaches 1, then a power curve for fine control near the middle
export function stick(x, y, dz, curve) { const m = Math.hypot(x, y); if (m < dz) return [0, 0, 0]; const r = Math.min(1, (Math.min(m, 0.98) - dz) / (0.98 - dz)), k = Math.pow(r, curve) / m; return [x * k, y * k, r]; }
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function createInput(canvas, { actions = {}, sens = 1, padSens = 1, invertY = false } = {}) {
  const I = {
    actions, device: IS_TOUCH ? 'touch' : 'kbm', move: { x: 0, y: 0 }, look: { x: 0, y: 0 }, sens, padSens, invertY,
    enabled: true, locked: false, padIndex: -1, padName: '',
    _keys: new Set(), _tap: new Set(), _mouse: new Set(), _mtap: new Set(), _touch: new Set(), _ttap: new Set(), _now: new Set(), _prev: new Set(),
    _mdx: 0, _mdy: 0, _tdx: 0, _tdy: 0, _tmove: { x: 0, y: 0 }, _trig: {}, _padPrev: [], _menu: null, _foc: null, _nav: '', _navT: 0, _listeners: [],
  };
  const setDevice = d => { if (I.device === d) return; I.device = d; document.body.dataset.device = d; I._listeners.forEach(f => f(d)); };
  document.body.dataset.device = I.device;
  I.onDevice = f => I._listeners.push(f);

  // ----- keyboard and mouse -----
  addEventListener('keydown', e => { if (e.target.tagName === 'INPUT' && e.code !== 'Escape') return; I._keys.add(e.code); I._tap.add(e.code); setDevice('kbm'); if (e.code === 'Space' || e.code === 'Tab' || e.code.startsWith('Arrow')) if (I._menu == null) e.preventDefault(); });
  addEventListener('keyup', e => I._keys.delete(e.code));
  addEventListener('blur', () => { I._keys.clear(); I._mouse.clear(); I._tap.clear(); I._mtap.clear(); });
  canvas.addEventListener('mousedown', e => { if (e.pointerType === 'touch') return; I._mouse.add(e.button); I._mtap.add(e.button); setDevice('kbm'); if (!I.locked && I.wantLock) I.lockPointer(); });
  addEventListener('mouseup', e => I._mouse.delete(e.button));
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  addEventListener('mousemove', e => { if (!I.locked) return; I._mdx += e.movementX; I._mdy += e.movementY; setDevice('kbm'); });
  document.addEventListener('pointerlockchange', () => { I.locked = document.pointerLockElement === canvas; });
  I.wantLock = false; // the game sets this true in a match; a click on the canvas then captures the mouse
  I.lockPointer = () => { if (IS_TOUCH && I.device === 'touch') return; try { const p = canvas.requestPointerLock({ unadjustedMovement: true }); if (p && p.catch) p.catch(() => { try { canvas.requestPointerLock(); } catch (e) { } }); } catch (e) { } };
  I.unlockPointer = () => { if (document.pointerLockElement) document.exitPointerLock(); };

  // ----- touch: left half is a floating stick, right half drags to look, buttons on the right -----
  const T = buildTouch(I, actions, setDevice);
  I.showTouch = on => T.root.classList.toggle('on', !!on);

  // ----- controller -----
  const padGet = () => {
    let list = []; try { list = navigator.getGamepads ? navigator.getGamepads() : []; } catch (e) { }
    let gp = list && I.padIndex >= 0 ? list[I.padIndex] : null;
    if (!gp || !gp.connected) { gp = null; for (const p of list || []) if (p && p.connected && (!gp || (p.mapping === 'standard' && gp.mapping !== 'standard'))) gp = p; }
    return gp;
  };
  addEventListener('gamepadconnected', e => toast(`Controller connected${e.gamepad.mapping === 'standard' ? '' : ' (unknown layout, buttons may differ)'}`));
  addEventListener('gamepaddisconnected', () => { toast('Controller disconnected'); if (I.device === 'pad') setDevice(IS_TOUCH ? 'touch' : 'kbm'); });
  I.rumble = (strong, weak, ms) => {
    if (I.device !== 'pad') { if (I.device === 'touch' && navigator.vibrate && strong > 0.5) navigator.vibrate(Math.min(ms, 60)); return; }
    const gp = padGet(), va = gp && gp.vibrationActuator; if (!va || !va.playEffect) return;
    try { const p = va.playEffect(va.type || 'dual-rumble', { startDelay: 0, duration: ms, strongMagnitude: clamp(strong, 0, 1), weakMagnitude: clamp(weak, 0, 1) }); if (p && p.catch) p.catch(() => { }); } catch (e) { }
  };

  // ----- each frame -----
  I.update = dt => {
    const shut = I._shut && !I._menu && I.enabled; // (asked at the top: a controller's button closes the menu half way down this step, before its actions are read)
    I._prev = I._now; I._now = new Set(); let mx = 0, my = 0, lx = 0, ly = 0;
    // keyboard and mouse
    // a key or button pressed and let go between two frames still counts for one frame (slow devices, quick taps)
    const k = c => I._keys.has(c) || I._tap.has(c);
    mx += (k('KeyD') || k('ArrowRight') ? 1 : 0) - (k('KeyA') || k('ArrowLeft') ? 1 : 0);
    my += (k('KeyW') || k('ArrowUp') ? 1 : 0) - (k('KeyS') || k('ArrowDown') ? 1 : 0);
    const ms = 0.0022 * I.sens; lx += I._mdx * ms; ly += I._mdy * ms * (I.invertY ? -1 : 1); I._mdx = I._mdy = 0;
    for (const [name, a] of Object.entries(actions)) {
      if (a.keys && a.keys.some(k)) I._now.add(name);
      if (a.mouse !== undefined && (I._mouse.has(a.mouse) || I._mtap.has(a.mouse))) I._now.add(name);
      if (I._touch.has(name) || I._ttap.has(name)) I._now.add(name);
    }
    I._tap.clear(); I._mtap.clear(); I._ttap.clear();
    // touch
    mx += I._tmove.x; my += I._tmove.y; lx += I._tdx * 0.006 * I.sens; ly += I._tdy * 0.006 * I.sens * (I.invertY ? -1 : 1); I._tdx = I._tdy = 0;
    // controller
    const gp = padGet();
    if (gp) {
      if (gp.index !== I.padIndex) { I.padIndex = gp.index; I.padName = gp.id; I._padPrev = []; }
      const b = i => { const x = gp.buttons[i]; return !!x && (x.pressed || x.value > 0.5); };
      const now = gp.buttons.map((x, i) => b(i)), dn = i => now[i] && !I._padPrev[i];
      const [sx, sy] = stick(gp.axes[0] || 0, gp.axes[1] || 0, 0.15, 1.2), [rx, ry, rm] = stick(gp.axes[2] || 0, gp.axes[3] || 0, 0.12, 2);
      if (now.some(Boolean) || Math.hypot(gp.axes[0] || 0, gp.axes[1] || 0) > 0.5 || rm > 0.4) setDevice('pad');
      if (I._menu && I.device === 'pad') padMenu(I, gp, now, dn, dt);
      else {
        mx += sx; my -= sy;
        lx += rx * 3.4 * I.padSens * dt; ly += ry * 2.3 * I.padSens * dt * (I.invertY ? -1 : 1);
        for (const [name, a] of Object.entries(actions)) {
          if (!a.pad) continue; const i = PB[a.pad];
          if (a.pad === 'LT' || a.pad === 'RT') { const v = gp.buttons[i] ? gp.buttons[i].value : 0, on = I._trig[a.pad] ? v > 0.25 : v > 0.35; I._trig[a.pad] = on; if (on) I._now.add(name); } // hysteresis
          else if (now[i]) I._now.add(name);
        }
      }
      I._padPrev = now;
    } else if (I.padIndex >= 0) I.padIndex = -1;
    const m = Math.hypot(mx, my); if (m > 1) { mx /= m; my /= m; }
    I.move.x = mx; I.move.y = my; I.look.x = lx; I.look.y = ly;
    // What is still held as the pause menu closes (the Esc, Menu, A or B that closed it) is no press in the game:
    // Esc opened the menu again on the next step, B pressed use, A jumped. It counts again once it was let go.
    if (shut) { I._shut = false; I._held = new Set(I._now); }
    if (I._held) { for (const n of [...I._held]) if (!I._now.has(n)) I._held.delete(n); for (const n of I._held) I._now.delete(n); if (!I._held.size) I._held = null; }
    if (!I.enabled) { I.move.x = I.move.y = I.look.x = I.look.y = 0; I._now.clear(); }
  };
  I.hush = () => { I._shut = true; };
  I.down = a => I._now.has(a);
  I.pressed = a => I._now.has(a) && !I._prev.has(a);
  I.released = a => !I._now.has(a) && I._prev.has(a);

  // the prompt for an action on the device in use, as HTML
  I.glyph = a => {
    const A = actions[a]; if (!A) return `<kbd>${a}</kbd>`;
    if (I.device === 'pad' && A.pad) return padGlyph(A.pad);
    if (I.device === 'touch' && A.touch) return `<kbd class="tch">${A.touch}</kbd>`;
    if (A.mouse !== undefined) return `<kbd>${MOUSE[A.mouse]}</kbd>`;
    return `<kbd>${A.keys ? keyLabel(A.keys[0]) : a}</kbd>`;
  };
  I.menu = root => { I._menu = root || null; I._foc = null; showFocus(I); };
  I.onDevice(() => showFocus(I));
  return I;
}

export function padGlyph(b) { const c = { A: 'ga', B: 'gb', X: 'gx', Y: 'gy' }[b] || (/^[LR][TB]$/.test(b) ? 'gt' : 'gs'); return `<kbd class="gp ${c}">${b}</kbd>`; }

export function toast(html) {
  let d = document.getElementById('nk-toast'); if (!d) { d = document.createElement('div'); d.id = 'nk-toast'; document.body.appendChild(d); }
  d.innerHTML = html; d.classList.add('on'); clearTimeout(toast.t); toast.t = setTimeout(() => d.classList.remove('on'), 2600);
}

// ---------- touch overlay ----------
function buildTouch(I, actions, setDevice) {
  const root = document.createElement('div'); root.id = 'nk-touch';
  root.innerHTML = '<div class="zone l"></div><div class="zone r"></div><div class="stick"><i></i></div><div class="btns"></div>';
  document.body.appendChild(root);
  const zl = root.querySelector('.zone.l'), zr = root.querySelector('.zone.r'), st = root.querySelector('.stick'), knob = st.querySelector('i'), btns = root.querySelector('.btns');
  let sId = null, sx = 0, sy = 0, lId = null, px = 0, py = 0; const R = 56;
  zl.addEventListener('pointerdown', e => { if (e.pointerType !== 'touch') return; setDevice('touch'); sId = e.pointerId; sx = e.clientX; sy = e.clientY; st.style.left = sx + 'px'; st.style.top = sy + 'px'; st.classList.add('on'); knob.style.transform = ''; zl.setPointerCapture(sId); });
  zl.addEventListener('pointermove', e => { if (e.pointerId !== sId) return; let dx = e.clientX - sx, dy = e.clientY - sy; const m = Math.hypot(dx, dy); if (m > R) { dx *= R / m; dy *= R / m; } knob.style.transform = `translate(${dx}px,${dy}px)`; const [x, y] = stick(dx / R, dy / R, 0.12, 1); I._tmove.x = x; I._tmove.y = -y; });
  const endS = e => { if (e.pointerId !== sId) return; sId = null; st.classList.remove('on'); I._tmove.x = I._tmove.y = 0; };
  zl.addEventListener('pointerup', endS); zl.addEventListener('pointercancel', endS);
  zr.addEventListener('pointerdown', e => { if (e.pointerType !== 'touch') return; setDevice('touch'); lId = e.pointerId; px = e.clientX; py = e.clientY; zr.setPointerCapture(lId); });
  zr.addEventListener('pointermove', e => { if (e.pointerId !== lId) return; I._tdx += e.clientX - px; I._tdy += e.clientY - py; px = e.clientX; py = e.clientY; });
  const endL = e => { if (e.pointerId === lId) lId = null; }; zr.addEventListener('pointerup', endL); zr.addEventListener('pointercancel', endL);
  for (const [name, a] of Object.entries(actions)) {
    if (!a.touch) continue; const b = document.createElement('button'); b.className = 'tb'; b.textContent = a.touch; b.dataset.act = name; btns.appendChild(b);
    // a button pressed and then dragged keeps looking around: fire while aiming with one thumb
    b.addEventListener('pointerdown', e => { e.preventDefault(); setDevice('touch'); I._touch.add(name); I._ttap.add(name); b.classList.add('dn'); b.setPointerCapture(e.pointerId); b._x = e.clientX; b._y = e.clientY; });
    b.addEventListener('pointermove', e => { if (!b.classList.contains('dn') || !a.drag) return; I._tdx += e.clientX - b._x; I._tdy += e.clientY - b._y; b._x = e.clientX; b._y = e.clientY; });
    const up = () => { I._touch.delete(name); b.classList.remove('dn'); }; b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
  }
  return { root };
}

// ---------- controller in menus: a focus ring walks the visible buttons ----------
const FOCSEL = 'button,input,select,[data-focus]';
const visible = el => { if (el.disabled) return false; const r = el.getClientRects(); if (!r.length) return false; const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.opacity !== '0'; };
function showFocus(I) { document.querySelectorAll('.nk-foc').forEach(e => e.classList.remove('nk-foc')); if (I._foc && I.device === 'pad' && I._menu && I._foc.isConnected) I._foc.classList.add('nk-foc'); }
function padMenu(I, gp, now, dn, dt) {
  const root = I._menu; const els = [...root.querySelectorAll(FOCSEL)].filter(visible);
  if (!I._foc || !root.contains(I._foc) || !visible(I._foc)) { I._foc = root.querySelector('[data-default]:not([disabled])') || els[0] || null; if (I._foc && I._foc.offsetParent === null) I._foc = els[0] || null; showFocus(I); }
  const ax = gp.axes[0] || 0, ay = gp.axes[1] || 0;
  const dir = now[PB.UP] || ay < -0.55 ? 'u' : now[PB.DOWN] || ay > 0.55 ? 'd' : now[PB.LEFT] || ax < -0.55 ? 'l' : now[PB.RIGHT] || ax > 0.55 ? 'r' : '';
  const go = () => {
    const el = I._foc; if (!el) return;
    if ((dir === 'l' || dir === 'r') && (el.type === 'range' || el.tagName === 'SELECT')) { nudge(el, dir === 'r' ? 1 : -1); return; }
    const dx = dir === 'l' ? -1 : dir === 'r' ? 1 : 0, dy = dir === 'u' ? -1 : dir === 'd' ? 1 : 0, c = el.getBoundingClientRect(), cx = c.left + c.width / 2, cy = c.top + c.height / 2;
    let best = null, bs = 1e9;
    for (const o of els) {
      if (o === el) continue; const r = o.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, along = (x - cx) * dx + (y - cy) * dy; if (along < 4) continue;
      const gap = dx ? Math.max(0, Math.max(r.top, c.top) - Math.min(r.bottom, c.bottom)) : Math.max(0, Math.max(r.left, c.left) - Math.min(r.right, c.right));
      const sc = along + (gap > 0 ? (dx ? Math.abs(y - cy) : Math.abs(x - cx)) * 2.5 : 0); if (sc < bs) { bs = sc; best = o; }
    }
    if (best) { I._foc = best; showFocus(I); try { best.scrollIntoView({ block: 'nearest' }); } catch (e) { } }
  };
  if (dir !== I._nav) { I._nav = dir; I._navT = 0.38; if (dir) go(); } else if (dir && (I._navT -= dt) <= 0) { I._navT = 0.11; go(); }
  if (dn(PB.A) && I._foc) { const el = I._foc; if (el.tagName === 'SELECT') nudge(el, 1); else if (el.type === 'text') el.focus(); else el.click(); }
  if (dn(PB.B)) { const a = document.activeElement; if (a && a.tagName === 'INPUT') a.blur(); else root.dispatchEvent(new CustomEvent('nk-back', { bubbles: true })); }
  if (dn(PB.MENU)) root.dispatchEvent(new CustomEvent('nk-menu', { bubbles: true }));
}
function nudge(el, d) {
  if (el.type === 'range') { const mn = +el.min || 0, mx = +el.max || 1, st = +el.step || (mx - mn) / 20; el.value = clamp(+el.value + d * st, mn, mx); }
  else el.selectedIndex = (el.selectedIndex + d + el.options.length) % el.options.length;
  el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
}
