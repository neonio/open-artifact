import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OUT_OF_ROOM, pastedFromCanvas, imageKey, imageKeys, packImages, unpackImages, IMAGE_COUNT, IMAGE_LENGTH } from '../src/lib/clipboard-images.ts';
import { clipboardData, payloadFromHtml, type ObjectsPayload } from '../src/lib/clipboard-data.ts';

const data = 'data:image/png;base64,AA==';
const pictures = (n: number): ObjectsPayload => ({
  kind: 'objects', boards: [],
  notes: Array.from({ length: n }, (_, i) => ({ x: i, y: 0, kind: 'image', src: `project/${i}.png` })),
});

test('copy reads only uploads and project images and never visits text nodes or script strings', () => {
  for (const src of ['https://example.com/a.gif', '//outside/p.png', '../private.svg', '%2e%2e/private.png', 'host:port', '{{photo}}', 'a.js', '/other.svg']) assert.equal(imageKey(src), null);
  assert.equal(imageKey('../tree.png', 'details/View.dc.html'), 'project/tree.png');
  const html = ['<div><p>tree.png</p><img src="tree.png"><img src="https://example.com/leaf.png"></div>'];
  assert.deepEqual(imageKeys({ kind: 'elements', board: 'Main.dc.html', html }), ['project/tree.png']);
});

test('a copy carries up to twenty distinct images and reports those still loading, too large or over budget', () => {
  const many = packImages(pictures(IMAGE_COUNT + 2), 'a', () => data);
  assert.equal(many.payload.transfer?.images.length, IMAGE_COUNT);
  assert.equal(many.skipped.over, 2);
  const atLimit = packImages(pictures(IMAGE_COUNT + 2), 'a', key => key.endsWith('/2.png') ? undefined : data);
  assert.equal(atLimit.payload.transfer?.images.length, IMAGE_COUNT - 1, 'an unread image does not extend the selection being prepared');
  assert.deepEqual(atLimit.skipped, { waiting: 1, invalid: 0, full: 0, over: 2 });
  const deferred = packImages(pictures(2), 'a', () => OUT_OF_ROOM);
  assert.deepEqual(deferred.skipped, { waiting: 0, invalid: 0, full: 2, over: 0 });
  const large = data + 'A'.repeat(IMAGE_LENGTH - data.length);
  const skipped = packImages(pictures(5), 'a', key => [undefined, null, large, large, data][Number(key.split('/')[1]?.split('.')[0])]).skipped;
  assert.deepEqual(skipped, { waiting: 1, invalid: 1, full: 1, over: 0 });
});

test('failed images are left out without losing text, groups or a successful upload; no unused files are uploaded', async () => {
  const payload = pictures(3);
  payload.notes.push({ x: 0, y: 10, text: '\u96e8' }, { ...payload.notes[0]!, groups: ['plants'], css: { filter: 'blur(1px)' } });
  const packed = packImages(payload, 'a', () => data).payload;
  packed.transfer!.images[1]![1] = 'data:text/html;base64,AA==';
  packed.transfer!.images.push(['extra.png', data]);
  const decoded = payloadFromHtml(clipboardData(packed).html)!;
  let count = 0;
  const got = await unpackImages(decoded, async file => {
    if (++count > 1) throw new Error('storage full');
    assert.equal(file.type, 'image/png');
    return 'destination';
  });
  assert.equal(count, 2);
  assert.equal(got.missing, 2);
  assert.ok(got.payload.kind === 'objects');
  assert.deepEqual(got.payload.notes.map(n => n.src ?? n.text), ['destination', '\u96e8', 'destination']);
  assert.deepEqual(got.payload.notes[2]?.groups, ['plants']);
  assert.equal(got.payload.notes[2]?.css?.filter, 'blur(1px)');
});

test('cross-canvas announcements count the pasted objects, including copies without pictures', () => {
  assert.equal(pastedFromCanvas(pictures(2)), 'Pasted 2 images from another canvas');
  const selection = pictures(0);
  selection.notes.push({ x: 4, y: 4, kind: 'section', name: 'Study' });
  const { payload } = packImages(selection, 'mine', () => null);
  assert.equal(payload.transfer?.tab, 'mine');
  assert.equal(pastedFromCanvas(payload), 'Pasted 1 section from another canvas');
  selection.boards.push({ path: 'Frame.dc.html', entry: { x: 0, y: 0, w: 420, h: 270 }, source: '' });
  selection.notes.push({ x: 24, y: 40, kind: 'rect' });
  assert.equal(pastedFromCanvas(selection), 'Pasted 1 artboard and 2 canvas objects from another canvas');
  assert.equal(pastedFromCanvas({ kind: 'elements', html: ['<p>Mint</p>'], board: 'P.dc.html' }), 'Pasted 1 element from another canvas');
});
