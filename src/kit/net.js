// ---------- net: rooms with a 5-letter code, the host keeps the master copy ----------
// Star layout: every player talks to the host only. The host's browser runs the world and sends snapshots.
// Two channels per player: "rel" (ordered, for events: join, chat, hits, start) and "fast" (unordered,
// for snapshots and inputs, so one lost packet never holds up the next). Old fast messages are dropped by seq.
//
// Transports:
//   peer  (default) PeerJS over WebRTC, with STUN, plus TURN when one is set up (see config.js)
//   local (?net=local) BroadcastChannel: many tabs in one browser, no internet, for quick tests
//
// Things that go wrong in a living room, and what happens here:
//   the broker (the service that introduces two browsers) can't be reached   the host keeps trying, slower each time, and says
//                                                                            so with the 'broker' event; players already in keep playing
//   a link dies without a word (wifi blinked, a laptop slept)                each side notices by the silence: the host after 15 s,
//                                                                            a player after 6 s ('close', so its page can join again)
//   the host's page is busy for seconds (a slow TV building a game)          nobody hangs up: the path is still alive (see checkLink)
//   the same phone joins twice (a reload, the link opened again)             the new page takes the old one's place at once ('swap')
//   the host's page is reloaded                                              it opens the same room code again, so its players find it
import Peer from 'peerjs';
import { CONFIG, QS } from './config.js';

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0 or 1: easy to read out loud
export function makeCode(n = 5) { let s = ''; for (let i = 0; i < n; i++) s += ALPHA[Math.floor(Math.random() * ALPHA.length)]; return s; }
const peerId = code => `${CONFIG.gameId}-${code.toLowerCase()}`;
const KEEP = 'nk-room-' + CONFIG.gameId;   // this tab's room code, so a host that reloads opens the same room
const ICE = 'nk-ice';                      // the last TURN list, so joining again does not wait for the lookup
const OPEN_WAIT = 8000, SILENT = 15000, QUIET = 6000, HUNG = 20000, TAKEN = 70000;   // ms: the host's first wait for the broker; a player the host has not heard; a host a player has not heard (its path down too, or still up); how long a host asks for its old code back
const store = (where, k, v) => { try { const box = where === 'tab' ? sessionStorage : localStorage; if (v === undefined) return box.getItem(k); box.setItem(k, v); } catch (e) { } return null; }; // (a browser may refuse storage altogether)

// ICE servers: free STUN always; TURN relays the traffic when two homes or a phone on mobile data can't connect directly.
// Never rejects and never takes long: a lookup that hangs must not hold up the room (it did: the TV stayed black).
// After 3 s it answers with what it has (the last list, or STUN alone) and lets the lookup run on: when the list does
// arrive it is kept for the next join, and `late` hears it (a host puts it to use for the phones still to come).
const STUN = [{ urls: 'stun:stun.cloudflare.com:3478' }, { urls: 'stun:stun.l.google.com:19302' }];
let lookup = null; // the lookup under way: whoever asks meanwhile shares it
export function iceServers(late) {
  const url = CONFIG.turn.meteredUrl;
  if (!url || url === 'off') return Promise.resolve(CONFIG.turn.servers ? [...STUN, ...CONFIG.turn.servers] : STUN);
  // (Metered Open Relay: free 20 GB a month, credentials fetched from the browser. Its list brings a STUN of its own: one of ours is enough beside it)
  const full = list => [STUN[0], ...list];
  let saved = null; try { saved = JSON.parse(store('all', ICE) || 'null'); } catch (e) { }
  if (!saved || saved.u !== url || !Array.isArray(saved.l)) saved = null;
  if (saved && Date.now() - saved.t < 30 * 60e3) return Promise.resolve(full(saved.l));
  const spare = saved && Date.now() - saved.t < 24 * 3600e3 ? full(saved.l) : STUN; // what to go on with if the lookup is slow or fails
  if (!lookup) {
    const stop = new AbortController(), give = setTimeout(() => stop.abort(), 20000); // (given up after 20 s, so the next join asks afresh)
    lookup = fetch(url, { signal: stop.signal }).then(r => r.ok ? r.json() : Promise.reject(r.status))
      .then(l => { if (!Array.isArray(l)) throw new Error('not a list'); store('all', ICE, JSON.stringify({ u: url, t: Date.now(), l })); return full(l); })
      .finally(() => { clearTimeout(give); lookup = null; });
  }
  const asked = lookup;
  return new Promise(res => {
    let said = false;
    const say = (list, why) => { if (said) return false; said = true; clearTimeout(t); if (why) console.warn(`[net] TURN lookup ${why}, ${spare === STUN ? 'direct connections only' : 'using the last list'}`); res(list); return true; };
    const t = setTimeout(() => say(spare, 'is slow'), 3000);
    asked.then(list => { if (!say(list) && late) late(list); }, e => { say(spare, 'failed (' + ((e && e.message) || e) + ')'); });
  });
}
function peerOpts(ice = STUN) {
  const o = { debug: 0, config: { iceServers: ice } };
  if (QS.get('peerhost')) { o.host = QS.get('peerhost'); o.port = +(QS.get('peerport') || 9000); o.path = QS.get('peerpath') || '/myapp'; o.secure = false; }
  return o;
}
// A timer that keeps its pace when the page is not in front (a page's own timers are slowed there, and the players
// would take the host's silence for a dead link): a tiny worker ticks instead. Returns the function that stops it.
function steadyTimer(fn, ms) {
  let t = 0, w = null; const plain = () => { if (!t) t = setInterval(fn, ms); };
  try { w = new Worker(URL.createObjectURL(new Blob([`setInterval(()=>postMessage(0),${ms})`], { type: 'text/javascript' }))); w.onmessage = fn; w.onerror = () => { try { w.terminate(); } catch (e) { } w = null; plain(); }; } catch (e) { w = null; plain(); }
  return () => { clearInterval(t); t = -1; try { w && w.terminate(); } catch (e) { } };
}

