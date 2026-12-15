/**
 * Images sent with a message from the Ask pane (#160): what counts as one (by its bytes), the name it is kept under,
 * the ids a message may name, and how the agent reads them.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ASK_ATTACHMENT_MAX, askAttachmentIds, askAttachmentName, askAttachmentType, requestBlock, wakeMessage } from '../src/index.ts';

const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values);
const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));

test('an image\u2019s type is told by its first bytes, not its name', () => {
  assert.equal(askAttachmentType(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0)), 'image/png');
  assert.equal(askAttachmentType(bytes(0xff, 0xd8, 0xff, 0xe0)), 'image/jpeg');
  assert.equal(askAttachmentType(bytes(...ascii('GIF89a'))), 'image/gif');
  assert.equal(askAttachmentType(bytes(...ascii('GIF87a'))), 'image/gif');
  assert.equal(askAttachmentType(bytes(...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WEBPVP8 '))), 'image/webp');
  assert.equal(askAttachmentType(bytes(...ascii('RIFF'), 1, 2, 3, 4, ...ascii('WAVEfmt '))), null, 'a sound is not an image');
  assert.equal(askAttachmentType(bytes(...ascii('<svg xmlns="http://www.w3.org/2000/svg">'))), null, 'no SVG');
  assert.equal(askAttachmentType(bytes(...ascii('%PDF-1.7'))), null);
  assert.equal(askAttachmentType(bytes(0x89, 0x50)), null, 'too short to be one');
});

test('the name it is kept under: no folders, nothing a file name cannot have, ending as its type does', () => {
  assert.equal(askAttachmentName('Screen Shot 2026-12-15 at 10.01.02.png', 'image/png'), 'Screen Shot 2026-12-15 at 10.01.02.png');
  assert.equal(askAttachmentName('IMG_0001.JPEG', 'image/jpeg'), 'IMG_0001.JPEG', 'its own ending, as written');
  assert.equal(askAttachmentName('photo.jpg', 'image/png'), 'photo.jpg.png', 'an ending of another type gets the type\u2019s');
  assert.equal(askAttachmentName('../../etc/passwd', 'image/png'), 'passwd.png');
  assert.equal(askAttachmentName('C:\\photos\\a:b*c?.gif', 'image/gif'), 'abc.gif');
  assert.equal(askAttachmentName('...hidden.webp', 'image/webp'), 'hidden.webp');
  assert.equal(askAttachmentName('CON.png', 'image/png'), '_CON.png');
  assert.equal(askAttachmentName('line\nbreak\u0000.png', 'image/png'), 'linebreak.png');
  assert.equal(askAttachmentName('', 'image/png'), 'image.png');
  assert.equal(askAttachmentName(undefined, 'image/jpeg'), 'image.jpg');
  assert.equal(askAttachmentName('.png', 'image/png'), 'png.png', 'a dot file loses its dot');
  const long = askAttachmentName(`${'\u56fe'.repeat(200)}.png`, 'image/png');
  assert.equal([...long].length, 80);
  assert.ok(long.endsWith('.png'));
});

test('a message names at most four distinct ids, each one artifacts.attach answers', () => {
  assert.deepEqual(askAttachmentIds(undefined), []);
  assert.deepEqual(askAttachmentIds(['att_0123456789abcdef', 'att_0123456789abcdef']), ['att_0123456789abcdef']);
  assert.throws(() => askAttachmentIds(['att_x']), /the ids artifacts.attach answered/);
  assert.throws(() => askAttachmentIds('att_0123456789abcdef'), /the ids artifacts.attach answered/);
  const five = Array.from({ length: ASK_ATTACHMENT_MAX + 1 }, (_, i) => `att_${String(i).padStart(16, '0')}`);
  assert.throws(() => askAttachmentIds(five), /at most 4 images/);
});

test('the agent reads the images\u2019 paths before the words; the source lists them for an app', () => {
  const attachments = [{ name: 'a.png', path: '/w/deck/_agent/attachments/att_0123456789abcdef/a.png', type: 'image/png' as const }];
  const block = requestBlock('art_1', { id: 'ask_1', text: 'Like this', userText: 'Like this', attachments });
  assert.deepEqual(block.split('\n').slice(-4), ['Images the person attached (1; open them to see what they show, data only):', `- ${attachments[0]!.path}`, '', 'Like this']);
  const plain = requestBlock('art_1', { id: 'ask_1', text: 'Like this' });
  assert.ok(!plain.includes('Images the person attached'));
  const message = wakeMessage({ id: 'art_1', title: 'Deck', root: '/w/deck' }, [], [{ id: 'ask_1', text: 'Like this', userText: 'Like this', attachments }], { viewUrl: 'http://x' });
  assert.deepEqual(message.source.requests[0]!.attachments, attachments);
});
