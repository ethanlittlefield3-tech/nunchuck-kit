// ---------- net: rooms with a 5-letter code, the host keeps the master copy ----------
// Star layout: every player talks to the host only. The host's browser runs the world and sends snapshots.
// Two channels per player: "rel" (ordered, for events: join, chat, hits, start) and "fast" (unordered,
// for snapshots and inputs, so one lost packet never holds up the next). Old fast messages are dropped by seq.
//
// Transports:
//   peer  (default) PeerJS over WebRTC, with STUN, plus TURN when one is set up (see config.js)
//   local (?net=local) BroadcastChannel: many tabs in one browser, no internet, for quick tests
import Peer from 'peerjs';
import { CONFIG, QS } from './config.js';

const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0 or 1: easy to read out loud
export function makeCode(n = 5) { let s = ''; for (let i = 0; i < n; i++) s += ALPHA[Math.floor(Math.random() * ALPHA.length)]; return s; }
const peerId = code => `${CONFIG.gameId}-${code.toLowerCase()}`;

// ICE servers: free STUN always; TURN relays the traffic when two homes or a phone on mobile data can't connect directly
async function iceServers() {
  const list = [{ urls: 'stun:stun.cloudflare.com:3478' }, { urls: 'stun:stun.l.google.com:19302' }];
  try {
    if (CONFIG.turn.meteredUrl && CONFIG.turn.meteredUrl !== 'off') { // Metered Open Relay: free 20 GB a month, credentials fetched from the browser
      const r = await fetch(CONFIG.turn.meteredUrl); if (r.ok) list.push(...(await r.json()));
    } else if (CONFIG.turn.servers) list.push(...CONFIG.turn.servers);
  } catch (e) { console.warn('[net] TURN unavailable, direct connections only', e); }
  return list;
}
async function peerOpts() {
  const o = { debug: 0, config: { iceServers: await iceServers() } };
  if (QS.get('peerhost')) { o.host = QS.get('peerhost'); o.port = +(QS.get('peerport') || 9000); o.path = QS.get('peerpath') || '/myapp'; o.secure = false; }
  return o;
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
    this.host = false; this.online = false; this.code = ''; this.myId = 'solo';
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
  async hostRoom(me) {
    this.host = true; this.online = true; this.code = QS.get('code') || makeCode(); this.myId = 'h-' + this.code;
    clearInterval(this._pinger); this._pinger = setInterval(() => this.pingAll(), 1500);
    this.players.clear(); this.players.set(this.myId, { id: this.myId, name: me.name, color: me.color, ping: 0, host: true });
    if (this.transport === 'local') {
      this.bc = new BroadcastChannel(`${CONFIG.gameId}-${this.code}`);
      this.bc.onmessage = e => { const d = e.data; if (d.to === 'host') this._hostGot(d.from, d.m, d.fast); };
      return this.code;
    }
    const opts = await peerOpts();
    return new Promise((res, rej) => {
      const p = new Peer(peerId(this.code), opts); this.peer = p;
      p.on('open', () => res(this.code));
      p.on('error', err => {
        if (err.type === 'unavailable-id') { p.destroy(); this.code = makeCode(); this.myId = 'h-' + this.code; this.hostRoom(me).then(res, rej); }
        else if (!this.online) rej(err.type || String(err)); else console.warn('[net]', err.type);
      });
      p.on('connection', c => {
        const fast = c.metadata && c.metadata.ch === 'fast';
        c.on('open', () => { if (fast) { const r = this.conns.get(c.peer); if (r) r.fast = c; else c.close(); } else this.conns.set(c.peer, { rel: c, fast: null }); });
        c.on('data', m => this._hostGot(c.peer, m, fast));
        if (!fast) { const gone = () => { const r = this.conns.get(c.peer); if (r && r.rel === c) { this.conns.delete(c.peer); this._left(c.peer); try { c.close(); } catch (e) { } } }; c.on('close', gone); c.on('error', gone); } // (closing it tells the other side it was dropped)
      });
      p.on('disconnected', () => { try { p.reconnect(); } catch (e) { } }); // lost the broker only: existing players keep playing
    });
  }
  _hostGot(from, m, fast) {
    if (!m || typeof m !== 'object') return;
    if (m.t === '_part') { m = this._piece(from + (fast ? ' fast' : ''), m); if (!m || typeof m !== 'object') return; }
    if (fast && !this._fresh(from, m)) return;
    const pl = this.players.get(from); if (pl) pl.seen = performance.now();
    if (m.t === '_hello') {
      if (this.players.size >= CONFIG.maxPlayers && !this.players.has(from)) { this._raw(from, { t: '_full' }); return; }
      if (this.started && !CONFIG.joinMidGame) { this._raw(from, { t: '_started' }); return; }
      const taken = new Set([...this.players.values()].map(p => p.color)); let color = m.color | 0;
      if (taken.has(color)) color = CONFIG.colors.find(c => !taken.has(c)) ?? color; // no two players share a color
      this.players.set(from, { id: from, name: String(m.name || 'Player').slice(0, 16), color, ping: 0, seen: performance.now(), ...(m.pad ? { pad: true } : {}) }); // pad: a phone used as a controller (see couch.js)
      this._raw(from, { t: '_welcome', id: from, code: this.code });
      this._roster(); this.emit('join', from); return;
    }
    if (m.t === '_bye') { this.conns.delete(from); this._left(from); return; }
    if (m.t === '_pong') { const p = this.players.get(from); if (p) p.ping = Math.round(performance.now() - m.s); return; }
    if (!this.players.has(from)) return;
    this.emit('msg', from, m);
  }
  _left(id) { if (this.players.delete(id)) { this._roster(); this.emit('leave', id); } }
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
  kick(id) { this._raw(id, { t: '_kicked' }); setTimeout(() => { const r = this.conns.get(id); if (r) r.rel.close(); this._left(id); }, 200); }
  // call every second or two: measures ping, and drops anyone silent for 15 s (a closed tab can take 30 s to time out in WebRTC)
  pingAll() {
    if (!this.host || !this.online) return; const now = performance.now();
    for (const p of [...this.players.values()]) if (p.id !== this.myId && p.seen && now - p.seen > 15000) { const r = this.conns.get(p.id); this.conns.delete(p.id); try { r && r.rel.close(); } catch (e) { } this._left(p.id); }
    this.broadcast({ t: '_ping', s: now }, { fast: true, self: false });
  }

  // ----- client -----
  async joinRoom(code, me) {
    this.host = false; this.online = true; this.code = code.toUpperCase().trim();
    const welcome = new Promise((res, rej) => { this._welcome = res; this._refuse = rej; setTimeout(() => rej('Could not reach that room. Check the code, or ask the host to make a new room.'), 15000); });
    if (this.transport === 'local') {
      this.myId = 'c-' + Math.random().toString(36).slice(2, 8);
      this.bc = new BroadcastChannel(`${CONFIG.gameId}-${this.code}`);
      this.bc.onmessage = e => { const d = e.data; if ((d.to === '*' && d.skip !== this.myId) || d.to === this.myId) this._clientGot(d.m); };
      addEventListener('beforeunload', () => this.leave());
      this.send({ t: '_hello', name: me.name, color: me.color, pad: !!me.pad });
      return welcome;
    }
    const opts = await peerOpts();
    const p = new Peer(undefined, opts); this.peer = p;
    addEventListener('pagehide', () => this.leave());
    p.on('error', err => this._refuse && this._refuse(err.type === 'peer-unavailable' ? 'No room with that code. Check it and try again.' : 'Connection failed: ' + (err.type || err)));
    p.on('open', id => {
      this.myId = id;
      const c = p.connect(peerId(this.code), { reliable: true, serialization: 'json' }); this.hostConn = c;
      c.on('open', () => {
        this.send({ t: '_hello', name: me.name, color: me.color, pad: !!me.pad });
        const f = p.connect(peerId(this.code), { reliable: false, serialization: 'json', metadata: { ch: 'fast' } }); this.fastConn = f;
        f.on('data', m => this._clientGot(m, true));
      });
      c.on('data', m => this._clientGot(m));
      const lost = () => { if (this.online) { this.online = false; this.emit('close', 'The host left or the connection dropped.'); } };
      c.on('close', lost); c.on('error', lost);
    });
    return welcome;
  }
  _fresh(from, m) { if (!m.q) return true; const last = this.seqIn.get(from) || 0; if (m.q <= last) return false; this.seqIn.set(from, m.q); return true; }
  _clientGot(m, fast) {
    if (!m || typeof m !== 'object') return;
    if (m.t === '_part') { m = this._piece(fast ? 'host fast' : 'host', m); if (!m || typeof m !== 'object') return; }
    if (fast && !this._fresh('host', m)) return;
    switch (m.t) {
      case '_welcome': this.myId = m.id; this._welcome && this._welcome(this.code); this._welcome = null; return;
      case '_full': this._refuse && this._refuse(`That room is full (${CONFIG.maxPlayers} players).`); return;
      case '_started': this._refuse && this._refuse('That match has already started.'); return;
      case '_kicked': this.online = false; this.emit('close', 'The host removed you from the room.'); return;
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
    clearInterval(this._pinger); this.online = false; // first, so closing the connections below is not reported as the host dropping
    try { this.bc && this.bc.close(); } catch (e) { }
    try { this.peer && this.peer.destroy(); } catch (e) { }
    this.bc = this.peer = this.hostConn = this.fastConn = null; this.conns.clear(); this.seqIn.clear(); this.online = false; this.host = false; this.started = false; this.players.clear();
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