// PeerJS refuses a JSON message of 16,300 bytes or more: it raises an error on the connection and sends nothing.
// So a message longer than PART characters goes as numbered pieces and is put back together on the other side.
// (5,000 characters is under the limit even if every one of them takes three bytes.)
const PART = 5000;
function sendWhole(c, m) {
  const s = JSON.stringify(m); if (s.length <= PART) { c.send(m); return; }
  const id = (sendWhole.n = (sendWhole.n || 0) + 1), n = Math.ceil(s.length / PART);
  for (let i = 0; i < n; i++) c.send({ t: '_part', id, i, n, s: s.slice(i * PART, (i + 1) * PART) });
}

export class Net {
  constructor() {
    this.host = false; this.online = false; this.code = ''; this.myId = 'solo'; this.brokerUp = false;
    this.players = new Map(); // id -> { id, name, color, ping }
    this.handlers = {}; this.conns = new Map(); this.hostConn = null; this.fastConn = null;
    this.peer = null; this.bc = null; this.seqOut = 0; this.seqIn = new Map(); this.parts = new Map(); this.transport = QS.get('net') === 'local' ? 'local' : 'peer';
  }
  on(ev, fn) { (this.handlers[ev] ||= []).push(fn); return this; }
  emit(ev, ...a) { for (const f of this.handlers[ev] || []) f(...a); }
  // one piece of a long message from `key`: answers the whole message once its last piece is in, else null
  _piece(key, m) {
    let P = this.parts.get(key); if (!P || P.id !== m.id) { P = { id: m.id, got: [], left: m.n | 0 }; this.parts.set(key, P); }
    if (!(m.i >= 0 && m.i < m.n) || typeof m.s !== 'string' || P.got[m.i] !== undefined) return null;
    P.got[m.i] = m.s; if (--P.left > 0) return null;
    this.parts.delete(key); try { return JSON.parse(P.got.join('')); } catch (e) { return null; }
  }
  get count() { return this.players.size; }

