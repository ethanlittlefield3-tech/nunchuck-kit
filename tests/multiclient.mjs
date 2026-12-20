// ---------- headless multi-client test: a full room of 7 on one machine ----------
// Starts a local PeerJS broker and a static server, opens a host and 6 friends in headless Chromium
// (4 on mouse and keyboard, 1 phone with touch, 1 with a fake Xbox controller), checks a full room turns
// an 8th away, starts the match, and checks movement, crates and leaving all sync.
// Usage: npm test  (or: node tests/multiclient.mjs after npm run build). Screenshots land in tests/out/.
// Headless Chromium draws with SwiftShader (software), so expect ~10 fps: judge speed by draw calls, not fps.
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { serve } from '../tools/serve.mjs';
const require = createRequire(import.meta.url);
let playwright; try { playwright = require('playwright'); } catch { playwright = await import('playwright'); }
const { chromium, devices } = playwright;
// the quality pick is saved under the game's own id (src/kit/config.js): a game made from this template has another one
const QKEY = 'nk-quality-' + ((readFileSync(new URL('../src/kit/config.js', import.meta.url), 'utf8').match(/gameId:\s*['"]([^'"]+)['"]/) || [])[1] || 'nk-playground');

const PORT = 8099, BASE = `http://127.0.0.1:${PORT}/?nosplash=1&nofs=1&peerhost=127.0.0.1&peerport=9000&turn=off&test=1`, CODE = 'TESTQ';
mkdirSync('tests/out', { recursive: true });
const peer = spawn(process.execPath, ['tools/peerserver.cjs'], { stdio: 'ignore' });
const http = serve('dist', PORT);
await new Promise(r => setTimeout(r, 800));

