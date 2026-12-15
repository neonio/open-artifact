#!/usr/bin/env node
// Rebuilds whiteboard/pages: a board split into pages (two under Ideas, one two levels down,
// one with a locked item, one deleted), with cards, a text link and a mention to pages on the first,
// then runs the whiteboard check on it.
//   node test-artifacts/whiteboard/pages.gen.mjs
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const BY = 'agent';
const els = [];
let n = 0;
const add = (data) => { const id = `e${++n}`; els.push([id, data]); return id; };

// ---------- Overview (p1: elements without a page are on it) ----------
add({ type: 'text', x: 0, y: -120, text: 'Pages test', size: 'title', by: BY });
add({ type: 'text', x: 0, y: -50, text: 'Open the list at the top left to reach the other pages', size: 'large', color: 'terracotta', by: BY });
add({ type: 'container', x: 0, y: 20, w: 760, h: 260, color: 'blue', text: 'Plan' });
const goal = add({ type: 'shape', kind: 'rounded', x: 40, y: 90, w: 180, h: 100, color: 'yellow', text: 'Goal', by: BY });
const steps = add({ type: 'shape', kind: 'rounded', x: 300, y: 90, w: 180, h: 100, color: 'green', text: 'Steps (on Details)', by: BY });
const done = add({ type: 'shape', kind: 'rounded', x: 540, y: 90, w: 180, h: 100, color: 'pink', text: 'Done', by: BY });
add({ type: 'arrow', from: goal, to: steps, fromSide: 'right', toSide: 'left', by: BY });
add({ type: 'arrow', from: steps, to: done, fromSide: 'right', toSide: 'left', by: BY });

// ---------- Links to pages, on Overview: cards, a small card, text links and a mention ----------
add({ type: 'text', x: 0, y: 330, text: 'Links to pages: open [Details](#page-p2), or see [@Ideas](#page-p3).', size: 'large', by: BY });
add({ type: 'link', x: 0, y: 390, href: '#page-p2', look: 'page', by: BY });
add({ type: 'link', x: 270, y: 390, href: '#page-p7', look: 'page', by: BY });
add({ type: 'link', x: 540, y: 390, href: '#page-p5', look: 'page', title: 'Old draft', by: BY });
add({ type: 'link', x: 0, y: 600, href: '#page-p6', by: BY });

// ---------- Details (p2) ----------
add({ page: 'p2', type: 'text', x: 0, y: -80, text: 'Details', size: 'title', by: BY });
const one = add({ page: 'p2', type: 'shape', kind: 'rect', x: 0, y: 0, w: 160, h: 90, color: 'peach', text: 'Step one', by: BY });
const two = add({ page: 'p2', type: 'shape', kind: 'rect', x: 240, y: 0, w: 160, h: 90, color: 'peach', text: 'Step two', by: BY });
const three = add({ page: 'p2', type: 'shape', kind: 'diamond', x: 480, y: -10, w: 160, h: 110, color: 'purple', text: 'Check', by: BY });
add({ page: 'p2', type: 'arrow', from: one, to: two, fromSide: 'right', toSide: 'left', by: BY });
add({ page: 'p2', type: 'arrow', from: two, to: three, fromSide: 'right', toSide: 'left', dash: true, by: BY });

// ---------- Ideas (p3) and Later, under it (p4) ----------
add({ page: 'p3', type: 'note', x: 0, y: 0, w: 180, h: 180, color: 'yellow', tilt: -2, text: 'Try a shorter first step', author: 'Tester' });
add({ page: 'p3', type: 'note', x: 220, y: 0, w: 180, h: 180, color: 'green', tilt: 1.5, text: 'Ask the team on Friday', author: 'Tester' });
add({ page: 'p4', type: 'note', x: 0, y: 0, w: 180, h: 180, color: 'blue', text: 'For next quarter', author: 'Tester' });

// ---------- Spikes (p6, a second page under Ideas), Deep (p7, under Later) ----------
add({ page: 'p6', type: 'note', x: 0, y: 0, w: 180, h: 180, color: 'pink', text: 'Spike: faster import', author: 'Tester' });
add({ page: 'p7', type: 'text', x: 0, y: 0, text: 'Two levels down', size: 'large', by: BY });

