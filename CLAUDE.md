# Nunchuck Kit

Starter template for Nunchuck Studios browser games (up to 7 friends, PC + Xbox controller + phone). Read README.md first, then docs/DECISIONS.md before changing a library.

- `src/kit/` is the shared kit; `src/game.js` is the game. Games made from the template change `src/kit/config.js` and replace `src/game.js`; fixes to the kit go back to this repo.
- Use `three/addons/...` imports (three r187 is ES modules only). Build with `npm run build`; never commit `dist/`.
- Every gameplay path must work with keyboard+mouse, a standard gamepad and touch. Add each new action to the game's ACTIONS with `keys`, `pad` and `touch`.
- Host-authoritative: only the host simulates shared things; players move their own character locally.
- The host's world must not wait for the host's picture: while its tab is hidden, `src/main.js` steps the game by the time that really passed and draws nothing (`G.frame(dt, draw)`). Count time by `dt`, never by frames.
- A phone used as a controller can drop and come back as the same player (`uid` in `src/pad.js`, `swap` in `src/kit/net.js`; any page that passes a `uid` when it joins gets the same), and a host's page that is loaded again opens the same room. `tests/couch.mjs` plays these: keep it green when `net.js`, `couch.js` or `src/pad.js` change.
- A phone that says nothing for a second reads as sticks at rest and no button held, but only time the host's page was listening counts (`STALE` and `EAR` in `src/kit/couch.js`): the host's own freeze is not the phones' silence. `tests/logic.test.mjs` holds that rule on a clock moved by hand, with no browser.
- A phone must never zoom its page by accident, and an iPhone ignores what a page says about it (`user-scalable=no` always; `touch-action` inside anything that scrolls; `pan-y` lets a double tap zoom; once a page is zoomed, double taps zoom everywhere and `touch-action: none` blocks the way back). `src/kit/nozoom.js` refuses the gestures by the touch events themselves and passes the tap on, so nothing is lost: a new stick or touch button must match the `surface` selector its page hands to `noZoom` (`src/main.js`, `src/pad.js`), and anything else that is tapped must work by `click` or pointer events (not `mousedown` or `dblclick`). Both browser tests play a browser that ignores the page's settings.
- Lines here are dense, so a `//` typed into the middle of one turns every statement after it into words, and nothing complains. Never put code after a remark on the same line. `tools/remarks.mjs` looks for it (a remark that follows code and ends in `;`), and the build stops when it finds one.
- Run `npm test` (headless room of 7) before pushing changes to `src/kit/`. Headless Chromium uses SwiftShader, so judge speed by draw calls, not fps.
- Assets: CC0 or listed in assets/LICENSES.md, in the same commit.
- No personal information in files or commits.
