// ---------- lobby: name and color, solo, host a room, join with a code or an invite link, fullscreen, landscape ----------
// URL switches: ?room=CODE fills the code (invite links), ?autojoin=1 joins it, ?autohost=1 hosts, ?name=Ana sets the name.
import { CONFIG, QS, IS_TOUCH } from './config.js';
import { LOGO_SVG } from './splash.js';
import { qrSvg } from './qr.js';

export const COLORS = CONFIG.colors;
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const hex = c => '#' + c.toString(16).padStart(6, '0');

export function createLobby({ net, input, settings, onStart, onLeave }) {
  const saved = JSON.parse(localStorage.getItem('nk-me') || '{}');
  // (a colour under 16 is none: AE's phone page once wrote its own colour, a place in a list, into this key that every studio game shares, and its friends turned up black here)
  const me = { name: QS.get('name') || saved.name || 'Player' + Math.floor(Math.random() * 90 + 10), color: (saved.color > 15 ? saved.color : null) ?? COLORS[Math.floor(Math.random() * COLORS.length)] };
  const save = () => localStorage.setItem('nk-me', JSON.stringify(me));
  const root = document.createElement('div'); root.id = 'nk-lobby';
  root.innerHTML = `
  <div class="nk-panel" id="nk-home">
    <div class="nk-brand">${LOGO_SVG}<span>NUNCHUCK STUDIOS</span></div>
    <h1>${esc(CONFIG.title)}</h1>
    <label>Name <input id="nk-name" maxlength="16" autocomplete="off" spellcheck="false"></label>
    <div class="nk-colors" id="nk-colors"></div>
    <div class="nk-row"><button id="nk-host" class="nk-main" data-default>Host a room</button><button id="nk-solo">Play solo</button></div>
    <div class="nk-row"><input id="nk-code" maxlength="5" placeholder="CODE" autocomplete="off" spellcheck="false" autocapitalize="characters"><button id="nk-join">Join</button></div>
    <p class="nk-err" id="nk-err"></p>
    <div class="nk-row"><button id="nk-setb">Settings</button><button id="nk-full">Fullscreen</button></div>
    <p class="nk-hint" id="nk-hint"></p>
  </div>
  <div class="nk-panel hide" id="nk-room">
    <div class="nk-brand">${LOGO_SVG}<span>NUNCHUCK STUDIOS</span></div>
    <p class="nk-lbl">Room code</p><div class="nk-bigcode" id="nk-bigcode"></div>
    <div class="nk-row"><button id="nk-invite">Copy invite link</button></div>
    <div id="nk-qr" class="hide"><div id="nk-qrimg"></div><p>No controller? Scan with a phone to use it as one.<br><small id="nk-qrurl"></small></p></div>
    <p class="nk-lbl"><span id="nk-count"></span></p><ul id="nk-list"></ul>
    <div class="nk-row"><button id="nk-start" class="nk-main" data-default>Start</button><button id="nk-leave">Leave</button></div>
    <p class="nk-hint" id="nk-wait">Waiting for the host to start</p>
  </div>
  <div id="nk-rotate"><div>Turn your phone sideways</div></div>`;
  document.body.appendChild(root);
  const $ = id => root.querySelector('#' + id);
  const home = $('nk-home'), room = $('nk-room'), err = $('nk-err');

  // name, color
  $('nk-name').value = me.name; $('nk-name').addEventListener('input', e => { me.name = e.target.value.trim().slice(0, 16) || 'Player'; save(); });
  const paintColors = () => { $('nk-colors').innerHTML = COLORS.map(c => `<button class="sw${c === me.color ? ' on' : ''}" style="--c:${hex(c)}" data-c="${c}" aria-label="Color"></button>`).join(''); };
  $('nk-colors').addEventListener('click', e => { const b = e.target.closest('[data-c]'); if (!b) return; me.color = +b.dataset.c; save(); paintColors(); }); paintColors();
  // quality and fullscreen
  $('nk-setb').onclick = () => settings.open(home);
  $('nk-full').onclick = () => toggleFullscreen();
  document.addEventListener('fullscreenchange', () => { $('nk-full').textContent = document.fullscreenElement ? 'Exit fullscreen' : 'Fullscreen'; });
  $('nk-hint').innerHTML = IS_TOUCH ? 'Tip: play sideways in fullscreen. A Bluetooth controller works too.' : 'Mouse and keyboard, or plug in an Xbox controller.';

  // host, join, solo
  const busy = on => { for (const id of ['nk-host', 'nk-join', 'nk-solo']) $(id).disabled = on; };
  const showRoom = () => { home.classList.add('hide'); room.classList.remove('hide'); input.menu(room); roster(); };
  const showHome = () => { room.classList.add('hide'); home.classList.remove('hide'); input.menu(home); busy(false); };
  $('nk-host').onclick = async () => {
    err.textContent = ''; busy(true); enterFullscreenOnPhone();
    // (hostRoom gives up waiting after 8 s but would keep trying behind the menu: leave() stops that, so Host can be pressed again)
    try { await net.hostRoom(me); showRoom(); history.replaceState(null, '', net.inviteLink()); } catch (e) { net.leave(); err.textContent = e === 'timeout' ? 'Could not open a room: the join service did not answer. Check the internet and try again.' : 'Could not open a room: ' + e; busy(false); }
  };
  const join = async () => {
    const code = $('nk-code').value.trim().toUpperCase(); if (code.length < 4) { err.textContent = 'Type the 5-letter code from the host.'; return; }
    err.textContent = 'Joining…'; busy(true); enterFullscreenOnPhone();
    try { await net.joinRoom(code, me); err.textContent = ''; showRoom(); } catch (e) { err.textContent = String(e); net.leave(); busy(false); }
  };
  $('nk-join').onclick = join; $('nk-code').addEventListener('keydown', e => { if (e.key === 'Enter') join(); });
  $('nk-code').addEventListener('input', e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); });
  $('nk-solo').onclick = () => { enterFullscreenOnPhone(); net.solo(me); L.hide(); onStart({ seed: Math.floor(Math.random() * 1e9), solo: true }); };

  // the room
  const roster = () => {
    const list = [...net.players.values()];
    $('nk-count').textContent = `Players ${list.length} / ${CONFIG.maxPlayers}`;
    $('nk-list').innerHTML = list.map(p => `<li><i style="background:${hex(p.color)}"></i>${esc(p.name)}${p.host ? ' <b>host</b>' : ''}${p.pad ? ' <b>phone</b>' : ''}${p.id === net.myId ? ' <em>you</em>' : ''}${net.host && p.ping ? ` <small>${p.ping} ms</small>` : ''}</li>`).join('');
    const qr = net.host && net.online && CONFIG.couch; $('nk-qr').classList.toggle('hide', !qr);
    if (qr && $('nk-qr').dataset.code !== net.code) { const u = net.padLink(); $('nk-qrimg').innerHTML = qrSvg(u); $('nk-qrurl').textContent = u.replace(/^https?:\/\//, '').replace(/[?].*$/, '') + ' · code ' + net.code; $('nk-qr').dataset.code = net.code; }
    $('nk-bigcode').textContent = net.code; $('nk-start').classList.toggle('hide', !net.host); $('nk-wait').classList.toggle('hide', net.host);
  };
  net.on('roster', () => { if (!room.classList.contains('hide')) roster(); });
  $('nk-invite').onclick = async () => {
    const link = net.inviteLink();
    try { if (IS_TOUCH && navigator.share) await navigator.share({ title: CONFIG.title, text: `Join my ${CONFIG.title} room: ${net.code}`, url: link }); else { await navigator.clipboard.writeText(link); $('nk-invite').textContent = 'Copied!'; setTimeout(() => $('nk-invite').textContent = 'Copy invite link', 1500); } } catch (e) { prompt('Send this link to your friends:', link); }
  };
  $('nk-start').onclick = () => { const seed = Math.floor(Math.random() * 1e9); net.started = true; net.broadcast({ t: 'start', seed }); };
  net.on('hostmsg', m => { if (m.t === 'start') { L.hide(); onStart({ seed: m.seed, solo: false }); } });
  $('nk-leave').onclick = () => { net.leave(); showHome(); onLeave && onLeave(); };
  root.addEventListener('nk-back', () => { if (!room.classList.contains('hide')) $('nk-leave').click(); });
  net.on('close', why => { L.show(); showHome(); err.textContent = why; onLeave && onLeave(why); });

  const L = {
    me, root,
    show() { root.classList.remove('hide'); input.menu(home.classList.contains('hide') ? room : home); },
    hide() { root.classList.add('hide'); input.menu(null); },
    home: showHome,
  };
  // invite links and test switches
  if (QS.get('room')) $('nk-code').value = QS.get('room').toUpperCase();
  input.menu(home);
  if (QS.get('autohost')) $('nk-host').click(); else if (QS.get('room') && QS.get('autojoin')) join();
  return L;
}

// fullscreen, and on phones lock the screen sideways where the browser allows it (Android Chrome; iPhone Safari can't, so we show "turn your phone")
export function toggleFullscreen() {
  try {
    if (document.fullscreenElement) { document.exitFullscreen(); return; }
    const el = document.documentElement, p = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : el.webkitRequestFullscreen && el.webkitRequestFullscreen();
    if (p && p.then) p.then(() => { try { const o = screen.orientation && screen.orientation.lock && screen.orientation.lock('landscape'); if (o && o.catch) o.catch(() => { }); } catch (e) { } }, () => { });
  } catch (e) { }
}
function enterFullscreenOnPhone() { if (IS_TOUCH && !document.fullscreenElement && !QS.get('nofs')) toggleFullscreen(); }
