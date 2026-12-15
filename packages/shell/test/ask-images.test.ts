/**
 * Images added to a message of the Ask pane (#160): which files the box takes, what it says of the others, when a
 * paste is the words rather than its pictures, when the message cannot go yet, and how the log names them.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ASK_ATTACHMENT_BYTES, ASK_ATTACHMENT_MAX } from '@openartifactsai/protocol';
import { ASK_IMAGE_SIZE_TEXT, askImagesHold, pasteHasWords, pickAskImages } from '../src/shell/ask-images.ts';
import { appendSent, parseSent, sentAfterRequests } from '../src/shell/model.ts';

const file = (name: string, type = 'image/png', size = 1000) => ({ name, type, size });

test('the box takes images of the kept types, as many as it has room for', () => {
  const four = ['a.png', 'b.jpg', 'c.gif', 'd.webp'].map((name, at) => file(name, ['image/png', 'image/jpeg', 'image/gif', 'image/webp'][at]));
  assert.deepEqual(pickAskImages(four, 0), { take: four, problem: null });
  assert.deepEqual(pickAskImages(four, 1), { take: four.slice(0, 3), problem: { key: 'askImagesTooMany', vars: { count: ASK_ATTACHMENT_MAX } } }, 'the first that fit go in');
  assert.deepEqual(pickAskImages([file('e.png')], ASK_ATTACHMENT_MAX).take, [], 'a full box takes none');
});

test('a file that is not an image of a kept type, or too large, stays out and is named', () => {
  const svg = file('logo.svg', 'image/svg+xml');
  const pdf = file('brief.pdf', 'application/pdf');
  const png = file('shot.png');
  assert.deepEqual(pickAskImages([svg, png], 0), { take: [png], problem: { key: 'askImagesOnly' } }, 'an SVG is not taken: the others are');
  assert.deepEqual(pickAskImages([pdf], 0), { take: [], problem: { key: 'askImagesOnly' } });
  const huge = file('huge.png', 'image/png', ASK_ATTACHMENT_BYTES + 1);
  assert.deepEqual(pickAskImages([huge, png], 0), { take: [png], problem: { key: 'askImageTooLarge', vars: { name: 'huge.png', size: ASK_IMAGE_SIZE_TEXT } } });
  assert.equal(ASK_IMAGE_SIZE_TEXT, '20 MB');
  assert.deepEqual(pickAskImages([file('edge.png', 'image/png', ASK_ATTACHMENT_BYTES)], 0).problem, null, 'exactly the limit is taken');
});

test('a paste is its words when its text is more than the names of its files', () => {
  const paste = (text: string, names: string[]) => ({ files: names.map((name) => ({ name })), getData: (type: string) => (type === 'text/plain' ? text : '') });
  assert.equal(pasteHasWords(paste('', ['image.png'])), false, 'a screenshot pasted alone is its picture');
  assert.equal(pasteHasWords(paste('/Users/me/Desktop/shot.png', ['shot.png'])), false, 'a file copied in a file manager: its path is its name');
  assert.equal(pasteHasWords(paste('Revenue\t120\nCost\t80', ['image.png'])), true, 'cells copied with a picture of them are the words');
});

test('a message with images waits until each one is kept, and needs words', () => {
  assert.equal(askImagesHold([], ''), null, 'no images: the words alone decide');
  assert.equal(askImagesHold([{ attachment: 'att_0123456789abcdef' }, {}], 'Like this'), 'askImageLoading');
  assert.equal(askImagesHold([{ attachment: 'att_0123456789abcdef' }], '  '), 'askImagesNeedWords');
  assert.equal(askImagesHold([{ attachment: 'att_0123456789abcdef' }], 'Like this'), null);
});

test('the log names the images sent with a message, whichever says first that it went', () => {
  const host = [{ text: 'Use these', at: '2026-12-15T10:00:00.000Z', delivery: 'inbox' as const, id: 'ask_1' }];
  // The host's word came first (it says where a request stands before the send answers): the names join it.
  const named = appendSent(host, { ...host[0]!, delivery: 'delivered', images: ['a.png', 'b.gif'] });
  assert.deepEqual(named.map((m) => [m.delivery, m.images]), [['inbox', ['a.png', 'b.gif']]]);
  assert.equal(appendSent(named, { ...host[0]!, images: ['a.png'] }), named, 'named once');
  // Where it stands, said again, keeps them; a message another tab sent comes with the names the host keeps.
  const later = sentAfterRequests(named, [{ id: 'ask_1', state: 'done' }, { id: 'ask_2', state: 'waiting', kind: 'request', at: '2026-12-15T10:01:00.000Z', text: 'And this', images: ['c.webp'] }]);
  assert.deepEqual(later.map((m) => [m.id, m.settled, m.images]), [['ask_1', 'done', ['a.png', 'b.gif']], ['ask_2', undefined, ['c.webp']]]);
  assert.deepEqual(parseSent(JSON.stringify(later)).map((m) => m.images), [['a.png', 'b.gif'], ['c.webp']], 'kept across a reload');
});