  // ----- host -----
  // Answers the room code once the broker has the room, and refuses after 8 s without one. Either way the host keeps
  // trying in the background ('broker' says true when the room is up and false while it is not): never wait on this
  // promise before showing something.
  async hostRoom(me) {
    const kept = store('tab', KEEP) || '';
    this.host = true; this.online = true; this.code = (QS.get('code') || kept || makeCode()).toUpperCase(); this.myId = 'h-' + this.code;
    this._sticky = !!(QS.get('code') || kept); this._taken = 0; this._tries = 0; this._opened = false; this._pingAt = 0; // sticky: a code we want back (ours before a reload)
    this._stopPing && this._stopPing(); this._stopPing = steadyTimer(() => this.pingAll(), 1500);
    this.players.clear(); this.players.set(this.myId, { id: this.myId, name: me.name, color: me.color, ping: 0, host: true });
    if (this.transport === 'local') {
      this.bc = new BroadcastChannel(`${CONFIG.gameId}-${this.code}`);
      this.bc.onmessage = e => { const d = e.data; if (d.to === 'host') this._hostGot(d.from, d.m, d.fast); };
      store('tab', KEEP, this.code); this._up(true); return this.code;
    }
    this._ice = iceServers(list => { this._ice = Promise.resolve(list); if (this.peer) this.peer.options.config = { iceServers: list }; }); // (a list that turns up late is put to use for the phones still to come)
    return new Promise((res, rej) => { this._hostRes = res; setTimeout(() => rej('timeout'), OPEN_WAIT); this._openHost(); });
  }
  _up(v) { if (this.brokerUp !== v) { this.brokerUp = v; this.emit('broker', v); } }
  _openHost() {
    if (!this.host || !this.online) return;
    const p = new Peer(peerId(this.code), peerOpts()); this.peer = p; let opened = false;
    this._ice.then(list => { if (this.peer === p) p.options.config = { iceServers: list }; }); // the TURN list is filled in when it arrives: the room does not wait for it
    p.on('open', () => { opened = this._opened = true; this._tries = 0; this._taken = 0; store('tab', KEEP, this.code); this._up(true); if (this._hostRes) { this._hostRes(this.code); this._hostRes = null; } });
    p.on('error', err => {
      const type = (err && err.type) || String(err);
      if (type === 'unavailable-id' && !opened && !this._opened) {
        // Somebody holds this room's id. If it is the code we had before a reload, it is our own old page: a broker that
        // never saw it close (the laptop slept, the browser died) lets go of it within a minute, and getting the same
        // code back is what brings every player back by itself. So ask again for a while (the 'close' below does);
        // a code we just made up is a stranger's room: take another at once.
        const now = Date.now(); if (!this._taken++) this._takenAt = now;
        if (!this._sticky || now - this._takenAt > TAKEN) this._renew();
      } else if (type !== 'peer-unavailable' && !this._tries) console.warn('[net]', type); // (once an outage, not once a try)
    });
    p.on('disconnected', () => { if (this.peer === p) this._again(); }); // lost the broker only: existing players keep playing
    p.on('close', () => { if (this.peer === p) this._again(); });        // it never got a room and gave up: start over
    p.on('connection', c => {
      const fast = c.metadata && c.metadata.ch === 'fast';
      c.on('open', () => { if (fast) { const r = this.conns.get(c.peer); if (r) r.fast = c; else c.close(); } else this.conns.set(c.peer, { rel: c, fast: null }); });
      c.on('data', m => this._hostGot(c.peer, m, fast));
      if (!fast) { const gone = () => { const r = this.conns.get(c.peer); if (r && r.rel === c) this._drop(c.peer, 'closed'); }; c.on('close', gone); c.on('error', gone); }
    });
  }
  // the broker is gone, or never answered: try again, a little later each time (half a second, then double, at most 15 s)
  _again() {
    if (!this.host || !this.online || this._againT) return;
    this._up(false);
    const wait = this._taken && !this._opened ? Math.min(3000, 500 + 250 * this._taken) : Math.min(15000, 500 * 2 ** this._tries++);
    this._againT = setTimeout(() => {
      this._againT = 0; const p = this.peer; if (!this.host || !this.online) return;
      try { if (!p || p.destroyed) this._openHost(); else if (p.disconnected) p.reconnect(); }
      catch (e) { console.warn('[net] reconnect', e); this._again(); } // (never destroy the peer here: that would close every player's link)
    }, wait);
  }
  _renew() { // another code for a room that never opened (nobody can be in it yet)
    const old = this.myId, me = this.players.get(old); this.code = makeCode(); this.myId = 'h-' + this.code; this._sticky = false; this._taken = 0;
    this.players.delete(old); if (me) { me.id = this.myId; this.players.set(this.myId, me); }
  }
  _hostGot(from, m, fast) {
    if (!m || typeof m !== 'object') return;
    if (m.t === '_part') { m = this._piece(from + (fast ? ' fast' : ''), m); if (!m || typeof m !== 'object') return; }
    if (fast && !this._fresh(from, m)) return;
    const pl = this.players.get(from); if (pl) pl.seen = performance.now();
    if (m.t === '_hello') {
      const uid = m.uid ? String(m.uid).slice(0, 24) : '';
      // the same browser again (its page reloaded, or the link was opened a second time): the new page takes over from
      // the old one at once, so a full room never refuses one of its own and nobody waits for the old page to time out
      if (uid) for (const p of [...this.players.values()]) if (p.uid === uid && p.id !== from) this._swap(p.id, from);
      if (this.players.size >= CONFIG.maxPlayers && !this.players.has(from)) { this._raw(from, { t: '_full' }); return; }
      if (this.started && !CONFIG.joinMidGame) { this._raw(from, { t: '_started' }); return; }
      const taken = new Set([...this.players.values()].map(p => p.color)); let color = m.color | 0;
      if (taken.has(color)) color = CONFIG.colors.find(c => !taken.has(c)) ?? color; // no two players share a color
      this.players.set(from, { id: from, name: String(m.name || 'Player').slice(0, 16), color, ping: 0, seen: performance.now(), ...(m.pad ? { pad: true } : {}), ...(uid ? { uid } : {}) }); // pad: a phone used as a controller (see couch.js)
      this._raw(from, { t: '_welcome', id: from, code: this.code });
      this._roster(); this.emit('join', from); return;
    }
    if (m.t === '_bye') { this._drop(from, 'bye'); return; }
    if (m.t === '_pong') { const p = this.players.get(from); if (p) p.ping = Math.round(performance.now() - m.s); return; }
    if (!this.players.has(from)) return;
    this.emit('msg', from, m);
  }
  // why (handed on with 'leave'): 'bye' its page closed or reloaded, 'closed' its link closed, 'silent' not a word for 15 s, 'kicked', 'moved' (see _swap)
  _left(id, why) { this.seqIn.delete(id); this.parts.delete(id); this.parts.delete(id + ' fast'); if (this.players.delete(id)) { this._roster(); this.emit('leave', id, why); } }
  // forget a player and close both of its channels (closing tells the other side it was dropped)
  _drop(id, why) { const r = this.conns.get(id); this.conns.delete(id); if (r) for (const c of [r.rel, r.fast]) try { c && c.close(); } catch (e) { } this._left(id, why); }
  // `old` gives way to `now`, the same browser's newer page. The old page is told, then closed. A game that keeps its
  // players by its own id (a seat, a name) hears 'swap' and moves what it keeps; any other game sees the old page
  // leave (why: 'moved') and the new one join in the same breath.
  _swap(old, now) {
    this._raw(old, { t: '_moved' }); const r = this.conns.get(old); this.conns.delete(old); this.players.delete(old); this.seqIn.delete(old); this.parts.delete(old); this.parts.delete(old + ' fast');
    this.emit('swap', old, now); this.emit('leave', old, 'moved'); setTimeout(() => { if (r) for (const c of [r.rel, r.fast]) try { c && c.close(); } catch (e) { } }, 400);
  }
  _roster() { this.broadcast({ t: '_roster', list: [...this.players.values()] }); this.emit('roster'); }
  _raw(id, m, fast) {
    if (this.bc) { this.bc.postMessage({ to: id, m }); return; }
    const r = this.conns.get(id); if (!r) return; const c = fast && r.fast && r.fast.open ? r.fast : r.rel; if (c && c.open) sendWhole(c, m);
  }
  // host -> everyone. fast: snapshots (dropped if late). The host's own copy goes through 'msg' too, so one handler serves all.
  // Phone controllers (players with pad: true) get only the kit's own messages, never game snapshots: couch.js talks to them.
  broadcast(m, { fast = false, except = null, self = true, pads = m.t[0] === '_' } = {}) {
    if (!this.host) return;
    if (fast) m.q = ++this.seqOut;
    if (this.bc) this.bc.postMessage({ to: '*', skip: except, m });
    else for (const id of this.conns.keys()) { const p = this.players.get(id); if (id !== except && p && (pads || !p.pad)) this._raw(id, m, fast); }
    if (self && except !== this.myId && m.t[0] !== '_') this.emit('hostmsg', m);
  }
  sendTo(id, m, fast) { if (id === this.myId) this.emit('hostmsg', m); else this._raw(id, m, fast); }
  kick(id) { this._raw(id, { t: '_kicked' }); setTimeout(() => this._drop(id, 'kicked'), 200); }
  // runs every second and a half: measures ping, and drops anyone silent for 15 s (a closed tab can take 30 s to time out in WebRTC).
  // The ping is also how a player knows the host is still there.
  pingAll() {
    if (!this.host || !this.online) return; const now = performance.now(), slept = this._pingAt && now - this._pingAt > 4000; this._pingAt = now;
    // (this page itself was asleep or stuck: what the players said meanwhile is still waiting to be read, so give them a moment)
    for (const p of [...this.players.values()]) if (p.id !== this.myId && p.seen) { if (slept) p.seen = Math.max(p.seen, now - SILENT + 4000); else if (now - p.seen > SILENT) this._drop(p.id, 'silent'); }
    this.broadcast({ t: '_ping', s: now }, { fast: true, self: false });
  }

