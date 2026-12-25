// ---------- shared UI: settings, HUD pieces and the results screen, in the studio's look (Option 12) ----------
// Every control is a real <button>, <input> or <select>, so the mouse clicks it, a finger taps it, and a controller
// walks it with input.menu(panel) (A picks, B goes back, left/right change sliders and lists).
//
//   const settings = createSettings({ quality, input, onChange });   settings.open(parentPanel)
//   const hud = createHud(input);  hud.bar('hp', { label: 'Armor', color: '#9dff5a' }).set(0.6);  hud.compass(yaw, marks);  hud.feed('<b>Ana</b> scrapped Bo');  hud.prompt('use', 'Pick up')
//   const pick = await showResults({ title: 'Match over', rows, input, canReplay: net.host });   // 'again' or 'leave'
import { IS_TOUCH } from './config.js';
import { toast } from './input.js';
export { toast };

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
const hex = c => typeof c === 'number' ? '#' + c.toString(16).padStart(6, '0') : c;

// ---------- settings: saved in this browser, shared by the lobby and the pause menu ----------
export const SETTINGS_DEFAULTS = { sens: 1, padSens: 1, invertY: false, fov: 75, volume: 0.8, hudScale: 1, shake: true };
export function createSettings({ quality, input, onChange } = {}) {
  const S = { ...SETTINGS_DEFAULTS, ...JSON.parse(localStorage.getItem('nk-settings') || '{}') };
  const apply = () => {
    if (input) { input.sens = S.sens; input.padSens = S.padSens; input.invertY = S.invertY; }
    document.documentElement.style.setProperty('--hud-scale', S.hudScale);
    onChange && onChange(S);
  };
  const set = (k, v) => { S[k] = v; localStorage.setItem('nk-settings', JSON.stringify(S)); apply(); };
  apply();
  // rows: [key, label, kind, min, max, step, format]
  const ROWS = [
    ['quality', 'Quality', 'select', [['auto', 'Auto'], ['low', 'Low'], ['med', 'Medium'], ['high', 'High']]],
    ['fov', 'Field of view', 'range', 60, 100, 1, v => v + '°'],
    ['sens', IS_TOUCH ? 'Look speed' : 'Mouse speed', 'range', 0.3, 2.5, 0.05, v => v.toFixed(2) + '×'],
    ['padSens', 'Controller look speed', 'range', 0.3, 2.5, 0.05, v => v.toFixed(2) + '×'],
    ['invertY', 'Invert look up/down', 'check'],
    ['volume', 'Volume', 'range', 0, 1, 0.05, v => Math.round(v * 100) + '%'],
    ['hudScale', 'HUD size', 'range', 0.8, 1.4, 0.05, v => Math.round(v * 100) + '%'],
    ['shake', 'Screen shake', 'check'],
  ];
  // opens the settings panel over `back` (the panel to return to). Returns when it closes.
  S.open = (back) => new Promise(done => {
    const p = el(`<div class="nk-overlay" id="nk-settings"><div class="nk-panel"><h2>Settings</h2><div class="nk-set"></div>
      <div class="nk-row"><button class="nk-main" data-default data-close>Done</button><button data-reset>Reset</button></div></div></div>`);
    const box = p.querySelector('.nk-set');
    const paint = () => {
      box.innerHTML = ROWS.map(([k, label, kind, a, b, st, f]) => {
        const v = k === 'quality' ? quality.pick : S[k];
        if (kind === 'select') return `<label class="nk-srow"><span>${label}</span><select data-k="${k}">${a.map(([o, t]) => `<option value="${o}"${o === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>`;
        if (kind === 'check') return `<label class="nk-srow"><span>${label}</span><button class="nk-tog${v ? ' on' : ''}" data-k="${k}" aria-pressed="${!!v}">${v ? 'On' : 'Off'}</button></label>`;
        return `<label class="nk-srow"><span>${label} <b>${f(v)}</b></span><input type="range" min="${a}" max="${b}" step="${st}" value="${v}" data-k="${k}"></label>`;
      }).join('');
    };
    paint();
    box.addEventListener('input', e => { const k = e.target.dataset.k; if (!k || e.target.type !== 'range') return; set(k, +e.target.value); const row = ROWS.find(r => r[0] === k); e.target.previousElementSibling.querySelector('b').textContent = row[6](S[k]); });
    box.addEventListener('change', e => { const k = e.target.dataset.k; if (k === 'quality') { quality.set(e.target.value); onChange && onChange(S); } });
    box.addEventListener('click', e => { const t = e.target.closest('.nk-tog'); if (!t) return; e.preventDefault(); set(t.dataset.k, !S[t.dataset.k]); t.classList.toggle('on', S[t.dataset.k]); t.textContent = S[t.dataset.k] ? 'On' : 'Off'; t.setAttribute('aria-pressed', S[t.dataset.k]); });
    p.querySelector('[data-reset]').onclick = () => { Object.assign(S, SETTINGS_DEFAULTS); localStorage.setItem('nk-settings', JSON.stringify(S)); quality.set('auto'); apply(); paint(); };
    const close = () => { p.remove(); if (input) input.menu(back || null); done(); };
    p.querySelector('[data-close]').onclick = close; p.addEventListener('nk-back', close);
    document.body.appendChild(p); if (input) input.menu(p);
  });
  S.get = () => S;
  return S;
}

// ---------- HUD ----------
export function createHud(input) {
  const root = el(`<div id="nk-hudkit" class="hide"><div class="nk-bars"></div><div class="nk-compass"><div class="nk-cstrip"></div><i></i></div><div class="nk-feed"></div><div class="nk-prompt hide"></div><div class="nk-cross"></div><div class="nk-timer hide"></div></div>`);
  document.body.appendChild(root);
  const bars = root.querySelector('.nk-bars'), strip = root.querySelector('.nk-cstrip'), feed = root.querySelector('.nk-feed'), prompt = root.querySelector('.nk-prompt'), timer = root.querySelector('.nk-timer');
  const H = { root, _bars: {} };
  H.show = on => root.classList.toggle('hide', !on);
  // a bar: health, heat, boost. warn: below this (or above, for heat) it pulses
  H.bar = (id, { label = id, color = '#9dff5a', warn = 0.25, high = false } = {}) => {
    if (H._bars[id]) return H._bars[id];
    const b = el(`<div class="nk-bar" style="--c:${hex(color)}"><span>${esc(label)}</span><div><i></i></div></div>`); bars.appendChild(b);
    const fill = b.querySelector('i'); let last = -1;
    return H._bars[id] = { set(v) { v = Math.max(0, Math.min(1, v)); if (Math.abs(v - last) < 0.002) return; last = v; fill.style.transform = `scaleX(${v})`; b.classList.toggle('warn', high ? v > 1 - warn : v < warn); }, el: b };
  };
  // compass: yaw in radians (0 = facing -Z, north). marks: [{ yaw, color, label }] for objectives or friends
  const W = 360, PX = 3; // pixels per degree
  H.compass = (yaw, marks = []) => {
    const deg = ((-yaw * 180 / Math.PI) % 360 + 360) % 360;
    if (!strip._built) { strip._built = true; let h = ''; for (let rep = -1; rep <= 1; rep++) for (let d = 0; d < 360; d += 15) { const x = (d + rep * W) * PX, n = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[d]; h += `<b style="left:${x}px" class="${n ? 'c' : d % 45 ? '' : 'm'}">${n || (d % 45 ? '' : d)}</b>`; } strip.innerHTML = h + '<div class="mk"></div>'; }
    strip.style.transform = `translateX(${-deg * PX}px)`;
    // (written into the page only when it changed: every frame, it made the browser lay the strip out again sixty times a second)
    const mh = marks.map(m => { const d = ((-m.yaw * 180 / Math.PI) % 360 + 360) % 360; let rel = d; if (rel - deg > 180) rel -= 360; if (deg - rel > 180) rel += 360; return `<em style="left:${rel * PX}px;--c:${hex(m.color || '#ff6a2b')}" title="${esc(m.label || '')}"></em>`; }).join(''); if (mh !== strip._mk) { strip._mk = mh; strip.querySelector('.mk').innerHTML = mh; }
  };
  // kill feed / event feed: newest on top, fades after 5 s, at most 5
  H.feed = html => { const d = el(`<div>${html}</div>`); feed.prepend(d); while (feed.children.length > 5) feed.lastChild.remove(); setTimeout(() => d.classList.add('out'), 4500); setTimeout(() => d.remove(), 5200); };
  // a context prompt ("[E] Pick up") that shows the right key, button or touch label for the device in use
  let pAct = null, pText = '';
  const paintPrompt = () => { if (!pAct) { prompt.classList.add('hide'); return; } prompt.innerHTML = `${input.glyph(pAct)} ${esc(pText)}`; prompt.classList.remove('hide'); };
  H.prompt = (action, text) => { if (action === pAct && text === pText) return; pAct = action; pText = text || ''; paintPrompt(); };
  input.onDevice(paintPrompt);
  H.timer = secs => { if (secs == null) { timer.classList.add('hide'); return; } timer.classList.remove('hide'); const s = Math.max(0, Math.ceil(secs)); timer.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; timer.classList.toggle('warn', s <= 10); };
  H.cross = on => root.querySelector('.nk-cross').classList.toggle('hide', !on);
  H.hit = () => { const c = root.querySelector('.nk-cross'); c.classList.remove('hit'); void c.offsetWidth; c.classList.add('hit'); };
  return H;
}

// ---------- results: scoreboard with an MVP card. rows: [{ id, name, color, score, stats: { Shoves: 3, ... } }] ----------
export function showResults({ title = 'Match over', subtitle = '', rows, input, canReplay = false, mvpLabel = 'MVP', you }) {
  return new Promise(done => {
    rows = [...rows].sort((a, b) => b.score - a.score); const mvp = rows[0], keys = [...new Set(rows.flatMap(r => Object.keys(r.stats || {})))];
    const p = el(`<div class="nk-overlay" id="nk-results"><div class="nk-panel nk-wide">
      <p class="nk-lbl">${esc(subtitle)}</p><h1>${esc(title)}</h1>
      ${mvp ? `<div class="nk-mvp" style="--c:${hex(mvp.color)}"><span>${esc(mvpLabel)}</span><b>${esc(mvp.name)}</b><em>${mvp.score} pts</em></div>` : ''}
      <table class="nk-score"><thead><tr><th>#</th><th>Player</th>${keys.map(k => `<th>${esc(k)}</th>`).join('')}<th>Score</th></tr></thead><tbody>
      ${rows.map((r, i) => `<tr class="${r.id === you ? 'me' : ''}"><td>${i + 1}</td><td><i style="background:${hex(r.color)}"></i>${esc(r.name)}</td>${keys.map(k => `<td>${r.stats && r.stats[k] != null ? r.stats[k] : '–'}</td>`).join('')}<td><b>${r.score}</b></td></tr>`).join('')}
      </tbody></table>
      <div class="nk-row">${canReplay ? '<button class="nk-main" data-default data-v="again">Play again</button>' : '<p class="nk-hint">Waiting for the host…</p>'}<button data-v="leave"${canReplay ? '' : ' data-default'}>Leave</button></div></div></div>`);
    const fin = v => { p.remove(); if (input) input.menu(null); done(v); };
    p.addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (b) fin(b.dataset.v); });
    // a mashed button at the end of a match must not skip the results: ignore presses for 0.8 s
    p.style.pointerEvents = 'none'; setTimeout(() => { p.style.pointerEvents = ''; if (input) input.menu(p); }, 800);
    document.body.appendChild(p);
    showResults.close = () => { if (p.isConnected) fin('closed'); };
  });
}
