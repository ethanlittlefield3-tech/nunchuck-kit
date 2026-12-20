// ---------- headless test: phones as controllers (couch mode) ----------
// A TV host opens a room and shows a QR code; two phones open pad.html from it, join, and steer and shove
// their characters on the host's screen. Usage: npm test (or node tests/couch.mjs after npm run build).
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { serve } from '../tools/serve.mjs';
const require = createRequire(import.meta.url);
let playwright; try { playwright = require('playwright'); } catch { playwright = await import('playwright'); }
const { chromium, devices } = playwright;
// the quality pick is saved under the game's own id (src/kit/config.js): a game made from this template has another one
const QKEY = 'nk-quality-' + ((readFileSync(new URL('../src/kit/config.js', import.meta.url), 'utf8').match(/gameId:\s*['"]([^'"]+)['"]/) || [])[1] || 'nk-playground');

const PORT = 8098, PEER = 9001, Q = `nosplash=1&nofs=1&peerhost=127.0.0.1&peerport=${PEER}&turn=off&test=1`; let CODE = '';
const SLOW = Math.max(1, +process.env.TEST_SLOW || 1);
mkdirSync('tests/out', { recursive: true });
const peer = spawn(process.execPath, ['tools/peerserver.cjs'], { stdio: 'ignore', env: { ...process.env, PORT: String(PEER) } });
const http = serve('dist', PORT);
await new Promise(r => setTimeout(r, 800));