  // ----- client -----
  async joinRoom(code, me) {
    this.host = false; this.online = true; this.code = code.toUpperCase().trim(); this._heard = this._dogAt = Date.now();
    const welcome = new Promise((res, rej) => { this._welcome = res; this._refuse = rej; setTimeout(() => rej('Could not reach that room. Check the code, or ask the host to make a new room.'), 15000); });
    clearInterval(this._dog); this._dog = setInterval(() => this.checkLink(), 1000);
    this._bye = () => this.leave(); addEventListener(this.transport === 'local' ? 'beforeunload' : 'pagehide', this._bye);
    const hello = { t: '_hello', name: me.name, color: me.color, pad: !!me.pad, uid: me.uid }; // uid: this browser's own id, so a phone that drops and joins again gets its seat back
    if (this.transport === 'local') {
      this.myId = 'c-' + Math.random().toString(36).slice(2, 8);
      this.bc = new BroadcastChannel(`${CONFIG.gameId}-${this.code}`);
      this.bc.onmessage = e => { const d = e.data; if ((d.to === '*' && d.skip !== this.myId) || d.to === this.myId) this._clientGot(d.m); };
      this.send(hello);
      return welcome;
    }
    // the TURN lookup and the broker are asked at the same time, and the id is made here: one trip to the broker instead of two
    const ice = iceServers(), p = new Peer(`${CONFIG.gameId}-p-${(Math.random().toString(36) + '00000000').slice(2, 10)}${Date.now().toString(36)}`, peerOpts()); this.peer = p;
    p.on('error', err => this._refuse && this._refuse(err.type === 'peer-unavailable' ? 'No room with that code. Check it and try again.' : 'Connection failed: ' + (err.type || err)));
    p.on('open', async id => {
      this.myId = id; const list = await ice; if (this.peer !== p || p.destroyed) return; p.options.config = { iceServers: list };
      const c = p.connect(peerId(this.code), { reliable: true, serialization: 'json' }); this.hostConn = c;
      c.on('open', () => {
        this.send(hello);
        const f = p.connect(peerId(this.code), { reliable: false, serialization: 'json', metadata: { ch: 'fast' } }); this.fastConn = f;
        f.on('data', m => this._clientGot(m, true));
      });
      c.on('data', m => this._clientGot(m));
      const lost = () => { if (this.online && this.peer === p) { this.online = false; this.emit('close', 'The host left or the connection dropped.', 'lost'); } };
      c.on('close', lost); c.on('error', lost);
    });
    return welcome;
  }
  // A link that died without a word looks alive to the browser for half a minute, and the page goes on showing its
  // buttons while nothing gets through. The host says something every second and a half, so six seconds of nothing
  // is a dead link: say so ('close', kind 'quiet'), and the page can join again. Runs once a second; a page may also
  // call it the moment it wakes up. (It reads the wall clock: a sleeping phone's other clock may stand still.)
  // Silence can also be a host that is busy: a slow TV building a game holds its page for seconds, and hanging up on
  // it would only add a rejoin to the hitch. The browser's own check of the path tells the two apart (it goes
  // "disconnected" about five seconds after the last packet, whatever the host's page is doing), so silence counts
  // at once when the path is down too, and only after HUNG when the path still looks fine.
  checkLink() {
    const now = Date.now(), gap = now - this._dogAt; this._dogAt = now;
    if (this.host || !this.online || this._welcome) return; // (still joining: joinRoom has its own clock)
    if (gap > SILENT + 3000) this._heard = 0; // this page was asleep so long that the host has given the player up
    else if (gap > 2500) this._heard = Math.max(this._heard, now - QUIET + 2500); // asleep a moment: let the link speak before judging it
    const quiet = now - this._heard; if (quiet <= QUIET) return;
    const pc = this.hostConn && this.hostConn.peerConnection, path = this.bc ? 'connected' : pc ? pc.iceConnectionState : ''; // (tabs of one browser have no path to lose)
    if (quiet > HUNG || (path !== 'connected' && path !== 'completed')) { this.online = false; this.emit('close', 'The connection dropped.', 'quiet'); }
  }
  _fresh(from, m) { if (!m.q) return true; const last = this.seqIn.get(from) || 0; if (m.q <= last) return false; this.seqIn.set(from, m.q); return true; }
  _clientGot(m, fast) {
    if (!m || typeof m !== 'object') return;
    this._heard = Date.now();
    if (m.t === '_part') { m = this._piece(fast ? 'host fast' : 'host', m); if (!m || typeof m !== 'object') return; }
    if (fast && !this._fresh('host', m)) return;
    switch (m.t) {
      case '_welcome': this.myId = m.id; this._welcome && this._welcome(this.code); this._welcome = null; return;
      case '_full': this._refuse && this._refuse(CONFIG.fullText || `That room is full (${CONFIG.maxPlayers} players).`); return;
      case '_started': this._refuse && this._refuse('That match has already started.'); return;
      case '_kicked': this.online = false; this.emit('close', 'The host removed you from the room.', 'kicked'); return;
      case '_moved': this.online = false; this.emit('close', 'You joined again from another page.', 'moved'); return;
      case '_roster': this.players = new Map(m.list.map(p => [p.id, p])); this.emit('roster'); return;
      case '_ping': this.send({ t: '_pong', s: m.s }, true); return;
    }
    this.emit('hostmsg', m);
  }
  // client -> host (the host sends to itself, so the same code path runs for everyone)
  send(m, fast = false) {
    if (this.host || !this.online) { if (m.t[0] !== '_') this.emit('msg', this.myId, m); return; }
    if (fast) m.q = ++this.seqOut;
    if (this.bc) { this.bc.postMessage({ to: 'host', from: this.myId, m, fast }); return; }
    const c = fast && this.fastConn && this.fastConn.open ? this.fastConn : this.hostConn;
    if (c && c.open) sendWhole(c, m);
  }

