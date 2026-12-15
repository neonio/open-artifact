#!/usr/bin/env node
// Rebuilds the Motion fixture for a reel made of sections: every kit.motifs section once, in a film of nine chapters at
// 112 beats a minute, with the joins between them chosen by the sections. Its photos are made with ffmpeg.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, 'sizzle');
const cli = join(here, '..', '..', 'artifact-types', 'motion', 'scripts', 'cli.mjs');
if (!existsSync(cli)) {
  console.error('No Motion CLI yet: run npm run build first.');
  process.exit(1);
}

const blobs = join(root, '_blobs');
rmSync(root, { recursive: true, force: true });
mkdirSync(blobs, { recursive: true });
const ffmpeg = (...args) => {
  const run = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], { stdio: 'inherit' });
  if (run.status !== 0) {
    console.error('ffmpeg is needed to make the fixture media.');
    process.exit(1);
  }
};
const PATTERNS = ['mandelbrot=size=640x480', 'testsrc2=size=640x480', 'smptehdbars=size=640x480', 'gradients=size=640x480:seed=3', 'cellauto=size=640x480:rule=30', 'rgbtestsrc=size=640x480'];
const photos = PATTERNS.map((source, i) => {
  const file = join(root, `photo-${i}.tmp.jpg`);
  ffmpeg('-f', 'lavfi', '-i', source, '-frames:v', '1', '-q:v', '4', file);
  const bytes = readFileSync(file);
  const id = createHash('md5').update(bytes).digest('hex');
  writeFileSync(join(blobs, `${id}.jpg`), bytes);
  rmSync(file);
  return { name: `photo-${i + 1}.jpg`, id };
});

const BEAT = 60 / 112;
const bars = (n) => Math.round(n * 4 * BEAT * 1000) / 1000;
const chapters = [
  ['street', 'The street', 2, 'A row of shops lights up, then a counter of plates.'],
  ['orders', 'Orders', 2, 'A cup, a bag and a parcel slam down, then fly into the phone.'],
  ['shops', 'Many shops', 2, 'One shop pulls back into twelve, every one lighting up.'],
  ['price', 'The price', 2, 'The price lifts out of the screen and a new one slams in.'],
  ['taps', 'Taps', 2, 'Nine things tapped in turn, then the pay button.'],
  ['hold', 'The hold', 2, 'Their pictures change on the beat beside a big number.'],
  ['photos', 'Photos', 2, 'Their photos cut on each beat, then stand as a wall.'],
  ['map', 'The map', 2, 'A map, with the coin riding its path.'],
  ['close', 'Close', 2, 'Belts of their things step, and the logo lands.'],
];

const scenes = {
  v: 1,
  stage: 'final',
  prompt: '2',
  lang: 'en',
  width: 1920,
  height: 1080,
  fps: 30,
  background: '#FFF7ED',
  look: { name: 'Hype', line: 'A fast reel cut on the beat.' },
  palettes: [['#FFF7ED', '#C8401B', '#14213D', '#FFC233']],
  theirs: 1,
  scenes: chapters.map(([id, name, n, desc]) => ({ id, name, dur: bars(n), desc })),
};

const css = `#stage { --ground:#FFF7ED; --main:#C8401B; --second:#14213D; --accent:#FFC233 }`;

const shared = `window.W ||= {};
W.beat = ${BEAT};
W.section = (name, fill) => ({
  init(kit) { this.s = kit.motifs.section(name, fill(kit)); },
  render(t) { this.s.render(t); },
});
W.coin = (kit) => kit.motifs.draw('coin', { tile: false });
W.phone = '<div style="width:600px;height:1200px;background:#fff;font:600 44px system-ui;color:#14213D;padding:60px;box-sizing:border-box"><p>Your order</p><p class="total" style="background:#FFC233;padding:20px;border-radius:16px">Total $12</p><p class="price">Latte $4</p><button class="pay" style="font:700 44px system-ui;padding:20px 40px;border-radius:40px;border:0;background:#C8401B;color:#fff">Pay</button></div>';
W.photos = ${JSON.stringify(photos.map((p) => p.name))};`;

