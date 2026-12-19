// ---------- auto quality: when the picture steps down or up. Plain sums and no browser, so node can test it ----------
// Every frame's seconds go in; every WINDOW seconds the frames seen are judged, and the answer is what to change, if anything.
//
// What a plain "under 45 frames a second for four seconds" got wrong, and what happens here:
//   a hitch is not a slow machine     the slowest tenth of a window's frames is left out, the window a match starts in
//                                     is not judged at all (it is still loading), and it takes two slow windows in a row
//   a 30 Hz TV is not a slow machine  frames are held against the pace the screen itself has shown lately, never more than 60
//   Low was the floor                 a machine still slow at Low gets a smaller picture, twice if it helps. A smaller
//                                     picture that did not make it faster (the machine is busy elsewhere) is taken back
// After its first step down it never steps up again that night: a picture that keeps changing is worse than a plain one.

export const WINDOW = 4;              // seconds of frames in one judgement
export const SHRINK = [1, 0.6, 0.38]; // Low's smaller pictures: the share of the level's pixel budget that is left
const ORDER = ['low', 'med', 'high'], KEEP = 8; // KEEP: how many windows the screen's own pace is remembered for

// one window's frames (seconds each) -> its pace without the slowest tenth, and the pace of its fastest frames
export function pace(frames, n = frames.length) {
  if (n < 1) return { fps: 0, best: 0, n: 0 };
  const s = Array.prototype.slice.call(frames, 0, n).sort((a, b) => a - b), keep = Math.max(1, Math.floor(n * 0.9)), fast = s[Math.floor(n * 0.1)];
  let sum = 0; for (let i = 0; i < keep; i++) sum += s[i];
  return { fps: sum > 0 ? keep / sum : 0, best: fast > 0 ? 1 / fast : 0, n };
}

export function createAuto(level = 'med') {
  const A = { level, shrink: 0, down: false, refresh: 0, _best: [], _slow: 0, _up: 0, _skip: 0, _trial: null, _stuck: false, _was: false };
  // w: pace() of the window that just ended; inMatch: a game is running. Answers null, { level } or { shrink }.
  A.judge = (w, inMatch) => {
    // what this screen can show is learned in every window (the line-up is the lightest thing the TV draws) and kept
    // for half a minute, so a window dragged onto a slower screen is not held to the faster one all night
    if (w.n >= 20) { A._best.push(Math.min(240, w.best)); if (A._best.length > KEEP) A._best.shift(); A.refresh = Math.max(...A._best); }
    if (!inMatch) { A._slow = A._up = 0; A._trial = null; A._was = false; return null; }
    if (!A._was) { A._was = true; A._skip = Math.max(A._skip, 1); } // the window a match started in: half menu, half loading
    if (A._skip > 0) { A._skip--; return null; }
    const target = Math.min(60, A.refresh || 60), slow = w.fps < target * 0.75, smooth = w.fps > target * 0.96;
    if (A._trial) { // the picture was made smaller a moment ago: keep that only if it bought something
      const t = A._trial; A._trial = null;
      if (w.fps < t.fps * 1.12) { A.shrink = t.from; A._stuck = true; A._slow = 0; A._skip = 1; return { shrink: A.shrink }; }
    }
    if (slow) {
      A._up = 0; if (++A._slow < 2) return null;
      A._slow = 0; A.down = true;
      if (A.level !== 'low') { A._skip = 1; A.level = ORDER[ORDER.indexOf(A.level) - 1]; return { level: A.level }; }
      if (!A._stuck && A.shrink < SHRINK.length - 1) { A._skip = 1; A._trial = { from: A.shrink, fps: w.fps }; A.shrink++; return { shrink: A.shrink }; }
      return null;
    }
    A._slow = 0;
    if (smooth && !A.down && A.level !== 'high') { if (++A._up >= 3) { A._up = 0; A._skip = 1; A.level = ORDER[ORDER.indexOf(A.level) + 1]; return { level: A.level }; } }
    else A._up = 0;
    return null;
  };
  return A;
}
