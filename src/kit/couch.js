// ---------- couch: phones as controllers for a game on a TV or laptop ----------
// The TV (or laptop) hosts the room and shows a QR code. A phone scans it, opens pad.html and joins the room as a
// player with pad: true. The phone runs no game: it sends its sticks and buttons the moment they change, and the host
// moves that player in its own world, like any other thing it simulates.
//
//   const couch = createCouch({ net, actions: ACTIONS });   // on every machine; only the host uses it
//   every frame, after input.update(dt): couch.update(dt)
//   const p = couch.pad(id)       // null unless that player is a phone
//   p.move.x / p.move.y (-1..1, y forward), p.look.x / p.look.y (radians this frame), p.down('jump'), p.pressed('jump'), p.released('jump')
//   couch.status(id, { msg: 'Score 3', hp: 0.6, color })   // the phone's top bar; sent at most 5 times a second
//   couch.vibrate(id, 40)                                   // buzz the phone (Android; iPhone browsers can't)
//
// The phone shows one button per action that has a touch label (pause is left out), in ACTIONS order.
// A phone that stops talking (asleep, out of wifi) reads as sticks at rest and no button held, at once.
import { CONFIG } from './config.js';

const clamp = v => Math.max(-1, Math.min(1, +v || 0));
const STALE = 1000; // ms. A phone repeats where its sticks are at least 4 times a second, so a whole second of nothing is no hiccup of the wifi: it is asleep or out of reach
const EAR = 250;    // ms. The most one look at the pads counts towards that second: see update()

export function createCouch({ net, actions = {}, look = true, lookSpeed = 2.6 } = {}) {
  const buttons = Object.entries(actions).filter(([k, a]) => a.touch && k !== 'pause').slice(0, 6).map(([k, a]) => ({ a: k, label: a.touch }));
  const index = Object.fromEntries(buttons.map((b, i) => [b.a, i]));
  const bit = a => (index[a] == null ? 0 : 1 << index[a]);
  const pads = new Map(); let at = 0;

  function make(id) {
    const P = {
      id, move: { x: 0, y: 0 }, look: { x: 0, y: 0 }, seen: 0, quiet: 0,
      _lx: 0, _ly: 0, _b: 0, _prev: 0, _taps: 0, _press: 0, _rel: 0, _cnt: [], _status: '', _sentAt: 0,
      down: a => !!(P._b & bit(a)), pressed: a => !!(P._press & bit(a)), released: a => !!(P._rel & bit(a)),
    };
    pads.set(id, P); return P;
  }
  const C = {
    pads, buttons,
    pad: id => pads.get(id) || null,
    isPad: id => !!(net.players.get(id) || {}).pad,
    // the room's join page and its QR code
    link: () => net.padLink(),
    // what the phone needs to draw itself
    config(id) {
      const p = net.players.get(id); if (!p) return;
      net.sendTo(id, { t: 'padcfg', title: CONFIG.title, buttons, look, name: p.name, color: p.color });
    },
    status(id, s) {
      const P = pads.get(id); if (!P) return; const j = JSON.stringify(s);
      if (j === P._status) return; P._status = j; P._dirty = s;
    },
    vibrate(id, ms = 40) { if (pads.has(id)) net.sendTo(id, { t: 'padfb', vib: Math.min(400, ms | 0) }); },
    update(dt) {
      const now = performance.now(), was = at || now; at = now;
      for (const P of pads.values()) {
        // A phone that went quiet lets go of everything: its last stick kept steering for 15 s, until the host gave up on it.
        // Quiet is counted only while this page was listening: the time since the last look or the phone's last word,
        // and never more than EAR for one look. When the page itself is held up for a second (a level being built, a slow
        // frame, a hidden tab's slow clock) the phones' words are queued up behind it, not missing: counted as silence,
        // a button a thumb was holding let go and pressed again by itself.
        if (P.seen && (P.quiet += Math.min(EAR, now - Math.max(was, P.seen))) > STALE && (P._b || P.move.x || P.move.y || P._lx || P._ly)) { P.move.x = P.move.y = P._lx = P._ly = 0; P._b = 0; }
        P._press = ((P._b | P._taps) & ~P._prev) | P._taps; P._rel = P._prev & ~P._b; P._prev = P._b; P._taps = 0;
        P.look.x = P._lx * lookSpeed * dt; P.look.y = P._ly * lookSpeed * 0.7 * dt;
        if (P._dirty && now - P._sentAt > 200) { net.sendTo(P.id, { t: 'padfb', ...P._dirty }); P._dirty = null; P._sentAt = now; }
      }
    },
  };
  net.on('join', id => { if (net.host && C.isPad(id)) { if (!pads.has(id)) make(id); C.config(id); } });
  net.on('leave', id => pads.delete(id));
  net.on('msg', (from, m) => {
    if (m.t !== 'pad' || !net.host) return;
    const P = pads.get(from) || (C.isPad(from) ? make(from) : null); if (!P) return;
    P.move.x = clamp(m.x); P.move.y = clamp(m.y); P._lx = clamp(m.lx); P._ly = clamp(m.ly); P._b = m.b | 0; P.seen = performance.now(); P.quiet = 0;
    // each button also sends how many times it was pressed, so a tap shorter than one packet still counts
    if (Array.isArray(m.c)) m.c.forEach((n, i) => { const was = P._cnt[i]; if (was != null && n !== was) P._taps |= 1 << i; P._cnt[i] = n; });
  });
  return C;
}
