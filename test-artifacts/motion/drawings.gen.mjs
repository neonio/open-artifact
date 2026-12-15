#!/usr/bin/env node
// Rebuilds the Motion fixture that shows every drawing kit.motifs.draw makes: on tiles, bare, turned and marked.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, 'drawings');
const cli = join(here, '..', '..', 'artifact-types', 'motion', 'scripts', 'cli.mjs');
if (!existsSync(cli)) {
  console.error('No Motion CLI yet: run npm run build first.');
  process.exit(1);
}

const KINDS = 'shop house office stall stage seat pin plate cup can bottle jar fruit bag parcel gift ticket pass badge shirt shoe plant bike van boat coin chip cash card wallet reader vault bank phone laptop window button toggle doc chart task note folder book chat mail calendar clock bell search key lock shield gear bulb bug mic headset camera globe trophy medal star heart sun moon cloud'.split(' ');

const scenes = {
  v: 1,
  stage: 'final',
  prompt: '2',
  lang: 'en',
  width: 1920,
  height: 1080,
  fps: 30,
  background: '#FFF7ED',
  palettes: [['#FFF7ED', '#C8401B', '#14213D', '#FFC233']],
  theirs: 1,
  scenes: [
    { id: 'tiles', name: 'On tiles', dur: 4, desc: 'Every drawing on its tile, dark at first, then lit.' },
    { id: 'bare', name: 'Bare', dur: 4, desc: 'Every drawing bare, the fourth of each kind, with a check landing on each.' },
  ],
};

const css = `#stage { --ground:#FFF7ED; --main:#C8401B; --second:#14213D; --accent:#FFC233; background:var(--ground) }
.sheet { position:absolute; inset:24px; display:grid; grid-template-columns:repeat(12, 1fr); gap:10px }
.sheet > div { position:relative; width:140px; height:140px }
.sheet > div > * { transform:scale(0.5833); transform-origin:0 0 }
.sheet > div > svg { width:240px; height:240px }`;

const shared = `window.W ||= {};
W.kinds = ${JSON.stringify(KINDS)};
W.sheet = (options) => ({
  init(kit) {
    const box = kit.h('<div class="sheet"></div>');
    W.kinds.forEach((kind) => {
      const cell = document.createElement('div');
      cell.innerHTML = kit.motifs.draw(kind, options);
      box.append(cell);
    });
    kit.stage.append(box);
    this.box = box;
  },
  render(t) {
    const on = Math.min(1, Math.max(0, (t - 1.5) / 0.3));
    this.box.querySelectorAll('.flip').forEach((e) => { e.style.opacity = on; });
    this.box.querySelectorAll('.was').forEach((e) => { e.style.opacity = 1 - on; });
  },
});`;

const docs = {
  'film/meta': { v: 1, title: 'Motion drawings' },
  'film/script': { code: 'window.CUT = kit.scenes();' },
  'modules/scenes.json': { kind: 'json', text: JSON.stringify(scenes, null, 2) + '\n' },
  'modules/base.css': { kind: 'css', text: css },
  'modules/shared.js': { kind: 'js', text: shared },
  'modules/scene-tiles.js': { kind: 'js', text: "kit.scene('tiles', W.sheet({ tile: true }));" },
  'modules/scene-bare.js': { kind: 'js', text: "kit.scene('bare', W.sheet({ tile: false, pick: 3, mark: 'check', was: 'clock' }));" },
};

const db = join(root, 'db');
rmSync(db, { recursive: true, force: true });
for (const [doc, data] of Object.entries(docs)) {
  const file = join(db, doc + '.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data) + '\n');
}

process.exitCode = spawnSync(process.execPath, [cli, 'check', root], { stdio: 'inherit' }).status ?? 1;
