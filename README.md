# Nunchuck Kit

The starter kit for every Nunchuck Studios game: browser games for up to **7 friends**, from one link, on **PC** (mouse and keyboard), **Xbox controller** and **phone** (touch).

What's inside, each in `src/kit/`:

| File | What it gives you |
| --- | --- |
| `net.js` | Rooms with a 5-letter code and invite links, up to 7 players, host-authoritative. PeerJS (WebRTC) with free TURN support, a fast channel for snapshots, heartbeats, room-full handling, and `Interp` for smooth remote movement |
| `physics.js` | Rapier physics at a fixed 60 Hz: static level boxes and meshes, crates and balls, a walking character (stairs, slopes, pushing), ray casts |
| `input.js` | One set of actions for keyboard and mouse (pointer lock), Xbox controller (deadzones, curves, rumble) and touch (floating stick, drag to look, buttons). Prompts that switch with the device. Controller navigation in menus |
| `quality.js` | Auto / Low / Medium / High with pixel-ratio caps and auto step-down, `instanced()` and `mergeStatic()` to cut draw calls, and an fps / draw-call meter (F3 or `?stats=1`) |
| `lobby.js` | Name and color, solo, host, join, copy or share invite link, player list, start, fullscreen, landscape lock on Android and a "turn your phone" screen on iPhone |
| `splash.js` | The Nunchuck Studios splash, brand Option 12 "Volt in ember" |
| `ui.js` | The studio's shared screens: Settings (quality, field of view, mouse and controller look speed, invert look, volume, HUD size, screen shake, saved per browser), HUD pieces (bars for health or heat, a compass with markers, a kill/event feed, a round clock, a hit-marker crosshair, prompts that show the right key, button or touch label), the results screen with an MVP card, and toasts. Mouse, touch and controller all work on every screen |
| `audio.js` | Master volume, little synthesized sounds (`click`, `thud`, `ding`, `buzz`, `back`) and sound files from `assets/` |
| `assets.js` | Load GLB models (cached, animated ones cloned properly) and library models by name (`lib`), scale to a height (`fitHeight`), textures and animations |
| `config.js` | The settings each game changes first: title, game id, player count, TURN |

`src/game.js` is a sample game that uses all of it: a 2-minute crate-shoving round with health and heat bars, a compass with a dot per friend, a feed, a pause menu with settings, and a results screen with Play again. Replace it with your game.

## Start a new game

1. On GitHub, open this repo and press **Use this template > Create a new repository**. Name it after the game, make it **Public**.
2. In the new repo: **Settings > Pages > Source: GitHub Actions**. Every push runs `npm test` on GitHub (`.github/workflows/ci.yml`); a push to `main` publishes to `https://ethanlittlefield3-tech.github.io/<repo>/` only if the tests pass, so a broken build never goes live.
3. In `src/kit/config.js` set `title` and a unique `gameId` (so rooms never cross between games).
4. Replace `src/game.js` with the game. Keep the shape: `createGame(...)` returning `start`, `frame(dt, draw)`, `resize`, `onQuality`.

## Commands

```bash
npm install            # once
npm run dev            # http://localhost:8080, rebuilds on save. Add ?net=local to play a room across tabs with no internet
npm run build          # dist/index.html (the game, one file), dist/viewer.html (asset browser) + dist/assets/
npm test               # build, then a headless room of 7: 4 keyboard players, 1 controller, 1 phone, an 8th turned away, pause and settings, scoring, results and Play again (23 checks)
```

`npm test` needs Playwright with Chromium (`npm i -D playwright && npx playwright install chromium` on your own machine). It writes screenshots to `tests/out/`.

## How a match works

- The **host's browser runs the world**. Everyone else sends what they do; the host sends snapshots 20 times a second.
- Each player **moves their own character at once** in their own copy of the level, then tells the host where they are. No waiting on the network to walk.
- Things that must agree for everyone (crates, enemies, scores) are **simulated only by the host**. Other players draw them 110 ms in the past, between two snapshots, so they move smoothly.
- If the host leaves, the match ends. Pick the friend with the best connection to host.

### Talking over the network

```js
net.send({ t: 'shove', x, z });              // anyone -> host (the host hears its own too)
net.on('msg', (from, m) => { ... });          // on the host: every player's messages
net.broadcast({ t: 'boom', x, z });           // host -> everyone, in order
net.broadcast({ t: 'snap', ... }, { fast: true, self: false });  // host -> everyone, late ones dropped
net.on('hostmsg', m => { ... });              // everyone: what the host sent
```

A message can be any size: PeerJS refuses a JSON message of 16,300 bytes or more, so the kit sends a long one in pieces and puts it back together on the other side (`sendWhole` in `src/kit/net.js`). Fast messages (`{ fast: true }`) are split the same way, but that channel may lose a piece and with it the whole message: keep those small.

The lobby's Start sends `{ t: 'start', seed }`. A game that needs more in its start (a level, a saved game) broadcasts its own `{ t: 'start', seed, ... }`, and gets the whole message as `msg` in `onStart({ seed, solo, msg })`.

`?seed=N` on the address makes Start (and Solo) use that seed, so a test run or a bug report can have the same world again.

### The clock

`main.js` calls `game.frame(dt, draw)`. A slow machine draws fewer frames, but the game's clock keeps time: a slow frame is made up in up to 8 steps of 50 ms at most, and only the last has `draw` true. So count time by `dt`, never by frames, draw only when `draw` is true, and remember that a `pressed` button is only seen by the first step. (It used to be one step of 50 ms a frame, so at 5 frames a second a whole game ran at a quarter speed: a room of 7 on a test machine with no graphics card runs at 2 to 6.)

