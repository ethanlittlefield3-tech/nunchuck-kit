// Build: bundle src/main.js (three, Rapier with its WASM inside, PeerJS, the kit, the game) into ONE html file,
// dist/index.html, and copy assets/ beside it. Also viewer.html (the asset browser) and pad.html (a phone as a controller). Usage: node tools/build.mjs [--dev]
import * as esbuild from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync, cpSync, existsSync } from 'node:fs';
import { check } from './remarks.mjs';
const dev = process.argv.includes('--dev');
const PAGES = [['src/main.js', 'src/shell.html', 'index.html'], ['src/viewer.js', 'src/viewer.html', 'viewer.html'], ['src/pad.js', 'src/pad.html', 'pad.html']];
export async function build() {
  const hid = check(); if (hid.length) throw new Error(`a remark hides code: the rest of its line does not run (see tools/remarks.mjs)\n  ${hid.join('\n  ')}`);
  const css = readFileSync('src/kit/ui.css', 'utf8');
  const title = (readFileSync('src/kit/config.js', 'utf8').match(/title:\s*'([^']+)'/) || [])[1] || 'Nunchuck Studios';
  mkdirSync('dist', { recursive: true }); let main = 0;
  for (const [entry, shell, out] of PAGES) {
    if (!existsSync(entry)) continue;
    const r = await esbuild.build({ entryPoints: [entry], bundle: true, format: 'iife', target: 'es2020', minify: !dev, sourcemap: dev ? 'inline' : false, write: false, legalComments: 'none', logLevel: 'warning' });
    const js = r.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
    // replace with functions so "$&" and friends inside the bundle stay as they are
    const html = readFileSync(shell, 'utf8').replace('/*TITLE*/', () => title).replace('/*CSS*/', () => css).replace('/*GAME*/', () => js);
    writeFileSync('dist/' + out, html); if (!main) main = html.length;
  }
  writeFileSync('dist/.nojekyll', '');
  if (existsSync('assets')) cpSync('assets', 'dist/assets', { recursive: true, filter: s => !s.endsWith('.md') });
  return main;
}
if (import.meta.url === `file://${process.argv[1]}`) { const n = await build(); console.log(`dist/index.html ${(n / 1024 / 1024).toFixed(2)} MB`); }