  // ----- solo: no network, the same API -----
  solo(me) { this.host = true; this.online = false; this.myId = 'solo'; this.players = new Map([['solo', { id: 'solo', name: me.name, color: me.color, ping: 0, host: true }]]); this.emit('roster'); }

  leave() {
    try { if (!this.host && this.online) this.send({ t: '_bye' }); } catch (e) { }
    this._stopPing && this._stopPing(); this._stopPing = null; clearInterval(this._dog); clearTimeout(this._againT); this._againT = 0; this.online = false; // first, so closing the connections below is not reported as the host dropping
    if (this._bye) { removeEventListener('pagehide', this._bye); removeEventListener('beforeunload', this._bye); this._bye = null; }
    try { this.bc && this.bc.close(); } catch (e) { }
    try { this.peer && this.peer.destroy(); } catch (e) { }
    this.bc = this.peer = this.hostConn = this.fastConn = null; this.conns.clear(); this.seqIn.clear(); this.online = false; this.host = false; this.started = false; this.brokerUp = false; this.players.clear();
  }
  // the phone-controller page for this room (pad.html beside the game): what the TV's QR code holds
  padLink() { const u = new URL('pad.html', location.href); u.search = ''; u.hash = ''; u.searchParams.set('room', this.code); for (const k of ['net', 'peerhost', 'peerport', 'turn']) if (QS.get(k)) u.searchParams.set(k, QS.get(k)); return u.toString(); }
  inviteLink() { const u = new URL(location.href); u.search = ''; u.searchParams.set('room', this.code); for (const k of ['net', 'peerhost', 'peerport']) if (QS.get(k)) u.searchParams.set(k, QS.get(k)); return u.toString(); }
}

// ---------- interpolation: draw remote things 100 ms in the past, between two snapshots ----------
export class Interp {
  constructor(delay = 100) { this.buf = []; this.delay = delay; }
  push(state, t = performance.now()) { this.buf.push({ t, s: state }); if (this.buf.length > 30) this.buf.shift(); }
  // lerp(a, b, k) blends two states; returns null until the first snapshot
  sample(lerp, now = performance.now()) {
    const b = this.buf, rt = now - this.delay; if (!b.length) return null;
    while (b.length > 2 && b[1].t <= rt) b.shift();
    if (b.length === 1 || rt <= b[0].t) return b[0].s;
    const [p, n] = b; return lerp(p.s, n.s, Math.min(1, (rt - p.t) / Math.max(1, n.t - p.t)));
  }
}