const chapter = {
  street: `kit.scene('street', W.section('place', (kit) => ({ line: 'Every shop on the street', carry: W.coin(kit), shots: [{ row: kit.motifs.draw(['shop', 'house', 'stall', 'office'], { tile: false }) }, { row: kit.motifs.draw(['plate', 'cup', 'jar'], { tile: false }), pile: kit.motifs.draw('coin', { tile: false }) }] })));`,
  orders: `kit.scene('orders', W.section('slam', (kit) => ({ line: 'Orders land in one place', carry: W.coin(kit), things: kit.motifs.draw(['cup', 'bag', 'parcel']), screen: W.phone, lift: '.total' })));`,
  shops: `kit.scene('shops', W.section('many', (kit) => ({ line: 'Twelve shops, one app', carry: W.coin(kit), items: kit.motifs.draw('shop', { n: 12 }) })));`,
  price: `kit.scene('price', W.section('pull', (kit) => ({ line: 'Change a price in a tap', carry: W.coin(kit), screen: W.phone, from: '.price', swap: '<b style="font:800 80px system-ui">Latte $3</b>', strip: 5 })));`,
  taps: `kit.scene('taps', W.section('taps', (kit) => ({ line: 'Tap, tap, paid', carry: W.coin(kit), items: kit.motifs.draw(['cup', 'bag', 'gift', 'shirt', 'shoe', 'plant', 'bike', 'ticket', 'fruit']), button: '<button style="font:700 60px system-ui;padding:24px 60px;border-radius:60px;border:0;background:#C8401B;color:#fff">Pay</button>' })));`,
  hold: `kit.scene('hold', W.section('hold', (kit) => ({ line: 'Sales this week', hero: '3x', carry: W.coin(kit), items: W.photos.slice(0, 4) })));`,
  photos: `kit.scene('photos', W.section('photos', (kit) => ({ line: 'Their own pictures', carry: W.coin(kit), photos: W.photos })));`,
  map: `kit.scene('map', W.section('free', (kit) => ({ line: 'Out on every road', carry: W.coin(kit), picture: '<svg viewBox="0 0 1100 1000"><rect width="1100" height="1000" rx="40" fill="#F3E3C8"/><path d="M80 800 C300 600 500 900 700 500 S1000 200 1040 120" fill="none" stroke="#14213D" stroke-width="28" stroke-linecap="round"/><circle cx="80" cy="800" r="30" fill="#C8401B"/><circle cx="1040" cy="120" r="30" fill="#C8401B"/></svg>', path: [[1, 0.07, 0.8], [3, 0.6, 0.5], [5, 0.95, 0.12]] })));`,
  close: `kit.scene('close', W.section('belt', (kit) => ({ carry: W.coin(kit), items: kit.motifs.draw(['shop', 'cup', 'bag', 'coin', 'parcel', 'plate']), logo: 'Larder', tag: 'Every order, one place' })));`,
};

const docs = {
  'film/meta': { v: 1, title: 'Motion sections reel' },
  'film/script': { code: 'window.CUT = kit.scenes();' },
  'modules/scenes.json': { kind: 'json', text: JSON.stringify(scenes, null, 2) + '\n' },
  'modules/base.css': { kind: 'css', text: css },
  'modules/shared.js': { kind: 'js', text: shared },
  ...Object.fromEntries(chapters.map(([id]) => [`modules/scene-${id}.js`, { kind: 'js', text: chapter[id] }])),
  ...Object.fromEntries(photos.map((p) => [`assets/${p.name}`, { ref: '/_blob/' + p.id, mime: 'image/jpeg', w: 640, h: 480 }])),
};

const db = join(root, 'db');
for (const [doc, data] of Object.entries(docs)) {
  const file = join(db, doc + '.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data) + '\n');
}

process.exitCode = spawnSync(process.execPath, [cli, 'check', root], { stdio: 'inherit' }).status ?? 1;
