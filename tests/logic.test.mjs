// Rules that need no browser. Run with: node --test tests/logic.test.mjs (npm test runs it first)
import test from 'node:test';
import assert from 'node:assert/strict';

// ----- phones as controllers (kit/couch.js): when a phone that went quiet lets go of its stick and buttons -----
// (the kit's settings read the page they run in: here they get a bare one)
for (const [k, v] of Object.entries({ location: { search: '' }, matchMedia: () => ({ matches: false }), window: {} })) globalThis[k] ??= v;
const { createCouch } = await import('../src/kit/couch.js');
// a room with one phone that holds its stick and a button, and a clock (R.t, ms) that the test moves by hand
function padRoom(fn) {
  const h = {}, R = { t: 5000 }, net = { host: true, players: new Map([['p1', { pad: true, name: 'Thumbs' }]]), on(ev, f) { (h[ev] ||= []).push(f); }, sendTo() { }, padLink: () => '' };
  const real = Object.getOwnPropertyDescriptor(performance, 'now');
  Object.defineProperty(performance, 'now', { value: () => R.t, configurable: true, writable: true });
  try {
    const couch = createCouch({ net, actions: { jump: { touch: 'JUMP' } } }); (h.join || []).forEach(f => f('p1'));
    R.say = () => h.msg.forEach(f => f('p1', { t: 'pad', x: 1, y: 0, lx: 0, ly: 0, b: 1, c: [1] })); // one word from the phone: stick right, button down
    R.say(); R.pad = couch.pad('p1');
    R.look = () => { couch.update(0.016); return R.pad.down('jump') && R.pad.move.x === 1; };          // one frame of the host: still held?
    fn(R);
  } finally { if (real) Object.defineProperty(performance, 'now', real); else delete performance.now; }
}

test('phones: one that says nothing for a second lets go of its stick and button, and not sooner', () => padRoom(R => {
  assert.ok(R.look() && R.pad.pressed('jump'), 'held, and pressed once, as soon as the phone says so');
  for (let n = 1; n <= 62; n++) { R.t += 16; assert.ok(R.look() && !R.pad.released('jump'), `still held after ${n * 16} ms of silence`); }
  R.t += 16; assert.equal(R.look(), false, 'let go after 1008 ms'); assert.ok(R.pad.released('jump') && R.pad.move.x === 0);
  R.t += 16; R.say(); assert.ok(R.look() && R.pad.pressed('jump'), 'and when it speaks again the button is down again');
}));

test('phones: a host page that was held up for seconds does not take that for the phones going quiet', () => padRoom(R => {
  R.look(); R.t += 16; R.look();
  for (const ms of [1500, 3000, 20000]) {
    R.t += ms; // the page did nothing at all: no frame, and the phone's words wait in the queue behind it
    assert.ok(R.look() && !R.pad.released('jump'), `the first frame after ${ms} ms still finds the button and the stick held (they let go here)`);
    R.t += 16; assert.ok(R.look(), 'and so does the next one');
    R.say(); R.t += 1; assert.ok(R.look() && !R.pad.pressed('jump'), '...with no second press when its words come through (it pressed again here)');
  }
}));

test('phones: a slow host does not cut the second short', () => padRoom(R => {
  // four looks a second, and the phone's last word lands a millisecond before one of them
  R.look(); R.t += 239; R.say(); R.t += 1;
  for (let n = 1; n <= 5; n++) { assert.ok(R.look(), `held at look ${n}, ${(n - 1) * 240 + 1} ms after its last word`); R.t += 240; }
  assert.equal(R.look(), false, 'let go at the look after a full second (1201 ms)');
}));

test('phones: a host whose tab is hidden looks once a second, and still lets a dead phone go', () => padRoom(R => {
  R.look(); let n = 0;
  while (n < 20) { R.t += 1000; n++; if (!R.look()) break; }
  assert.equal(n, 5, 'one look counts a quarter of a second at most, so the fifth look lets go');
}));