The host's world does not wait for the host's picture. A tab that is hidden, a window behind another, or a machine that is just slow gets few animation frames or none, and a hidden page's own timers are held to one a second, so a whole room used to crawl along in one-second jumps whenever the host looked at something else. Now, whenever animation frames fall behind, the host steps the game with `draw` false by the time that really passed, asked to by a worker's timer and by every message that comes in (`catchUp` in `main.js`). So never tie anything the room shares to `requestAnimationFrame` or to a page timer. The test browser never hides a tab: to see what a hidden host does, play the browser's rules out in the page (no animation frames, `document.hidden` true, page timers once a second).

`onQuality` must refit anything the game sized from the canvas: a quality level is a pixel ratio, so the canvas buffer changes size without the window doing so. `F3` (or `?stats`) shows the worst frame of the last 5 seconds beside the average: a freeze shows there when the average hides it.

### Input

```js
const ACTIONS = { jump: { keys: ['Space'], pad: 'A', touch: 'JUMP' }, fire: { mouse: 0, pad: 'RT', touch: 'FIRE', drag: true } };
input.update(dt);  input.move.x / .y;  input.look.x / .y;  input.pressed('jump');  input.down('fire');  input.glyph('jump');  input.rumble(0.5, 0.3, 120);
```

Pad buttons use the standard layout names: `A B X Y LB RB LT RT VIEW MENU L3 R3 UP DOWN LEFT RIGHT`. On Xbox, the console's Edge browser runs the games with the controller.

### Phones as controllers (couch mode)

For party games on one big screen. The host's room shows a QR code (turn it off with `couch: false` in `config.js`). A phone that scans it opens `pad.html`, a small page with no 3D, and joins the room as a player marked `pad: true`. It shows a move stick, a look stick and one button for each action with a `touch` label (up to 6, Pause left out), and sends them about 30 times a second.

The phone runs no game. The host moves that player's character in its own world:

```js
const pad = couch.pad(id);            // null unless that player is a phone
pad.move.x, pad.move.y                // -1..1, y is forward
pad.look.x, pad.look.y                // radians this frame
pad.down('jump'), pad.pressed('jump') // a tap shorter than one packet still counts
couch.status(id, { msg: 'Score 3', hp: 0.6 }) // the phone's top bar, at most 5 times a second
couch.vibrate(id, 40)                 // buzzes Android phones; iPhone browsers can't vibrate
```

Phones never get the game's snapshots. Only the host talks to them, through `couch.js`. The sample game shows the whole loop, and `tests/couch.mjs` checks it: a TV and two phones join, walk and shove.

### Screens and HUD

```js
const settings = createSettings({ quality, input, onChange: S => { cam.fov = S.fov; } });  settings.open(backPanel);
const hud = createHud(input);  hud.show(true);
hud.bar('hp', { label: 'Armor', color: '#9dff5a' }).set(0.7);   hud.bar('heat', { label: 'Heat', color: '#ff6a2b', high: true }).set(0.4);
hud.compass(yaw, [{ yaw: towardFriend, color: friend.color }]);  hud.feed('<b>Ana</b> scrapped Bo');  hud.prompt('use', 'Pick up');  hud.timer(secondsLeft);  hud.hit();
const pick = await showResults({ title: 'Round over', rows, input, canReplay: net.host, you: net.myId });  // 'again' | 'leave'
```

Any panel works with a controller once it is handed to `input.menu(panel)`: the d-pad or stick moves a focus ring, A picks, left/right change sliders, B sends `nk-back`.

## Test switches (add to the address)

`?nosplash=1` skip the splash · `?test=1` light mode for headless tests (no sky, textures, character models or sound files) · `?net=local` rooms across tabs, no internet · `?stats=1` meter · `?room=CODE&autojoin=1` join straight away · `?autohost=1` host straight away · `?name=Ana` · `?turn=<url>` try a TURN credentials URL (`off` for none) · `?round=30` a 30-second round · `?peerhost=127.0.0.1&peerport=9000` a local broker (`npm run peer`)

## Multiplayer across homes: TURN

Most players connect directly. A few (strict routers, phones on mobile data) need a relay. The studio's free [Metered](https://www.metered.ca/tools/openrelay/) relay (20 GB a month, shared by every game) is already set in `CONFIG.turn.meteredUrl`. If the page can't reach it, players still connect directly. See [docs/DECISIONS.md](docs/DECISIONS.md) for why PeerJS, Rapier and three.js, and what was weighed against them.

## Assets

The kit ships a library of 1,042 ready models (furniture, food, nature, suburban houses, survival gear, toy cars and tracks, and 95 animated characters plus a Mixamo bot), 13 realistic texture sets, 2 skies and 100 interface sounds. Browse it at `viewer.html` on the kit's Pages site, then `await lib('pack/name.glb')`, `animator(obj).play('walk')`, `libMaterial('oak_veneer_01', { repeat: [4, 4] })`, `await libSky(renderer, scene, 'meadow_2')`. A game that wants a slim repo can delete `assets/library/` and set `CONFIG.library` to the kit's Pages address. Free CC0 sources (Kenney, Quaternius, Poly Haven, Poly Pizza) and the rules are in [assets/README.md](assets/README.md). Every file gets a line in [assets/LICENSES.md](assets/LICENSES.md).

## Rules for every studio game

- Runs from one GitHub Pages link on PC, Xbox controller and phone. Test all three before calling it done.
- Original art only, or CC0 / licensed and listed. No other game's names, characters or music.
- No accounts, ads or trackers.
