# Free asset library

**Already in the kit:** 1,154 models in `assets/library/` (Kenney Furniture, Toy Car, Mini Characters, Nature, Suburban, Survival and Food; Zsky's 111 interior props (CC BY: credit Zsky); Quaternius' 52 animated characters; a Mixamo Y Bot with 10 moves and the Mixamo Boss with 10), 13 Poly Haven texture sets (`libMaterial('oak_veneer_01')`), 4 skies including 2 night skies (`libSky(renderer, scene, 'meadow_2')`) and 281 Kenney interface, impact and RPG sounds (`libSound('click', 'kenney-interface/click_002.ogg')`). Browse them, spin them and play their animations at **viewer.html** (`https://ethanlittlefield3-tech.github.io/nunchuck-kit/viewer.html`), which also gives the line of code to load each one: `await lib('kenney-furniture/loungeSofa.glb')`. After adding files, run `node tools/catalog.mjs`.

Everything below is free and **CC0** (public domain: use it in anything, no credit required, no money owed), except where noted.
Put files under `assets/models/`, `assets/textures/`, `assets/audio/` and add a line to [LICENSES.md](LICENSES.md).

## Where to get what

| Need | Source | License | Notes |
| --- | --- | --- | --- |
| Furniture, house props, kitchens, bathrooms | [Kenney Furniture Kit](https://kenney.nl/assets/furniture-kit) | CC0 | 140+ low-poly GLB models, one shared palette texture: very cheap to draw |
| Toys, blocks, play items | [Kenney Toy Car Kit](https://kenney.nl/assets/toy-car-kit), [Kenney Building Kit](https://kenney.nl/assets/building-kit) | CC0 | |
| Cities, roads, cars | [Kenney City Kit (Commercial, Suburban, Roads)](https://kenney.nl/assets?q=city), [Kenney Car Kit](https://kenney.nl/assets/car-kit) | CC0 | |
| Sci-fi, space, mechs, weapons | [Kenney Space Kit](https://kenney.nl/assets/space-kit), [Kenney Blaster Kit](https://kenney.nl/assets/blaster-kit) | CC0 | |
| UI icons, controller and key prompts | [Kenney Input Prompts](https://kenney.nl/assets/input-prompts), [Kenney Game Icons](https://kenney.nl/assets/game-icons) | CC0 | Xbox, PlayStation, keyboard, mouse and touch glyphs |
| Sounds | [Kenney Audio packs](https://kenney.nl/assets?q=audio) (Impact, Interface, Sci-fi) | CC0 | OGG files |
| Animated characters, monsters, robots | [Quaternius](https://quaternius.com) (Ultimate Animated Characters, Robots, Monsters, Mechs) | CC0 | Rigged GLB with walk, run, jump, punch etc. |
| Furniture and houses in one style | [Quaternius Ultimate House Interior / Furniture packs](https://quaternius.com) | CC0 | |
| Realistic textures (wood, tile, fabric, metal) | [Poly Haven Textures](https://polyhaven.com/textures) | CC0 | Take the 1K JPG; 2K only for big surfaces. Phones choke on 4K |
| Sky and lighting (HDRI) | [Poly Haven HDRIs](https://polyhaven.com/hdris) | CC0 | 1K `.hdr` is enough for lighting; use a plain color or gradient as the visible sky |
| Realistic props | [Poly Haven Models](https://polyhaven.com/models) | CC0 | Heavier than Kenney: use for a few hero props |
| More models, one by one | [Poly Pizza](https://poly.pizza) | Mixed: CC0 and CC-BY | Check each model. CC-BY needs the author's name in LICENSES.md and on a credits screen |
| Character animations | [Mixamo](https://www.mixamo.com) | Free with an Adobe account, royalty free in games | Not CC0: never re-share the raw files on their own. Fine inside our games |
| Textures, logos, wallpaper, posters | Recraft (the studio has it) | Ours | Generated for us; note "Recraft, generated" in LICENSES.md |

## Keep it fast on phones

- Prefer GLB (one file) over glTF + bin. Keep each model under ~1 MB and textures at 1024 px or less.
- Reuse one material across many models (Kenney's palette texture is ideal), and use `instanced()` from `src/kit/quality.js` for repeated props.
- Merge everything that never moves with `mergeStatic()`.
- Optional: shrink a GLB with `npx @gltf-transform/cli optimize in.glb out.glb --texture-compress webp`.

## Rules

- **No** ripped, fan-made or "free download" files of other games' characters, logos, music or maps.
- Every file gets a row in [LICENSES.md](LICENSES.md) in the same commit.

## How we add more

For each new game, Claude suggests the packs that fit it; Ethan downloads them (these sites are blocked from Claude's machine) and drops the zips in the game's thread. Claude shrinks them for the web (1K textures, 1K skies, GLB models), adds them here with their licenses, and reruns `node tools/catalog.mjs`.
