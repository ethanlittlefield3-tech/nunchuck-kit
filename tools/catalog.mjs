// Writes assets/library/catalog.json: every model in the library with its pack, size and animation names.
// Run after adding files: node tools/catalog.mjs   (reads only the GLB's JSON header, no dependencies)
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
const LIB = 'assets/library', out = { packs: {}, models: [] };
const PACKS = {
  'kenney-furniture': { name: 'Kenney Furniture Kit', license: 'CC0', url: 'https://kenney.nl/assets/furniture-kit' },
  'kenney-toy-car': { name: 'Kenney Toy Car Kit', license: 'CC0', url: 'https://kenney.nl/assets/toy-car-kit' },
  'kenney-mini-characters': { name: 'Kenney Mini Characters', license: 'CC0', url: 'https://kenney.nl/assets/mini-characters' },
  'quaternius-characters': { name: 'Quaternius Ultimate Animated Character Pack', license: 'CC0', url: 'https://quaternius.com' },
  'kenney-nature': { name: 'Kenney Nature Kit', license: 'CC0', url: 'https://kenney.nl/assets/nature-kit' },
  'kenney-suburban': { name: 'Kenney City Kit (Suburban)', license: 'CC0', url: 'https://kenney.nl/assets/city-kit-suburban' },
  'kenney-survival': { name: 'Kenney Survival Kit', license: 'CC0', url: 'https://kenney.nl/assets/survival-kit' },
  'kenney-food': { name: 'Kenney Food Kit', license: 'CC0', url: 'https://kenney.nl/assets/food-kit' },
  'zsky-interior': { name: 'Zsky Ultimate Interior Props Pack', license: 'CC BY 4.0 (credit Zsky)', url: 'https://poly.pizza/bundle/Ultimate-Interior-Props-Pack-9KfkK2H0ve' },
  'mixamo': { name: 'Mixamo Y Bot, the Boss and animations', license: 'Mixamo (Adobe): free in our games, never shared as raw files', url: 'https://www.mixamo.com' },
};
function glbJson(file) { const b = readFileSync(file); if (b.readUInt32LE(0) !== 0x46546c67) return null; const len = b.readUInt32LE(12); return JSON.parse(b.toString('utf8', 20, 20 + len)); }
const SPECIAL = ['textures', 'hdri', 'audio'];
for (const pack of readdirSync(LIB).filter(d => statSync(join(LIB, d)).isDirectory() && !SPECIAL.includes(d)).sort()) {
  out.packs[pack] = PACKS[pack] || { name: pack, license: 'see assets/LICENSES.md' };
  for (const f of readdirSync(join(LIB, pack)).filter(f => f.endsWith('.glb')).sort()) {
    const p = join(LIB, pack, f), j = glbJson(p) || {};
    out.models.push({ pack, name: f.replace(/\.glb$/, ''), file: `${pack}/${f}`, kb: Math.round(statSync(p).size / 1024), anims: (j.animations || []).map(a => a.name), skinned: !!(j.skins && j.skins.length) });
  }
}
// Poly Haven textures (1K JPG sets: diff, nor, rough, sometimes ao), skies (1K .hdr) and sounds
const kb = p => Math.round(statSync(p).size / 1024);
out.textures = existsSync(join(LIB, 'textures')) ? readdirSync(join(LIB, 'textures')).sort().map(name => {
  const maps = {}; for (const f of readdirSync(join(LIB, 'textures', name))) { const m = f.match(/_([a-z]+)_1k\.jpg$/); if (m) maps[m[1]] = `textures/${name}/${f}`; } return { name, maps };
}) : [];
out.hdri = existsSync(join(LIB, 'hdri')) ? readdirSync(join(LIB, 'hdri')).filter(f => f.endsWith('.hdr')).sort().map(f => ({ name: f.replace(/_1k\.hdr$/, ''), file: `hdri/${f}`, preview: `hdri/${f.replace(/_1k\.hdr$/, '_preview.jpg')}`, kb: kb(join(LIB, 'hdri', f)) })) : [];
out.sounds = [];
if (existsSync(join(LIB, 'audio'))) for (const pack of readdirSync(join(LIB, 'audio')).sort()) for (const f of readdirSync(join(LIB, 'audio', pack)).sort()) out.sounds.push({ pack, name: f.replace(/\.\w+$/, ''), file: `audio/${pack}/${f}` });
writeFileSync(join(LIB, 'catalog.json'), JSON.stringify(out));
console.log(`${out.models.length} models in ${Object.keys(out.packs).length} packs, ${out.textures.length} textures, ${out.hdri.length} skies, ${out.sounds.length} sounds`);