const results = []; const ok = (name, pass, info = '') => { results.push({ name, pass }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`); };
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] });
// CI runners draw slower than a desktop: TEST_SLOW=3 gives every wait three times as long
const SLOW = Math.max(1, +process.env.TEST_SLOW || 1);
const errors = [];
async function open(name, url, ctxOpts = {}, init) {
  const ctx = await browser.newContext({ viewport: { width: 960, height: 540 }, ...ctxOpts });
  // Low quality on every test page: seven software-rendered pages on one machine is a lot
  await ctx.addInitScript(k => { if (!localStorage.getItem(k)) localStorage.setItem(k, 'low'); }, QKEY);
  if (init) await ctx.addInitScript(init);
  const page = await ctx.newPage(); page.on('pageerror', e => errors.push(`${name}: ${e.message}`));
  await page.goto(url, { timeout: 60000 * SLOW });
  try { await page.waitForFunction(() => window.KIT && KIT.net, null, { timeout: 30000 * SLOW }); } catch { } // let each page finish loading before the next opens
  return page;
}
// at a few frames a second, waiting for a button to sit still can take longer than the click is worth
const CLICK = { force: true, timeout: 30000 * SLOW };
const kit = (page, fn, arg) => page.evaluate(fn, arg);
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

try {
  // ---- host and 6 friends ----
  const host = await open('host', `${BASE}&autohost=1&name=Host&code=${CODE}`);
  ok('Host opens a room with a code', await waitFor(host, c => window.KIT && KIT.net.code === c, CODE), CODE);
  const join = `${BASE}&room=${CODE}&autojoin=1`;
  // a fake Xbox controller: the test pushes its left stick through window.__pad
  const padInit = () => { window.__pad = { axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) }; navigator.getGamepads = () => [{ id: 'Xbox Wireless Controller (STANDARD GAMEPAD)', index: 0, connected: true, mapping: 'standard', axes: window.__pad.axes, buttons: window.__pad.buttons, timestamp: performance.now() }]; };
  const friends = [];
  for (let i = 1; i <= 4; i++) friends.push(await open('kbm' + i, `${join}&name=Friend${i}`));
  const pad = await open('pad', `${join}&name=PadPal`, {}, padInit); friends.push(pad);
  const phone = await open('phone', `${join}&name=Phone`, { ...devices['Pixel 7 landscape'] }); friends.push(phone);
  const all = [host, ...friends];
  const roomFull = await Promise.all(all.map(p => waitFor(p, () => window.KIT && KIT.net.players.size === 7)));
  ok('All 7 players see a full room of 7 in the lobby', roomFull.every(Boolean), roomFull.map(Number).join(''));
  await host.screenshot({ path: 'tests/out/lobby-host.png' });

  // ---- an 8th is turned away ----
  const eighth = await open('eighth', `${join}&name=TooMany`);
  ok('An 8th player is told the room is full', await waitFor(eighth, () => /full/i.test(document.getElementById('nk-err').textContent)));
  await eighth.context().close();

  // ---- start ----
  await host.click('#nk-start', CLICK);
  const running = await Promise.all(all.map(p => waitFor(p, () => KIT.game.running && KIT.game.players.size === 7)));
  ok('Start puts every player in the match with all 7 drawn', running.every(Boolean), running.map(Number).join(''));

  // ---- keyboard: Friend1 holds W ----
  const f1 = friends[0], f1id = await kit(f1, () => KIT.net.myId);
  const seen = id => kit(host, id => { const P = KIT.game.players.get(id); return P && P.last ? [P.last.x, P.last.z] : null; }, f1id);
  // hold W until the player has walked 1.5 m on their own screen, however slow the machine draws
  const own = () => kit(f1, () => { const f = KIT.game.me.feet(); return [f.x, f.z]; });
  const before = await seen(), own0 = await own(); await f1.bringToFront(); await f1.keyboard.down('KeyW');
  await waitFor(f1, o => { const f = KIT.game.me.feet(); return Math.hypot(f.x - o[0], f.z - o[1]) > 1.5; }, own0);
  const diag = await kit(f1, () => [document.activeElement && document.activeElement.tagName, document.hasFocus(), [...KIT.input._keys].join('+')].join(' '));
  const own1 = await own(); await f1.keyboard.up('KeyW');
  await waitFor(host, ([id, b]) => { const P = KIT.game.players.get(id); return P && P.last && b && Math.hypot(P.last.x - b[0], P.last.z - b[1]) > 1; }, [f1id, before]); await f1.waitForTimeout(600 * SLOW);
  const after = await seen(); const moved = before && after ? Math.hypot(after[0] - before[0], after[1] - before[1]) : 0;
  ok('A keyboard player walks and the host sees them move', moved > 1, `${moved.toFixed(2)} m; own ${Math.hypot(own1[0] - own0[0], own1[1] - own0[1]).toFixed(2)} m; ${diag}`);
  // and a third player sees it through the host's snapshots
  const f2view = await kit(friends[1], id => { const P = KIT.game.players.get(id); return P ? [P.g.position.x, P.g.position.z] : null; }, f1id);
  ok('Other players see that move through the host', f2view && Math.hypot(f2view[0] - after[0], f2view[1] - after[1]) < 0.6);

  // ---- controller: push the left stick forward ----
  const p0 = await kit(pad, () => { const f = KIT.game.me.feet(); return [f.x, f.z]; });
  await pad.bringToFront(); await kit(pad, () => { window.__pad.axes[1] = -1; }); await pad.waitForTimeout(3000 * SLOW); await kit(pad, () => { window.__pad.axes[1] = 0; });
  const p1 = await kit(pad, () => { const f = KIT.game.me.feet(); return [f.x, f.z]; });
  ok('An Xbox controller stick walks the player', Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) > 1, `${Math.hypot(p1[0] - p0[0], p1[1] - p0[1]).toFixed(2)} m, device ${await kit(pad, () => KIT.input.device)}`);
  await kit(pad, () => { window.__pad.buttons[0].pressed = true; }); await pad.waitForTimeout(150 * SLOW);
  const padJump = await kit(pad, () => KIT.game.me.vy); await kit(pad, () => { window.__pad.buttons[0].pressed = false; });
  ok('The A button jumps', padJump > 0 || !(await kit(pad, () => KIT.game.me.grounded)));

  // ---- phone: touch stick and the JUMP button ----
  ok('A phone shows the touch controls', await kit(phone, () => document.getElementById('nk-touch').classList.contains('on') && document.body.dataset.device === 'touch'));
  const cdp = await phone.context().newCDPSession(phone);
  const t0 = await kit(phone, () => { const f = KIT.game.me.feet(); return [f.x, f.z]; });
  const tp = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });
  await tp('touchStart', 150, 300); for (let i = 1; i <= 6; i++) { await tp('touchMove', 150, 300 - i * 10); await phone.waitForTimeout(30 * SLOW); }
  await phone.waitForTimeout(1500 * SLOW); await tp('touchEnd');
  const t1 = await kit(phone, () => { const f = KIT.game.me.feet(); return [f.x, f.z]; });
  ok('The touch stick walks the player', Math.hypot(t1[0] - t0[0], t1[1] - t0[1]) > 1, Math.hypot(t1[0] - t0[0], t1[1] - t0[1]).toFixed(2) + ' m');
  await phone.screenshot({ path: 'tests/out/phone.png' });

  // ---- crates: the host knocks one, everyone sees it land in the same place ----
  await kit(host, () => KIT.game.crates[0].body.applyImpulse({ x: 60, y: 60, z: 0 }, true)); await host.waitForTimeout(2500 * SLOW);
  const hc = await kit(host, () => { const t = KIT.game.crates[0].body.translation(); return [t.x, t.y, t.z]; });
  const cc = await kit(friends[2], () => { const t = KIT.game.crates[0].m.position; return [t.x, t.y, t.z]; });
  const cd = Math.hypot(hc[0] - cc[0], hc[1] - cc[1], hc[2] - cc[2]);
  ok('Crates the host simulates land in the same place for everyone', cd < 0.3, cd.toFixed(3) + ' m apart');

  // ---- quality and draw calls ----
  await kit(host, () => KIT.quality.set('high')); await host.waitForTimeout(500 * SLOW);
  const draws = await kit(host, () => new Promise(res => requestAnimationFrame(() => res(KIT.game.lastDraws ?? null))));
  ok('Quality switches to High on request', (await kit(host, () => KIT.quality.level)) === 'high', draws != null ? draws + ' draw calls' : '');
  await host.screenshot({ path: 'tests/out/match-host.png' });

  // ---- HUD, settings, pause ----
  const hudOk = await Promise.all(all.map(p => kit(p, () => !document.getElementById('nk-hudkit').classList.contains('hide') && document.querySelectorAll('.nk-bar').length === 2 && !!document.querySelector('.nk-cstrip b'))));
  ok('Every player sees health and heat bars and a compass', hudOk.every(Boolean), hudOk.map(Number).join(''));
  const f2 = friends[1]; await f2.bringToFront(); await f2.keyboard.press('Escape');
  ok('Esc opens the pause menu', await waitFor(f2, () => !document.getElementById('nk-pause').classList.contains('hide'), null, 10000));
  await f2.click('#nk-psettings', CLICK);
  await f2.$eval('#nk-settings input[data-k="fov"]', e => { e.value = 90; e.dispatchEvent(new Event('input', { bubbles: true })); });
  ok('Changing field of view in Settings changes the camera', await kit(f2, () => KIT.game.cam.fov === 90 && JSON.parse(localStorage.getItem('nk-settings')).fov === 90));
  await f2.click('#nk-settings [data-close]', CLICK); await f2.click('#nk-resume', CLICK);
  ok('Done and Resume go back to the match', await kit(f2, () => !document.getElementById('nk-settings') && document.getElementById('nk-pause').classList.contains('hide')));
  // controller: Menu opens pause, B closes it
  // hold a button for at least 3 drawn frames, then let go for 3: a controller is read once a frame
  const frames = (p, n) => kit(p, n => new Promise(r => { const f = () => --n <= 0 ? r() : requestAnimationFrame(f); requestAnimationFrame(f); }), n);
  const press = async (i) => { await kit(pad, i => { window.__pad.buttons[i].pressed = true; }, i); await frames(pad, 3); await kit(pad, i => { window.__pad.buttons[i].pressed = false; }, i); await frames(pad, 3); };
  await pad.bringToFront(); await press(9);
  const padPause = await kit(pad, () => !document.getElementById('nk-pause').classList.contains('hide') && !!document.querySelector('.nk-foc'));
  await press(1);
  ok('On a controller, Menu opens pause with a focus ring and B closes it', padPause && await kit(pad, () => document.getElementById('nk-pause').classList.contains('hide')));

  // ---- scoring and the results screen ----
  await host.bringToFront();
  await kit(host, () => { KIT.game.me.teleport(-4.4, 0, 0.6); KIT.game.yaw = 0; }); await host.waitForTimeout(400 * SLOW);
  await host.keyboard.press('KeyE');
  await waitFor(host, () => ((KIT.game.scores[KIT.net.myId] || {}).score || 0) > 0, null, 15000); await host.waitForTimeout(800 * SLOW);
  const hs = await kit(host, () => (KIT.game.scores[KIT.net.myId] || {}).score || 0), seenScore = await kit(friends[4], id => (KIT.game.scores[id] || {}).score || 0, await kit(host, () => KIT.net.myId));
  ok('A shove that moves crates scores, and everyone sees the score', hs > 0 && seenScore === hs, `${hs} points`);
  await kit(host, () => { KIT.game.endAt = performance.now(); });
  const res = await Promise.all(all.map(p => waitFor(p, () => document.querySelectorAll('#nk-results tbody tr').length === 7, null, 8000)));
  ok('When the clock runs out every player sees the results with all 7', res.every(Boolean), res.map(Number).join(''));
  ok('The top scorer is the MVP', await kit(friends[0], () => document.querySelector('.nk-mvp b').textContent === 'Host'));
  await host.screenshot({ path: 'tests/out/results.png' }); await phone.screenshot({ path: 'tests/out/results-phone.png' });
  await host.waitForTimeout(900 * SLOW); await host.click('#nk-results [data-v="again"]', CLICK);
  const again = await Promise.all(all.map(p => waitFor(p, () => !document.getElementById('nk-results') && (KIT.game.endAt - performance.now()) > 60000, null, 8000)));
  ok('Play again closes the results for everyone and restarts the clock', again.every(Boolean), again.map(Number).join(''));

  // ---- phone: no zoom by accident (src/kit/nozoom.js) ----
  // Two thumbs are a pinch to the phone's browser, and an iPhone ignores what the page says about zooming. The test
  // browser obeys the page, so the page's own settings are taken away first.
  {
    await waitFor(phone, () => document.getElementById('nk-touch').classList.contains('on') && KIT.game.running, null, 10000);
    await likeSafari(phone);
    const yaw0 = await kit(phone, () => KIT.game.yaw);
    await touch(cdp, 'touchStart', [{ x: 150, y: 300, id: 1 }]); await touch(cdp, 'touchStart', [{ x: 150, y: 300, id: 1 }, { x: 500, y: 150, id: 2 }]);
    for (let i = 1; i <= 10; i++) { await touch(cdp, 'touchMove', [{ x: 150 - i * 6, y: 300, id: 1 }, { x: 500 + i * 10, y: 150, id: 2 }]); await phone.waitForTimeout(30); }
    const both = await waitFor(phone, y => KIT.input._tmove.x < -0.5 && Math.abs(KIT.game.yaw - y) > 0.05, yaw0, 5000), was = await kit(phone, () => KIT.input._tmove.x.toFixed(2) + ' ' + KIT.game.yaw.toFixed(2));
    await touch(cdp, 'touchEnd', []); await drawn(phone);
    ok('On a phone, the stick thumb and the look thumb moving apart do not zoom the game, and both keep working', both && (await zoomOf(phone)) === 1, `zoom ${await zoomOf(phone)}, stick and view: ${was} (view was ${yaw0.toFixed(2)})`);
    // zoomed anyway: a pinch the page never sees as touches
    await cdp.send('Input.synthesizePinchGesture', { x: 430, y: 180, scaleFactor: 2, relativeSpeed: 800 });
    const bar = await waitFor(phone, () => { const b = document.getElementById('nk-unzoom'); return !!b && /Pinch two fingers together/.test(b.textContent); }, null, 5000);
    for (let i = 0; i < 3 && (await zoomOf(phone)) > 1; i++) await pinch(phone, cdp, 430, 180, 150, 20);
    ok('A game page that is zoomed anyway says how to get back, and steps aside so a pinch zooms it back out', bar && (await zoomOf(phone)) === 1 && await waitFor(phone, () => !document.getElementById('nk-unzoom'), null, 5000), 'zoom ' + await zoomOf(phone));
  }

  // ---- leaving ----
  await friends[3].context().close();
  ok('When a player closes the tab the host and others drop them', await waitFor(host, () => KIT.net.players.size === 6 && KIT.game.players.size === 6) && await waitFor(friends[0], () => KIT.game.players.size === 6));
} catch (e) { ok('Test run finished without crashing', false, e.message); }

ok('No page threw an error', errors.length === 0, errors.slice(0, 3).join(' | '));
await browser.close(); http.close(); peer.kill();
const failed = results.filter(r => !r.pass).length;
console.log(`\n${results.length - failed} of ${results.length} passed`);
process.exit(failed ? 1 : 0);
