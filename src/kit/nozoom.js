// ---------- no zoom by accident (phones) ----------
// A phone must not zoom the page because a button was tapped twice or two thumbs moved apart, and a page that is
// zoomed anyway needs a way back. On an iPhone nothing in the page's settings does that (WebKit's own source, read
// December 2026): Safari ignores user-scalable=no; touch-action is dropped inside anything that scrolls; pan-y lets a
// double tap zoom; a page that is zoomed at all gets double-tap zoom everywhere; and touch-action: none on our own
// sticks and buttons then blocks the pinch that would undo it. A reload brings the zoom back with the page.
// So this goes by the touch events themselves, which Safari and Chrome both obey:
//   - a touch on a game surface (opts.surface, a selector: sticks, big buttons) is refused outright, as a canvas game
//     does it. They work by pointer events and never notice.
//   - a finger that lands while another is down is refused (to the browser two fingers are a pinch) and its tap is
//     passed on as a click by hand, so a button still works with a thumb resting on the stick.
//   - the second of two quick taps in one place is refused as the browser's gesture and passed on as a click by hand:
//     the tap counts, at once, and the browser never sees a double tap.
// Every tap still does exactly one thing: nothing here waits, and nothing is swallowed.
// A page that is zoomed all the same lifts all of this, so a pinch or a double tap can zoom it back out, and says so
// in a bar across the top of what is visible; with opts.reset the bar is a button that calls it (the phone controller
// opens its page afresh, which is the one thing that always resets the zoom).
const SOON = 500, NEAR = 60, SLOP = 12; // ms and CSS px: a little wider than the browsers' own double tap (350 ms, 45 px)
// The window shows less of the page's width than there is: it is zoomed in. One percent is enough (the two widths
// differ by less than a pixel when it is not), and it has to be this tight: a pinch that stops a little short of all the
// way out must still count as zoomed, or the refusing starts again and the last few percent can never be undone.
export const ZOOMED = 1.01;

// how a finger that has just come down is treated: 'game' (refused, nothing of the browser's to replace), 'mine'
// (refused, and its tap becomes a click by hand) or 'native' (left to the browser)
export function startMode({ fingers, surface, editable, zoomed, cancelable }) {
  if (zoomed || !cancelable) return 'native';
  if (surface) return 'game';
  if (editable) return 'native'; // a text field keeps its caret, its keyboard and its word selection
  return fingers > 1 ? 'mine' : 'native';
}
// what to do when it comes up again: 'click' = this tap is passed on by hand (and refused first, if it was not yet)
export function endAct({ mode, tap, second, editable, zoomed, cancelable }) {
  if (!tap || mode === 'game') return '';
  if (mode === 'mine') return 'click';
  return second && !editable && !zoomed && cancelable ? 'click' : '';
}
// is this tap the second of a pair the browser would call a double tap?
export const secondTap = (last, x, y, t) => !!last && t >= last.t && t - last.t < SOON && Math.hypot(x - last.x, y - last.y) < NEAR;
// how far the page is zoomed in: the page's width over the width the window shows (1 = not at all)
export const zoomOf = (layoutW, visualW) => layoutW > 0 && visualW > 0 ? layoutW / visualW : 1;

const EDIT = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';
const CSS = `#nk-unzoom{position:fixed;left:0;top:0;width:100%;z-index:2147483647;margin:0;border:0;border-bottom:3px solid #FF6A2B;border-radius:0;padding:12px 16px;background:#0E1512;color:#EDF3EA;font:700 16px/1.3 var(--font,system-ui,sans-serif);letter-spacing:.02em;text-align:center;transform-origin:0 0;min-height:0}
html.nk-zoomed,html.nk-zoomed body,html.nk-zoomed body *{touch-action:auto!important}`;
let state = null;

