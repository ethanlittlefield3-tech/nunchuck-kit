// ---------- a remark must not hide code ----------
// The code here is dense: many statements on a line. A "//" typed into the middle of such a line turns everything after
// it into words, and nothing complains: the statements behind it just stop running.
//   gun.load(n); // (fuller as the table empties) gun.empty();        <- gun.empty() never runs again
// It has cost a health bar that never moved, a gun that was never emptied, a stomp with no quake and a roof that was
// never built, each time unnoticed for days. So the build looks for it and stops: a remark that follows code on its
// line and ENDS the way code ends (";", or ";" and closing brackets) is taken for swallowed code.
// If a remark trips it by chance, put it on a line of its own or end it with a word.
// Usage: node tools/remarks.mjs [folder ...]   (default: src tests tools; exits 1 when it finds one)
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';

// every // remark outside strings, templates, regular expressions and /* */ blocks: [line, the code before it, the remark]
export function remarks(src) {
  const out = [], n = src.length, tpls = []; let i = 0, line = 1, start = 0, prev = '';
  const regexHere = () => prev === '' || /[(,=:\[!&|?{};+\-*%<>~^]/.test(prev) || /(?:^|[^\w$.])(?:return|typeof|case|in|of|do|else|void|delete|throw|new|yield|await)$/.test(src.slice(Math.max(0, i - 12), i).trimEnd());
  const template = () => { while (i < n) { const c = src[i]; if (c === '\\') { i += 2; continue; } if (c === '\n') { line++; start = i + 1; } if (c === '`') { i++; return; } if (c === '$' && src[i + 1] === '{') { i += 2; tpls.push(0); return; } i++; } };
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '\n') { line++; start = i + 1; i++; continue; }
    if (c === '/' && d === '/') { let e = src.indexOf('\n', i); if (e < 0) e = n; out.push([line, src.slice(start, i), src.slice(i + 2, e)]); i = e; continue; }
    if (c === '/' && d === '*') { const e = src.indexOf('*/', i + 2), end = e < 0 ? n : e + 2; for (let k = i; k < end; k++) if (src[k] === '\n') { line++; start = k + 1; } i = end; continue; }
    if (c === '"' || c === "'") { i++; while (i < n && src[i] !== c && src[i] !== '\n') { if (src[i] === '\\') i++; i++; } i++; prev = c; continue; }
    if (c === '`') { i++; template(); prev = '`'; continue; }
    if (c === '}' && tpls.length && tpls[tpls.length - 1] === 0) { tpls.pop(); i++; template(); prev = '`'; continue; } // the end of a ${ } inside a template
    if (c === '{' && tpls.length) tpls[tpls.length - 1]++;
    if (c === '}' && tpls.length) tpls[tpls.length - 1]--;
    if (c === '/' && regexHere()) { i++; let set = false; while (i < n && src[i] !== '\n') { if (src[i] === '\\') { i += 2; continue; } if (src[i] === '[') set = true; else if (src[i] === ']') set = false; else if (src[i] === '/' && !set) break; i++; } i++; while (/[a-z]/i.test(src[i] || '')) i++; prev = '/'; continue; }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return out;
}
// the remarks that look like swallowed code: [line, the remark]
export function hidden(src) {
  const bad = [];
  for (const [line, before, r] of remarks(src)) {
    if (!before.trim()) continue; // a remark on a line of its own swallowed nothing on that line
    const t = r.trim();
    if (/(?:\)|\]|[\w$'"`]|\+\+|--)\s*;\s*(?:\}\s*)*(?:\)\s*;?\s*)*$/.test(t) || /;\s*\}+\s*(?:\)\s*;?\s*)?$/.test(t)) bad.push([line, t]);
  }
  return bad;
}
const files = (dir, out = []) => { for (const f of readdirSync(dir)) { const p = join(dir, f); if (statSync(p).isDirectory()) { if (!/^(node_modules|dist|assets|out|\.git)$/.test(f)) files(p, out); } else if (/\.(js|mjs|cjs)$/.test(f)) out.push(p); } return out; };
// every one found under the folders named, as "file:line: // remark"
export function check(dirs = ['src', 'tests', 'tools']) {
  const found = [];
  for (const d of dirs) if (existsSync(d)) for (const f of statSync(d).isDirectory() ? files(d) : [d]) for (const [line, t] of hidden(readFileSync(f, 'utf8'))) found.push(`${f}:${line}: // ${t.length > 160 ? t.slice(0, 160) + '…' : t}`);
  return found;
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const found = check(process.argv.length > 2 ? process.argv.slice(2) : undefined);
  if (found.length) { console.error(`A remark that hides code (move the code in front of the "//", see tools/remarks.mjs):\n  ${found.join('\n  ')}`); process.exit(1); }
}
