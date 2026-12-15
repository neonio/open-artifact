#!/usr/bin/env node
// Rebuilds the Motion fixture for a kite-day poster made with FX.poster: five sheets at 120 beats a minute, every join
// once, a dive, a run of pictures, things a person can move, and words fitted to their boxes.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, 'poster');
const cli = join(here, '..', '..', 'artifact-types', 'motion', 'scripts', 'cli.mjs');
if (!existsSync(cli)) {
  console.error('No Motion CLI yet: run npm run build first.');
  process.exit(1);
}
rmSync(root, { recursive: true, force: true });

const BEAT = 0.5;
const sheets = [
  ['launch', 'Launch', 6, 'A kite climbs past the name and the camera flies into its middle.'],
  ['line', 'Line', 4, 'The spool spins out its line, close up and past the edges.'],
  ['sky', 'Sky', 6, 'Rows of kites fill the sky under the count.'],
  ['day', 'Day', 6, 'Three pictures go by under one line of words.'],
  ['date', 'Date', 7, 'One kite sways beside the date and the gates.'],
];
const scenes = {
  v: 1,
  stage: 'final',
  prompt: '2',
  lang: 'en',
  width: 1920,
  height: 1080,
  fps: 30,
  background: '#2EC4E6',
  look: { name: 'Hype', line: 'A kite-day poster printed on the beat.' },
  palettes: [['#2EC4E6', '#F2385A', '#1B1F4B', '#FFE14D']],
  theirs: 1,
  scenes: sheets.map(([id, name, beats, desc]) => ({ id, name, dur: beats * BEAT, desc })),
};

const css = `#stage { --main:#F2385A; --accent:#2D9C5A; --third:#FFE14D; --second:#1B1F4B; --paper:#FFFBEF; --ground:#2EC4E6;
  --display: Impact, 'Arial Black', sans-serif; --sans: Impact, 'Arial Black', sans-serif; --heavy: 400 }`;

const shared = `window.W ||= {};
W.beat = ${BEAT};
W.G = FX.poster(kit);
// A diamond kite s tall, its tail waving with t.
W.kite = (c, s, t) => { const G = W.G, w = s * 0.36;
  const tail = [[0, s / 2]];
  for (let i = 1; i <= 6; i++) tail.push([Math.sin(t * 5 + i) * s * 0.08, s / 2 + i * s * 0.12]);
  G.line(c, G.curve(tail, false), 'key', s * 0.012);
  for (let i = 2; i <= 6; i += 2) G.ink(c, G.oval(tail[i][0], tail[i][1], s * 0.035, s * 0.02, 0.6), 'a');
  G.cast(c, G.poly([[0, -s / 2], [w, -s * 0.08], [0, s / 2], [-w, -s * 0.08]]), 24, 30);
  G.form(c, G.poly([[0, -s / 2], [w, -s * 0.08], [0, s / 2], [-w, -s * 0.08]]), 'key', [-w, -s / 2, 2 * w, s], { lit: 'c' });
  G.ink(c, G.poly([[0, -s / 2], [w, -s * 0.08], [0, -s * 0.08]]), 'a');
  G.line(c, G.poly([[0, -s / 2], [0, s / 2]], false), 'paper', s * 0.014);
  G.line(c, G.poly([[-w, -s * 0.08], [w, -s * 0.08]], false), 'paper', s * 0.014); };
// The spool the line winds off, r across.
W.spool = (c, r, t) => { const G = W.G;
  G.form(c, G.oval(0, 0, r, r), 'b', [-r, -r, 2 * r, 2 * r], { lit: 'paper', edge: r * 0.04 });
  G.at(c, 0, 0, 1, t * 240, c => { G.ink(c, G.ring(0, 0, r * 0.45, r * 0.8), 'c');
    G.ink(c, G.rect(-r * 0.06, -r, r * 0.12, r * 2, 6), 'key'); });
  G.ink(c, G.oval(0, 0, r * 0.12, r * 0.12), 'paper'); };`;