export function noZoom(opts = {}) {
  if (typeof document === 'undefined') return null;
  if (state) { Object.assign(state.opts, opts); return state; } // once a page; a second call only changes the options
  const o = { surface: '', reset: null, ...opts }, root = document.documentElement, vv = window.visualViewport || null;
  const down = new Map(); // touch identifier -> where it came down and how it is treated
  let last = null, zoomed = false, bar = null;
  const within = (el, sel) => !!(sel && el && el.closest && el.closest(sel));
  const cap = { capture: true, passive: false };

  const click = (x, y, from) => {
    const el = document.elementFromPoint(x, y) || from; if (!el || !el.dispatchEvent) return;
    if (el.closest && el.closest(':disabled')) return; // a button that is switched off takes no tap, as with the browser's own click
    el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, view: window, detail: 1, clientX: x, clientY: y, screenX: x, screenY: y }));
  };
  document.addEventListener('touchstart', e => {
    const mode = startMode({ fingers: e.touches.length, surface: within(e.target, o.surface), editable: within(e.target, EDIT), zoomed, cancelable: e.cancelable });
    if (mode !== 'native') e.preventDefault();
    for (const t of e.changedTouches) down.set(t.identifier, { x: t.clientX, y: t.clientY, mode });
  }, cap);
  document.addEventListener('touchmove', e => { if (!zoomed && e.touches.length > 1 && e.cancelable) e.preventDefault(); }, cap);
  const up = e => {
    for (const t of e.changedTouches) {
      const d = down.get(t.identifier); down.delete(t.identifier); if (!d || e.type === 'touchcancel') continue;
      const tap = Math.hypot(t.clientX - d.x, t.clientY - d.y) < SLOP, second = tap && secondTap(last, t.clientX, t.clientY, e.timeStamp);
      last = tap ? { x: t.clientX, y: t.clientY, t: e.timeStamp } : null;
      if (endAct({ mode: d.mode, tap, second, editable: within(e.target, EDIT), zoomed, cancelable: e.cancelable }) !== 'click') continue;
      if (d.mode !== 'mine') e.preventDefault();
      click(t.clientX, t.clientY, e.target);
    }
    look(); // (a zoom the browser did not announce is noticed at the next touch at the latest)
  };
  document.addEventListener('touchend', up, cap); document.addEventListener('touchcancel', up, cap);
  // Safari's own name for a pinch
  for (const g of ['gesturestart', 'gesturechange']) document.addEventListener(g, e => { if (!zoomed && e.cancelable) e.preventDefault(); }, cap);

  // ----- zoomed anyway: step aside, and say how to get back -----
  const show = () => {
    if (!bar) {
      bar = document.createElement(o.reset ? 'button' : 'div'); bar.id = 'nk-unzoom'; if (o.reset) bar.type = 'button';
      bar.textContent = o.reset ? 'Zoomed in. Tap here to fix it, or pinch two fingers together.' : 'Zoomed in. Pinch two fingers together to zoom back out.';
      bar.addEventListener('click', () => { if (o.reset) o.reset(); });
      const css = document.createElement('style'); css.textContent = CSS; document.head.appendChild(css);
    }
    (document.body || root).appendChild(bar);
  };
  const look = () => {
    const z = vv ? zoomOf(root.clientWidth, vv.width) : 1, now = z > ZOOMED;
    if (now !== zoomed) {
      zoomed = now; root.classList.toggle('nk-zoomed', zoomed);
      // Back to the whole page: tell the page to fit itself again. innerWidth and innerHeight are what the window shows,
      // so anything that sized itself while the page was zoomed (a canvas, at a game's start) is the wrong size now.
      if (zoomed) show(); else { if (bar) bar.remove(); dispatchEvent(new Event('resize')); }
    }
    // the bar is laid out on the whole page and shrunk into the corner of the part that shows
    if (zoomed && bar) bar.style.transform = `translate(${vv.offsetLeft}px,${vv.offsetTop}px) scale(${1 / z})`;
  };
  if (vv) { vv.addEventListener('resize', look); vv.addEventListener('scroll', look); addEventListener('resize', look); look(); }
  state = { opts: o, look, get zoomed() { return zoomed; } };
  return state;
}
