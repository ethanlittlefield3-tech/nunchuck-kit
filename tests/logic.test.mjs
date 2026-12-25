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

// ----- no zoom by accident on a phone (src/kit/nozoom.js): what happens to each finger -----
const { startMode, endAct, secondTap, zoomOf, ZOOMED } = await import('../src/kit/nozoom.js');
const finger = o => startMode({ fingers: 1, surface: false, editable: false, zoomed: false, cancelable: true, ...o });
const lift = o => endAct({ mode: 'native', tap: true, second: false, editable: false, zoomed: false, cancelable: true, ...o });

test('zoom: a touch on a stick or a big button is refused outright, and a lone tap anywhere else is left to the browser', () => {
  assert.equal(finger({ surface: true }), 'game');
  assert.equal(finger({ surface: true, fingers: 2 }), 'game');
  assert.equal(finger({}), 'native');
  assert.equal(lift({}), '', 'a lone tap is the browser\'s own click');
  assert.equal(lift({ mode: 'game' }), '', 'a stick or big button works by pointer events: there is no click to pass on');
});

test('zoom: a second finger is a pinch to the browser, so it is refused, and its tap still clicks', () => {
  assert.equal(finger({ fingers: 2 }), 'mine');
  assert.equal(lift({ mode: 'mine' }), 'click');
  assert.equal(lift({ mode: 'mine', tap: false }), '', 'a finger that slid away was not a tap');
});

test('zoom: the second of two quick taps is taken from the browser and clicked by hand, so no tap is lost and none doubles', () => {
  assert.equal(lift({ second: true }), 'click');
  assert.equal(lift({ second: true, tap: false }), '', 'a drag is not a tap');
  assert.equal(lift({ second: true, cancelable: false }), '', 'what the browser will not let go of stays the browser\'s, or the tap would count twice');
  assert.equal(lift({ second: true, editable: true }), '', 'a text field keeps its double tap (it picks a word)');
});

test('zoom: a text field always gets its touches', () => {
  assert.equal(finger({ editable: true }), 'native');
  assert.equal(finger({ editable: true, fingers: 2 }), 'native');
});

test('zoom: a page that is zoomed in steps aside, so a pinch or a double tap can zoom it back out', () => {
  assert.equal(finger({ zoomed: true, surface: true }), 'native');
  assert.equal(finger({ zoomed: true, fingers: 2 }), 'native');
  assert.equal(lift({ zoomed: true, second: true }), '');
});

test('zoom: two taps are a double tap when they are close in time and place, a little wider than the browsers count', () => {
  const first = { x: 100, y: 100, t: 1000 };
  assert.ok(secondTap(first, 100, 100, 1100));
  assert.ok(secondTap(first, 140, 120, 1349), 'the browsers allow about 45 px and 350 ms');
  assert.ok(secondTap(first, 100, 100, 1499));
  assert.ok(!secondTap(first, 100, 100, 1500), 'half a second later it is a new tap');
  assert.ok(!secondTap(first, 100, 161, 1100), 'somewhere else it is another button');
  assert.ok(!secondTap(null, 100, 100, 1100), 'the first tap is never a second');
});

test('zoom: how far a page is zoomed in is its width over the width that shows', () => {
  assert.equal(zoomOf(390, 390), 1);
  assert.equal(zoomOf(390, 195), 2);
  assert.ok(zoomOf(1280, 1280) < ZOOMED, 'a big screen page laid out 1280 wide on a phone is not zoomed in');
  assert.ok(zoomOf(390, 371) > ZOOMED, 'five percent counts');
  assert.ok(zoomOf(390, 384) > ZOOMED, 'and so do the last two percent of a pinch that stopped short: the page must still step aside, or they can never be undone');
  assert.ok(zoomOf(390, 389) < ZOOMED && zoomOf(320, 319.4) < ZOOMED, 'a pixel of rounding does not');
  assert.equal(zoomOf(390, 0), 1, 'a browser that gives no width is not called zoomed');
});

// ----- a remark must not hide code (tools/remarks.mjs, which the build runs over src, tests and tools) -----
const { hidden, check } = await import('../tools/remarks.mjs');
test('remarks: code typed behind a // on the same line is found, because it no longer runs', () => {
  assert.equal(hidden('gun.load(n); // (fuller as the table empties) gun.empty();').length, 1, 'a statement behind the remark');
  assert.equal(hidden('if (a) { b(); } // (why) c = 1; }').length, 1, 'and one that takes the closing bracket with it');
  assert.deepEqual(hidden('a();\nb(); // why c();\nd();').map(h => h[0]), [2], 'with the line it is on');
});
test('remarks: an ordinary remark is left alone', () => {
  for (const ok of ['a(); // why', '// b();', 'x = 1; // see foo()', 'a(); // one; two', 'const u = "http://x.y/z;"; f();', 'const r = /\\/\\//.test(s); go();', 'f(); /* g(); */ h();', 'x = a / b; // half; of it'])
    assert.equal(hidden(ok).length, 0, ok);
});
test('remarks: no line of the kit, its tests or its tools hides code behind a remark', () => assert.deepEqual(check(), []));

