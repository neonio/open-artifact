#!/usr/bin/env node
// node test-artifacts/whiteboard/brushes.gen.mjs
import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  composeBoard, decomposeBoard, drawingFillShapes, encodeReplaySamples,
  parseBoardContent, refillDrawing, refillFor, svgToBase64DataUrl,
} from '@openartifactsai/whiteboard-core';

const root = join(import.meta.dirname, 'brushes');
const cli = resolve(import.meta.dirname, '../../artifact-types/whiteboard/scripts/cli.mjs');
assert.ok(existsSync(cli), 'Build the whiteboard before generating the sample.');

const label = (id, x, y, text, size = 'body') => ({ id, x, y, type: 'text', by: 'agent', size, text });
const elements = [
  label('title', 0, 0, 'Brush studies', 'title'),
  label('hint', 0, 68, 'Move the highlighted words. On the right, hide edits or move the sail.'),
];
const swatches = [
  ['pencil', 'Crayon', '#146861', 10],
  ['marker', 'Marker', '#e87536', 20],
  ['watercolor', 'Watercolor', '#4354b0', 32],
];
const points = Array.from({ length: 41 }, (_, i) => [i * 6, Math.round(17 * Math.sin(i * Math.PI / 13))]).flat();
for (const [row, [brush, name, color, width]] of swatches.entries()) {
  const y = 166 + 86 * row;
  elements.push(label('name-' + brush, 0, y - 10, name));
  elements.push({ type: 'stroke', id: brush, x: 132, y, brush, points, color, width });
}
elements.push(label('caption', 0, 408, 'Highlighter'));
elements.push(label('message', 132, 408, 'Sail before sunset'));
elements.push({
  id: 'highlight', type: 'stroke', brush: 'highlighter', width: 19, color: '#ffe45c',
  x: 129, y: 419, points: [0, 0, 66, 1, 137, -1], on: ['message', 132, 408, 129, 419],
});

// The orange sail is a change of fill. Its white stripe and the notch in the water are two separate layer edits.
const boat = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 300" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round">',
  '<g id="sun"><circle cx="355" cy="80" r="46" fill="#f8c84e"/></g>',
  '<g id="coast"><path d="M18 203L114 110L175 163L238 120L297 168L359 122L462 203Z" fill="#8cc8aa"/></g>',
  '<g id="water"><path d="M18 196Q125 187 232 196T462 196L431 270H49Z" fill="#73b6dc"/></g>',
  '<g id="sail"><path d="M224 35V180H116Z" fill="#faf5de"/><path d="M237 78L325 180H237Z" fill="#f8eacf"/></g>',
  '<g id="hull"><path d="M108 194H344L309 226H147Z" fill="#173954"/></g>',
  '</svg>',
].join('');
const sail = drawingFillShapes(boat).find(shape => shape.layer?.id === 'sail');
assert.ok(sail);
const orange = '#ee704c';
const src = svgToBase64DataUrl(refillDrawing(boat, { [sail.key]: orange }));
const stroke = (layer, tool, seed, path) => ({
  layer, tool, seed, color: '#ffffff', size: 1, style: 'watercolor', unit: 0.6, zoom: 1,
  points: encodeReplaySamples(path.map(([x, y], i) => [x, y, 0.5, i * 16])),
});
elements.push({
  id: 'boat', type: 'image', x: 448, y: 116, w: 480, h: 300, by: 'agent', style: 'watercolor',
  alt: 'A sailboat in front of green hills at sunset.', src, recolored: { [sail.key]: refillFor(sail, undefined, orange) },
  brushed: {
    '000000000001': stroke('sail', 'pencil', 23, [[163, 138], [178, 134], [194, 129], [214, 125]]),
    '000000000002': stroke('water', 'away', 47, [[339, 252], [366, 249], [380, 247], [397, 248]]),
  },
});
elements.push(label('legend', 464, 436, 'Sail \u2022 color and crayon     Water \u2022 eraser'));

const documents = decomposeBoard({ title: 'Brush studies', content: { elements } }, undefined, undefined, () => 'demo');
const board = parseBoardContent(composeBoard(documents).content);
assert.deepEqual(board.elements.filter(item => item.type === 'stroke').map(item => item.brush), ['pencil', 'marker', 'watercolor', 'highlighter']);
assert.equal(documents.get('elements/boat').edits.length, 2);
assert.equal(Object.keys(board.elements.find(item => item.id === 'boat').recolored).length, 1);
const db = join(root, 'db');
rmSync(db, { force: true, recursive: true });
for (const [key, data] of documents) {
  const file = join(db, key + '.json');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(data));
}
execFileSync(process.execPath, [cli, 'check', root], { stdio: 'inherit' });