const results = []; const ok = (name, pass, info = '') => { results.push(pass); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`); };
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const errors = [];
// A tab nobody can see, played out by the browser's own rules (a headless page is never hidden): no animation frames,
// the page's clocks slowed to one tick a second, and the page told it is hidden. __sight(frames, clock, hidden) sets each.
const sightInit = () => {
  const raf = window.requestAnimationFrame.bind(window), si = window.setInterval.bind(window); let parked = [], noraf = false, slow = false;
  window.requestAnimationFrame = cb => { if (noraf) { parked.push(cb); return 0; } return raf(cb); };
  window.setInterval = (fn, ms, ...a) => { let at = 0; return si((...b) => { if (slow && ms < 1000) { const now = performance.now(); if (now - at < 1000) return; at = now; } fn(...b); }, ms, ...a); };
  window.__sight = (frames, clock, hidden) => {
    noraf = !frames; slow = !clock; if (frames) { const p = parked; parked = []; p.forEach(cb => raf(cb)); }
    Object.defineProperty(document, 'hidden', { get: () => !!hidden, configurable: true }); Object.defineProperty(document, 'visibilityState', { get: () => hidden ? 'hidden' : 'visible', configurable: true }); document.dispatchEvent(new Event('visibilitychange'));
  };
};
async function open(name, url, ctxOpts = {}, init = null) {
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 }, ...ctxOpts });
  await ctx.addInitScript(k => { if (!localStorage.getItem(k)) localStorage.setItem(k, 'low'); }, QKEY);
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage(); page.on('pageerror', e => errors.push(`${name}: ${e.message}`));
  await page.goto(url, { timeout: 60000 * SLOW }); return page;
}
const waitFor = async (page, fn, arg, ms = 45000) => { try { await page.waitForFunction(fn, arg, { timeout: ms * SLOW, polling: 200 }); return true; } catch { return false; } };
// ----- zoom on a phone (see src/kit/nozoom.js) -----
const zoomOf = p => p.evaluate(() => Math.round(document.documentElement.clientWidth / visualViewport.width * 100) / 100);
// a browser that ignores what the page asks for, as Safari does on an iPhone: no scale limits, no touch-action
const likeSafari = async p => { await p.evaluate(() => { document.querySelector('meta[name=viewport]').content = 'width=device-width,initial-scale=1'; const s = document.createElement('style'); s.textContent = '*{touch-action:auto!important}'; document.head.appendChild(s); }); await drawn(p); };
const touch = (cdp, type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
// what the fingers did reaches the page's own numbers with its next frame: wait for two of them, however slowly the machine draws
const drawn = async p => { await p.waitForTimeout(350); await p.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 60))))); };
// two real fingers on a line through x, y, from d0 to d1 px from the middle (apart, or together)
const pinch = async (p, cdp, x, y, d0, d1) => {
  const pts = d => [{ x: x - d, y, id: 1 }, { x: x + d, y, id: 2 }];
  await touch(cdp, 'touchStart', pts(d0)); for (let i = 1; i <= 12; i++) { await touch(cdp, 'touchMove', pts(d0 + (d1 - d0) * i / 12)); await p.waitForTimeout(16); }
  await touch(cdp, 'touchEnd', []); await drawn(p);
};
const quickTaps = async (p, x, y, n) => { for (let i = 0; i < n; i++) { await p.touchscreen.tap(x, y); await p.waitForTimeout(70); } };
const phonePos = (host, name) => host.evaluate(n => { const p = [...KIT.net.players.values()].find(p => p.name === n); const P = p && KIT.game.players.get(p.id); return P && P.last ? [P.last.x, P.last.z] : null; }, name);

try {
  const tvUrl = `http://127.0.0.1:${PORT}/?${Q}&autohost=1&name=TV`;
  const tv = await open('tv', tvUrl, {}, sightInit);
  ok('The TV opens a room', await waitFor(tv, () => window.KIT && /^[A-Z2-9]{5}$/.test(KIT.net.code || '') && KIT.net.brokerUp)); CODE = await tv.evaluate(() => KIT.net.code);
  ok('The room screen shows a QR code for phones', await waitFor(tv, () => !!document.querySelector('#nk-qrimg svg path')));
  const link = await tv.evaluate(() => KIT.net.padLink());
  ok('The QR code opens pad.html with the room code', link.includes('/pad.html?room=' + CODE), link);
  await tv.screenshot({ path: 'tests/out/couch-tv-lobby.png' });

  // the phones open the QR link (plus the test's local broker settings)
  const phoneUrl = n => `http://127.0.0.1:${PORT}/pad.html?room=${CODE}&autojoin=1&name=${n}&${Q}`;
  const p1 = await open('phone1', phoneUrl('Thumbs'), { ...devices['Pixel 7 landscape'] });
  const p2 = await open('phone2', phoneUrl('Pocket'), { ...devices['iPhone 13'] });
  ok('Both phones join the room as controllers', await waitFor(tv, () => [...KIT.net.players.values()].filter(p => p.pad).length === 2));
  ok('Each phone gets the game\'s buttons', (await Promise.all([p1, p2].map(p => waitFor(p, () => document.querySelectorAll('#pbtns button').length === 3)))).every(Boolean));
  ok('The TV lobby marks them as phones', await waitFor(tv, () => (document.getElementById('nk-list').textContent.match(/phone/g) || []).length === 2));
  await p1.screenshot({ path: 'tests/out/couch-phone.png' });

  // start the match from the TV
  await tv.click('#nk-start', { force: true });
  ok('The match starts with both phone players in it', await waitFor(tv, () => KIT.game.running && [...KIT.game.players.values()].filter(P => P.ch).length === 2));
  await p1.evaluate(() => { window.__snaps = 0; PAD.net.on('hostmsg', m => { if (m.t === 'snap') window.__snaps++; }); });

  // phone 1 holds its left stick forward: drag up from the middle of the left zone
  const before = await phonePos(tv, 'Thumbs');
  const z = await p1.locator('#zl').boundingBox(); const cx = z.x + z.width / 2, cy = z.y + z.height / 2;
  await p1.mouse.move(cx, cy); await p1.mouse.down(); await p1.mouse.move(cx, cy - 60, { steps: 4 });
  const moved = await waitFor(tv, ([n, b]) => { const p = [...KIT.net.players.values()].find(p => p.name === n); const P = p && KIT.game.players.get(p.id); return P && P.last && Math.hypot(P.last.x - b[0], P.last.z - b[1]) > 2; }, ['Thumbs', before]);
  await p1.mouse.up();
  const after = await phonePos(tv, 'Thumbs');
  ok('Holding the phone\'s stick walks its character on the TV', moved, `${before} -> ${after}`);

  // the host's tab goes behind another one: the world must keep its pace for everyone else
  { const t1 = await tv.evaluate(() => KIT.game.t), at = Date.now(); await tv.evaluate(() => window.__sight(false, false, true));
    const got = await waitFor(tv, t => KIT.game.t >= t + 3, t1, 20000), took = Date.now() - at; await tv.evaluate(() => window.__sight(true, true, false));
    ok('The host\'s tab hidden behind another: its world keeps real time (3 seconds of the match take about 3 seconds, not 30)', got && took >= 2000 && took < 6500, took + ' ms'); }

  // a quick tap on SHOVE is counted even if it is shorter than one packet
  await p2.evaluate(() => { const b = document.querySelector('#pbtns button:nth-child(2)'), o = { bubbles: true, pointerId: 7, pointerType: 'touch' }; b.dispatchEvent(new PointerEvent('pointerdown', o)); b.dispatchEvent(new PointerEvent('pointerup', o)); });
  ok('A quick tap on SHOVE shoves on the TV', await waitFor(tv, () => { const p = [...KIT.net.players.values()].find(p => p.name === 'Pocket'); const s = p && KIT.game.scores[p.id]; return s && s.shoves >= 1; }));
  ok('The phone shows its score from the TV', await waitFor(p2, () => /Score/.test(document.getElementById('pmsg').textContent)));
  ok('Phones are not sent the game\'s snapshots', (await p1.evaluate(() => window.__snaps)) === 0);
  await tv.screenshot({ path: 'tests/out/couch-tv-match.png' });

  // ----- the connection going wrong -----
  const inMatch = n => waitFor(tv, n => [...KIT.net.players.values()].filter(p => p.pad).length === n && [...KIT.game.players.values()].filter(P => P.ch).length === n, n);
  const playing = p => waitFor(p, () => document.body.classList.contains('playing') && !document.body.classList.contains('lost') && !!PAD.net && PAD.net.online);
  // ----- no zoom by accident on a phone -----
  // Mashing a button is a double tap to the phone's browser and two thumbs moving apart are a pinch. An iPhone's browser
  // ignores what the page says about that, so the page refuses the gestures itself (src/kit/nozoom.js).
  {
    const ph = p2, cdp = await ph.context().newCDPSession(ph), mid = async sel => { const b = await ph.locator(sel).first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
    const [bx, by] = await mid('#pbtns button[data-i="0"]'), [sx, sy] = await mid('#zl'), c0 = await ph.evaluate(() => PAD.S.c[0]);
    await quickTaps(ph, bx, by, 4);
    ok('Four quick taps on a phone\'s button are four presses', await waitFor(ph, c => ((PAD.S.c[0] - c) & 255) === 4, c0, 3000), ((await ph.evaluate(() => PAD.S.c[0])) - c0) + ' presses');
    await likeSafari(ph);
    const [tx, ty] = await mid('#pbar'); await pinch(ph, cdp, tx, ty, 20, 120);
    ok('Two fingers moving apart do not zoom the phone page, even in a browser that ignores the page\'s settings as an iPhone does', (await zoomOf(ph)) === 1, 'zoom ' + await zoomOf(ph));
    await touch(cdp, 'touchStart', [{ x: sx, y: sy, id: 1 }]); await touch(cdp, 'touchStart', [{ x: sx, y: sy, id: 1 }, { x: bx, y: by, id: 2 }]);
    for (let i = 1; i <= 10; i++) { await touch(cdp, 'touchMove', [{ x: sx - i * 5, y: sy + i * 3, id: 1 }, { x: bx, y: by, id: 2 }]); await ph.waitForTimeout(16); }
    const both = await waitFor(ph, () => PAD.S.mx < -0.5 && PAD.held.size === 1, null, 3000), was = await ph.evaluate(() => PAD.S.mx + ' ' + PAD.held.size);
    await touch(cdp, 'touchEnd', []); await drawn(ph);
    ok('...nor a thumb on the stick and a thumb on a button moving apart, and both keep working', both && (await zoomOf(ph)) === 1, `zoom ${await zoomOf(ph)}, stick and buttons held: ${was}`);
    // zoomed anyway: a pinch the page never sees as touches
    await cdp.send('Input.synthesizePinchGesture', { x: 190, y: 300, scaleFactor: 2, relativeSpeed: 800 });
    const bar = await waitFor(ph, () => PAD.zoomed && !!document.getElementById('nk-unzoom'), null, 5000);
    const geo = await ph.evaluate(() => { const b = document.getElementById('nk-unzoom'), r = b && b.getBoundingClientRect(), v = visualViewport; return r && { bar: [r.left, r.top, r.right, r.bottom].map(Math.round), shows: [v.offsetLeft, v.offsetTop, v.offsetLeft + v.width, v.offsetTop + v.height].map(Math.round), text: b.textContent }; });
    ok('A phone page that is zoomed anyway says so, in a bar across the top of what shows', bar && !!geo && [0, 1, 2].every(i => Math.abs(geo.bar[i] - geo.shows[i]) <= 1) && geo.bar[3] < geo.shows[3] && /Zoomed in/.test(geo.text), JSON.stringify(geo));
    await ph.screenshot({ path: 'tests/out/couch-phone-zoomed.png' });
    await ph.evaluate(() => { window.__fits = 0; addEventListener('resize', () => window.__fits++); });
    for (let i = 0; i < 3 && (await zoomOf(ph)) > 1; i++) await pinch(ph, cdp, 195, 300, 90, 15);
    ok('...and steps aside, so two fingers moving together zoom it back out (the buttons used to block that)', (await zoomOf(ph)) === 1 && await waitFor(ph, () => !PAD.zoomed && !document.getElementById('nk-unzoom'), null, 5000), 'zoom ' + await zoomOf(ph));
    ok('...and then tells the page to fit itself again', await waitFor(ph, () => window.__fits > 0, null, 3000));
    await cdp.send('Input.synthesizePinchGesture', { x: 190, y: 300, scaleFactor: 1.7, relativeSpeed: 800 }); await waitFor(ph, () => !!document.getElementById('nk-unzoom'), null, 5000);
    const before = ph.url(), at = await ph.evaluate(() => { const b = document.getElementById('nk-unzoom').getBoundingClientRect(), v = visualViewport; return [(b.left + b.width / 2 - v.offsetLeft) * v.scale, (b.top + b.height / 2 - v.offsetTop) * v.scale]; });
    await ph.touchscreen.tap(at[0], at[1]);
    const fresh = await waitFor(ph, u => location.href !== u && document.body.classList.contains('playing') && !document.body.classList.contains('lost') && document.querySelectorAll('#pbtns button').length === 3, before, 20000);
    ok('A tap on the bar opens the phone page afresh, the one thing that always resets the zoom', fresh && (await zoomOf(ph)) === 1, 'zoom ' + await zoomOf(ph));
    ok('...and the phone is the same player in the match', await playing(ph) && await inMatch(2) && await tv.evaluate(() => [...KIT.net.players.values()].filter(p => p.name === 'Pocket').length === 1), await tv.evaluate(() => [...KIT.net.players.values()].map(p => p.name).join()));
  }
  // a phone whose page loads again (a pull to refresh, the browser threw the page out) is the same player
  await p1.reload();
  ok('A phone that reloads its page is back by itself: still two phones in the match, one of them Thumbs', await playing(p1) && await inMatch(2) && await tv.evaluate(() => [...KIT.net.players.values()].filter(p => p.name === 'Thumbs').length === 1));
  // the same phone opens the link a second time (another tab): the new page takes the old one's place at once
  const p1b = await p1.context().newPage(); p1b.on('pageerror', e => errors.push(`phone1b: ${e.message}`)); await p1b.goto(phoneUrl('Thumbs'));
  ok('The same phone opening the link again takes its own place: still two phones', await playing(p1b) && await inMatch(2));
  ok('...and the old page says where the game went, without fighting for the place back', await waitFor(p1, () => document.body.classList.contains('lost') && /Play on this page/.test(document.getElementById('prejoin').textContent)) && !(await waitFor(tv, () => [...KIT.net.players.values()].filter(p => p.pad).length !== 2, null, 3000)), await p1.evaluate(() => document.getElementById('plostwhy').textContent));
  // The host's page freezes for a second or three while a thumb holds the stick and a button: the host keeps them held.
  // (The phone's words are only queued up behind the freeze. Counted as a phone gone quiet, the button let go and pressed
  // again by itself.)
  { const z = await p2.locator('#zl').boundingBox(), cx = z.x + z.width / 2, cy = z.y + z.height / 2; await p2.mouse.move(cx, cy); await p2.mouse.down(); await p2.mouse.move(cx, cy - 60, { steps: 4 });
    await p2.locator('#pbtns button[data-i="0"]').dispatchEvent('pointerdown', { pointerId: 77, pointerType: 'touch', bubbles: true });
    const heldOn = await waitFor(tv, () => { const p = [...KIT.net.players.values()].find(p => p.name === 'Pocket'), P = p && KIT.couch.pad(p.id); return !!P && P._b !== 0 && Math.hypot(P.move.x, P.move.y) > 0.8; }, null, 5000);
    await tv.evaluate(() => { const C = KIT.couch, up = C.update, p = [...KIT.net.players.values()].find(p => p.name === 'Pocket'), P = C.pad(p.id); window.__flips = []; window.__calm = 0; let last = '';
      C.update = dt => { up.call(C, dt); const k = (P._b ? 'held' : 'let go') + (P._press ? ', pressed' : '') + (Math.hypot(P.move.x, P.move.y) > 0.8 ? '' : ', stick at rest'); window.__calm = k === 'held' ? window.__calm + 1 : 0; if (k !== last) { last = k; window.__flips.push(k); } };
      window.__watch = () => { window.__flips = []; last = ''; }; window.__unspy = () => { C.update = up; }; });
    // (the thumb's own press is still new on the frame that follows it: on a slow machine that frame comes after the spy
    // is in. The watch starts once three frames in a row have seen the button simply held.)
    const calm = await waitFor(tv, () => window.__calm >= 3, null, 6000); await tv.evaluate(() => window.__watch());
    for (const ms of [1500, 3000]) await tv.evaluate(ms => new Promise(res => setTimeout(() => { const t = performance.now(); while (performance.now() - t < ms) { } setTimeout(res, 900); }, 0)), ms);
    const flips = await tv.evaluate(() => { window.__unspy(); return window.__flips; });
    ok('A host that freezes for a second or three keeps a held button and a held stick held (they let go and pressed again by themselves)', heldOn && calm && flips.join() === 'held', flips.join(' > '));
    await p2.evaluate(() => dispatchEvent(new PointerEvent('pointerup', { pointerId: 77, pointerType: 'touch', bubbles: true }))); await p2.mouse.up(); await tv.waitForTimeout(300); }
  // a phone whose link dies without a word (asleep, out of wifi) lets go of its stick at once
  { const z = await p2.locator('#zl').boundingBox(), cx = z.x + z.width / 2, cy = z.y + z.height / 2; await p2.mouse.move(cx, cy); await p2.mouse.down(); await p2.mouse.move(cx, cy - 60, { steps: 4 });
    const held = () => tv.evaluate(() => { const p = [...KIT.net.players.values()].find(p => p.name === 'Pocket'), P = p && KIT.couch.pad(p.id); return P ? Math.hypot(P.move.x, P.move.y) : -1; });
    await waitFor(tv, () => { const p = [...KIT.net.players.values()].find(p => p.name === 'Pocket'), P = p && KIT.couch.pad(p.id); return P && Math.hypot(P.move.x, P.move.y) > 0.8; }, null, 5000); const before = await held();
    await p2.evaluate(() => { const n = PAD.net; n.send = () => { }; }); // the phone goes quiet with its stick held
    const let2 = await waitFor(tv, () => { const p = [...KIT.net.players.values()].find(p => p.name === 'Pocket'), P = p && KIT.couch.pad(p.id); return P && Math.hypot(P.move.x, P.move.y) === 0; }, null, 2500);
    ok('A phone that goes quiet with its stick held: the TV lets the stick go within two seconds', before > 0.8 && let2, `${before} -> ${await held()}`); await p2.mouse.up(); }

  // a phone that closes is dropped
  await p2.context().close();
  ok('A phone that leaves is dropped from the match', await waitFor(tv, () => [...KIT.game.players.values()].filter(P => P.ch).length === 1));

  // the TV's page is loaded again (somebody hit refresh): the room keeps its code, and the phone finds it by itself
  await tv.goto(tvUrl);
  ok('The TV\'s page loaded again opens the same room code', await waitFor(tv, c => window.KIT && KIT.net.code === c && KIT.net.brokerUp, CODE), await tv.evaluate(() => window.KIT && KIT.net.code));
  ok('...and the phone joins it again by itself', await waitFor(tv, () => [...KIT.net.players.values()].filter(p => p.pad && p.name === 'Thumbs').length === 1, null, 60000) && await playing(p1b));
  ok('No page errors', errors.length === 0, errors.slice(0, 3).join(' | '));
} catch (e) { ok('Test ran to the end', false, e.message); }
finally { await browser.close(); http.close(); peer.kill(); }
const pass = results.filter(Boolean).length;
console.log(`\n${pass}/${results.length} couch checks passed`);
process.exit(pass === results.length ? 0 : 1);