const scene = {
  launch: `{ const G = W.G, b = W.beat;
kit.scene('launch', G.scene('launch', { stock: 'ground', print: ['b', 'key'], dive: { at: [1380, 420], zoom: 5 },
  words: '<p data-box="100,620,1200,380" data-in="0.5" data-wide="1.4" data-ink="key" data-ink2="a">Kite Day</p><p data-box="110,470,820,110" data-in="1.2" data-ink="key" data-ink2="none">on Harrow Hill</p>',
  back: (c, f) => G.field(c, f, 'dots', 'paper', [1380, 300, 700]),
  set: (c, t) => G.ink(c, G.curve([[-40, 1000], [600, 900], [1300, 980], [1960, 900], [1960, 1120], [-40, 1120]]), 'b'),
  things: { kite: { label: 'Kite', ink: 'key', box: [1380, 420, 520, 900], frame: 1,
    draw: (c, t) => G.at(c, 1380, G.key(t, [[0, 1300], [4 * b, 420]], G.out), 1, Math.sin(t * 2) * 8, c => W.kite(c, 520, t)) } } })); }`,
  line: `{ const G = W.G;
kit.scene('line', G.scene('line', { stock: 'c', join: { kind: 'tear', dir: -1 }, print: false,
  back: (c, f) => G.field(c, f, 'stripes', 'b', [960, 540, 760]),
  things: { spool: { label: 'Spool', ink: 'b', box: [620, 640, 1500, 1500], frame: 1, draw: (c, t) => G.at(c, 620, 640, 1, 0, c => W.spool(c, 750, t)) },
    string: { label: 'Line', ink: 'key', box: [1400, 300, 1100, 800], draw: (c, t) => G.line(c, G.curve([[700, 300], [1200, 180 + Math.sin(t * 6) * 30], [2000, -60]], false), 'key', 10) } } })); }`,
  sky: `{ const G = W.G, b = W.beat;
kit.scene('sky', G.scene('sky', { stock: 'ground', join: { kind: 'deal', dir: 'right' },
  words: '<p data-box="1180,90,640,300" data-in="0.5" data-ink="key" data-ink2="a">120</p><p data-box="1180,420,640,110" data-in="1" data-ink="key" data-ink2="none">kites up at once</p>',
  set: (c, t) => { for (let row = 0; row < 3; row++) for (let i = 0; i < 5; i++) G.at(c, 90 + i * 190 + row * 60, 760 - row * 220, .3 + row * .1, Math.sin(t * 2 + i + row) * 12, c => W.kite(c, 300, t + i)); },
  things: { lead: { label: 'Lead kite', ink: 'key', box: [520, 520, 560, 900], draw: (c, t) => G.at(c, 520, 520, G.pop(t, .4), 0, c => W.kite(c, 560, t)) } } })); }`,
  day: `{ const G = W.G;
kit.scene('day', G.scene('day', { stock: 'b', join: 'slap',
  words: '<p data-box="140,60,1640,200" data-in="0" data-on="key" data-ink="paper" data-ink2="a">Noon till sundown</p>',
  set: (c, t, f) => G.run(c, f, t, 2, [
    { stock: 'ground', draw: (c, t) => G.at(c, 960, 640, 1, 0, c => W.kite(c, 640, t)) },
    { stock: 'c', draw: (c, t) => { G.field(c, f, 'split', 'a', [700, 540, 600]); G.at(c, 960, 640, 1, 0, c => W.spool(c, 300, t)); } },
    { stock: 'a', join: 'deal', draw: (c, t) => { G.speed(c, 0, 280, 1920, 800, t, 'paper', 2, -1); G.at(c, 960, 640, 1, 30, c => W.kite(c, 560, t * 2)); } },
  ]) })); }`,
  date: `{ const G = W.G, b = W.beat;
kit.scene('date', G.scene('date', { stock: 'paper', join: { kind: 'pull', dir: 'up', ink: 'b' },
  words: '<p data-box="760,80,1060,300" data-in="0.5" data-ink="key" data-ink2="a">Kite Day</p><p data-box="760,420,1060,240" data-in="1.5" data-ink="b" data-ink2="c">Sun 3 May</p><p data-box="760,730,960,110" data-in="2.5" data-ink="key" data-ink2="none">Gates open at ten</p>',
  back: (c, f) => G.tone(c, G.rect(0, 0, 700, f.H), 'ground', [0, 0], [0, f.H], 0, .8, 20),
  things: { kite: { label: 'Kite', ink: 'key', box: [360, 460, 560, 900], frame: 1, draw: (c, t) => G.at(c, 360, 460, 1, Math.sin(t * 1.5) * 10, c => W.kite(c, 560, t)) } } })); }`,
};

const docs = {
  'film/meta': { v: 1, title: 'Kite day poster' },
  'film/script': { code: 'window.CUT = kit.scenes();' },
  'modules/scenes.json': { kind: 'json', text: JSON.stringify(scenes, null, 2) + '\n' },
  'modules/base.css': { kind: 'css', text: css },
  'modules/shared.js': { kind: 'js', text: shared },
  ...Object.fromEntries(sheets.map(([id]) => [`modules/scene-${id}.js`, { kind: 'js', text: scene[id] }])),
};

const db = join(root, 'db');
for (const [doc, data] of Object.entries(docs)) {
  const file = join(db, doc + '.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data) + '\n');
}

process.exitCode = spawnSync(process.execPath, [cli, 'check', root], { stdio: 'inherit' }).status ?? 1;