// ---------- Risks (p8): something on it is locked, so it can't be deleted ----------
add({ page: 'p8', type: 'shape', kind: 'rect', x: 0, y: 0, w: 200, h: 100, color: 'red', text: 'Locked risk', locked: true, by: BY });
add({ page: 'p8', type: 'note', x: 240, y: 0, w: 180, h: 180, color: 'yellow', text: 'Vendor may slip', author: 'Tester' });

// ---------- Workshop (p9): drag the votes, reroute the arrow and edit the poster ----------
const workshop = { page: 'p9', by: BY };
const poster = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 440 340">' +
  '<g id="wall"><rect x="14" y="12" width="412" height="312" rx="16" fill="#f7eccd"/></g>' +
  '<g id="sign"><rect x="164" y="54" width="238" height="145" rx="9" fill="#164d4a"/>' +
  '<text x="283" y="121" font-size="32" text-anchor="middle" fill="#ffffff">Open studio</text>' +
  '<text x="283" y="161" font-size="23" text-anchor="middle" fill="#ffeb94">14:00</text></g>' +
  '<g id="host" data-person="floor 110 307; tall 256; who June; near wave"/>' +
  '</svg>';
add({ ...workshop, type: 'image', x: 0, y: 8, w: 440, h: 340, style: 'marker', alt: 'June welcomes visitors to the open studio',
  src: 'data:image/svg+xml;base64,' + Buffer.from(poster).toString('base64') });
const votes = add({
  ...workshop, type: 'table', head: true, x: 480, y: 20, color: 'white',
  cols: { theme: { at: 1, w: 160 }, places: { at: 2, w: 110 }, votes: { at: 3, w: 160 } },
  rows: {
    titles: { at: 1, theme: 'Session', places: 'Seats', votes: 'Votes' },
    paint: { at: 2, theme: 'Painting', places: '16', votes: '' },
    ink: { at: 3, theme: 'Lettering', places: '12', votes: '' },
  },
  aligns: { places: 'right', votes: 'center' },
  heat: { cols: { places: 'blue' } },
});
for (const glyph of ['\u2b50', '\u{1f3a8}']) add({ page: 'p9', type: 'sticker', cell: [votes, 'paint', 'votes'], w: 24, h: 24, glyph });
const choose = add({ ...workshop, type: 'shape', kind: 'rounded', x: 480, y: 250, w: 132, h: 72, color: 'yellow', text: 'Pick one' });
const join = add({ ...workshop, type: 'shape', kind: 'rounded', x: 778, y: 250, w: 132, h: 72, color: 'green', text: 'Join' });
add({ ...workshop, type: 'arrow', from: choose, to: join, label: 'Reserve', bow: -0.4, bowAt: 0.35, color: 'blue' });

// ---------- write ----------
const pages = {
  p1: { name: 'Overview', at: 1 },
  p2: { name: 'Details', at: 2 },
  p3: { name: 'Ideas', at: 3 },
  p4: { name: 'Later', at: 1, parent: 'p3' },
  p6: { name: 'Spikes', at: 2, parent: 'p3' },
  p7: { name: 'Deep', at: 1, parent: 'p4' },
  p8: { name: 'Risks', at: 5 },
  p9: { name: 'Workshop', at: 6 },
  // A deleted page stays in the list as a tombstone and is not shown.
  p5: { name: 'Old draft', at: 4, gone: true },
};
const docs = {
  'board/meta': { v: 1, title: 'Pages test', order: els.map(([id]) => id) },
  'board/pages': { pages },
};
for (const [id, data] of els) docs[`elements/${id}`] = data;

// Written directly, not through write-db: the notes are people's, and an agent's write-db refuses them.
const cli = path.join(REPO, 'artifact-types', 'whiteboard', 'scripts', 'cli.mjs');
if (!existsSync(cli)) {
  console.error('No whiteboard CLI yet: run npm run build first.');
  process.exit(1);
}
const root = path.join(HERE, 'pages');
rmSync(path.join(root, 'db'), { recursive: true, force: true });
for (const [doc, data] of Object.entries(docs)) {
  const file = path.join(root, 'db', `${doc}.json`);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data));
}
const check = spawnSync(process.execPath, [cli, 'check', root], { encoding: 'utf8' });
if (check.status) {
  process.stdout.write(check.stdout + check.stderr);
  process.exit(check.status);
}
console.log(`${els.length} elements on ${Object.values(pages).filter((page) => !page.gone).length} pages in ${path.relative(process.cwd(), root) || '.'}; check passed`);
