/**
 * The picture a copy puts on the clipboard: which picture it is (a lone
 * picture or the whole copy), what the copy carries, how the picture is
 * framed and cut from its file, and how long it may take to land.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ArrowElement, BoardElement, ContainerElement, ImageElement, ShapeElement, StickerElement, StrokeElement, TextElement } from '@openartifactsai/whiteboard-core';
import { COPY_PICTURE_MAX_PX, COPY_PICTURE_PADDING, EXPORT_MAX_PX, copiedItemsFrame, pictureCopyArea } from '../src/export/frame.ts';
import { copiedPictureAlt, copiedPictureHtml, copyWithPicture, itemsPictureHasPaper, lonePicture, mostlyDrawn, pictureCopyWindowMs } from '../src/lib/copy-picture.ts';

const DRAWING = 'data:image/svg+xml;base64,PHN2Zy8+';
const photo = (id: string, extra: Partial<ImageElement> = {}): ImageElement => ({ type: 'image', id, x: 0, y: 0, w: 212, h: 162, src: '_blob/' + 'a'.repeat(32), ...extra });
const sticker = (id: string): StickerElement => ({ type: 'sticker', id, x: 10, y: 10, w: 40, h: 40, glyph: 'star' });
const shape = (id: string, text = ''): ShapeElement => ({ type: 'shape', id, kind: 'rect', x: 300, y: 0, w: 100, h: 60, color: 'yellow', text });
const words = (id: string, groups?: string[]): TextElement => ({ type: 'text', id, x: 0, y: 200, text: 'Label', size: 'body', color: 'ink', ...(groups ? { groups } : {}) });
const arrow = (id: string, groups?: string[]): ArrowElement => ({ type: 'arrow', id, from: [0, 0], to: [100, 0], head: 'end', dash: false, color: 'ink', ...(groups ? { groups } : {}) });
const stroke = (id: string): StrokeElement => ({ type: 'stroke', id, x: 0, y: 0, points: [0, 0, 10, 10], color: 'ink', width: 2 });
const section = (id: string): ContainerElement => ({ type: 'container', id, x: 0, y: 0, w: 400, h: 300, color: 'yellow', text: 'Plan' });
const picked = (...ids: string[]): Set<string> => new Set(ids);

describe('the lone picture of a copy', () => {
  it('is the one picture copied, stickers on it riding along when they were not picked', () => {
    const image = photo('p');
    assert.equal(lonePicture([image], picked('p')), image);
    assert.equal(lonePicture([image, sticker('s')], picked('p')), image);
    assert.equal(lonePicture([image, sticker('s')], picked('p', 's')), undefined, 'a sticker picked too is part of the copy');
    assert.equal(lonePicture([image, photo('q')], picked('p', 'q')), undefined);
    assert.equal(lonePicture([image, shape('a')], picked('p', 'a')), undefined);
  });

  it('takes along, for a drawing, texts in its group and arrows in its group or not picked', () => {
    const drawing = photo('d', { src: DRAWING, groups: ['g'] });
    assert.equal(lonePicture([drawing, words('t', ['g']), arrow('a')], picked('d')), drawing);
    assert.equal(lonePicture([drawing, arrow('a', ['g'])], picked('d', 'a')), drawing);
    assert.equal(lonePicture([drawing, arrow('a')], picked('d', 'a')), undefined, 'an arrow picked on its own is more than the drawing');
    assert.equal(lonePicture([drawing, words('t')], picked('d')), undefined, 'a text outside its groups is more than the drawing');
    assert.equal(lonePicture([photo('p'), words('t')], picked('p')), undefined, 'a photo takes no text along');
  });
});

describe('what a copy carries', () => {
  it('draws a lone picture as its file, without the words beside it', () => {
    const image = photo('p');
    const copy = copyWithPicture([image, sticker('s')], picked('p'), false);
    assert.deepEqual(copy.picture, { kind: 'image', image });
    assert.deepEqual(copy.items.map((item) => item.id), ['p', 's']);
    assert.equal(copy.keepsWords, false);
    assert.equal(copy.alone, false);
  });

  it('copies a cropped picture kept in the board without its stickers, and lets its picture stand for it', () => {
    const kept = photo('p', { src: 'data:image/png;base64,iVBORw0KGgo=', crop: { zoom: 2, x: 0.5, y: 0.5 } });
    const copy = copyWithPicture([kept, sticker('s')], picked('p'), false);
    assert.deepEqual(copy.items.map((item) => item.id), ['p']);
    assert.equal(copy.alone, true);
    assert.deepEqual(copy.picture, { kind: 'image', image: kept });
    const uploaded = photo('u', { crop: { zoom: 2, x: 0.5, y: 0.5 } });
    assert.equal(copyWithPicture([uploaded, sticker('s')], picked('u'), false).items.length, 2, 'an uploaded crop keeps its stickers');
  });

  it('leaves out the picture of a cropped video kept in the board, and of a cut that takes more than the picture', () => {
    const crop = { zoom: 2, x: 0.5, y: 0.5 };
    const video = photo('v', { src: 'data:image/png;base64,iVBORw0KGgo=', crop, video: '_blob/' + 'b'.repeat(32) });
    assert.equal(copyWithPicture([video], picked('v'), false).picture, undefined);
    const kept = photo('p', { src: 'data:image/png;base64,iVBORw0KGgo=', crop });
    const cut = copyWithPicture([kept, sticker('s')], picked('p'), true);
    assert.equal(cut.picture, undefined);
    assert.deepEqual(cut.items.map((item) => item.id), ['p', 's'], 'a cut takes its stickers');
    assert.equal(copyWithPicture([kept], picked('p'), true).alone, true);
    assert.equal(copyWithPicture([photo('u', { video: '_blob/' + 'b'.repeat(32) })], picked('u'), false).picture?.kind, 'image', 'an uploaded video has its poster drawn');
  });

  it('draws a mostly drawn copy whole, keeping the words beside it', () => {
    const items: BoardElement[] = [shape('a', 'Start'), shape('b', 'End'), arrow('x')];
    const copy = copyWithPicture(items, picked('a', 'b', 'x'), false);
    assert.equal(copy.picture?.kind, 'items');
    assert.equal(copy.keepsWords, true);
    assert.equal(copy.alone, false);
    assert.equal(copyWithPicture([shape('a', 'Start'), shape('b', 'End')], picked('a', 'b'), false).picture, undefined, 'shapes with words are words');
  });

  it('lets a whole picture stand for its items when a cropped picture kept in the board is among them, but draws none for such a cut', () => {
    const kept = photo('p', { src: 'data:image/png;base64,iVBORw0KGgo=', crop: { zoom: 2, x: 0.5, y: 0.5 } });
    const items: BoardElement[] = [kept, shape('a', 'Note')];
    assert.equal(copyWithPicture(items, picked('p', 'a'), false).alone, true);
    assert.equal(copyWithPicture(items, picked('p', 'a'), true).picture, undefined);
  });

  it('calls a copy mostly drawn for arrows, pictures, strokes, empty shapes or stickers alone', () => {
    assert.equal(mostlyDrawn([stroke('s'), shape('a', 'Hi')]), true);
    assert.equal(mostlyDrawn([shape('a', '  ')]), true);
    assert.equal(mostlyDrawn([sticker('s'), sticker('t')]), true);
    assert.equal(mostlyDrawn([sticker('s'), shape('a', 'Hi')]), false);
    assert.equal(mostlyDrawn([words('t')]), false);
  });
});

describe('the picture of a copy', () => {
  it('goes on paper when the copy has words or more than shapes and stickers', () => {
    assert.equal(itemsPictureHasPaper([shape('a'), sticker('s')], ''), false);
    assert.equal(itemsPictureHasPaper([shape('a', 'Hi')], 'Hi'), true);
    assert.equal(itemsPictureHasPaper([shape('a'), arrow('x')], ''), true);
  });

  it('describes a lone picture by its alt and the copy\u2019s words', () => {
    assert.equal(copiedPictureAlt({ kind: 'image', image: photo('p', { alt: 'A chart' }) }, 'Q3'), 'A chart\nQ3');
    assert.equal(copiedPictureAlt({ kind: 'image', image: photo('p') }, ''), '');
    assert.equal(copiedPictureAlt({ kind: 'items', elements: [] }, 'Start\nEnd'), 'Start\nEnd');
  });

  it('writes an <img> that carries the given attributes and escapes its alt', () => {
    assert.equal(copiedPictureHtml('data-open-artifacts-copy="k1"', 'Say "hi" <now>', 'image/png', 'AAAA'),
      '<img data-open-artifacts-copy="k1" alt="Say &quot;hi&quot; &lt;now&gt;" src="data:image/png;base64,AAAA">');
  });

  it('may land late while the page has the focus, unless it goes beside the words', () => {
    assert.equal(pictureCopyWindowMs(true, false), Number.POSITIVE_INFINITY);
    assert.equal(pictureCopyWindowMs(true, true), 4000);
    assert.equal(pictureCopyWindowMs(false, false), 2000);
    assert.equal(pictureCopyWindowMs(false, true), 2000);
  });
});

describe('framing a copy\u2019s picture', () => {
  it('frames the items tightly, without a title bar, at up to twice their size', () => {
    const frame = copiedItemsFrame([shape('a')]);
    assert.ok(frame);
    assert.deepEqual(frame.board, { x: 300 - COPY_PICTURE_PADDING, y: -COPY_PICTURE_PADDING, w: 100 + 2 * COPY_PICTURE_PADDING, h: 60 + 2 * COPY_PICTURE_PADDING });
    assert.equal(frame.titleBar, 0);
    assert.equal(frame.scale, 2);
    assert.equal(frame.width, (100 + 2 * COPY_PICTURE_PADDING) * 2);
  });

  it('gives a section or a sticker the export\u2019s margin, and keeps big copies within the longest edge', () => {
    const roomy = copiedItemsFrame([section('c')]);
    assert.equal(roomy?.board.x, -64);
    const wide = copiedItemsFrame([{ ...shape('a'), x: 0, w: 4000 }]);
    assert.ok(wide && Math.max(wide.width, wide.height) <= COPY_PICTURE_MAX_PX);
    assert.equal(copiedItemsFrame([]), undefined);
  });

  it('cuts a photo\u2019s crop from its file at the file\u2019s resolution, the whole file when uncropped', () => {
    const whole = pictureCopyArea(photo('p'), { w: 800, h: 600 });
    assert.deepEqual(whole, { source: { x: 0, y: 0, w: 800, h: 600 }, width: 800, height: 600 });
    const cropped = pictureCopyArea(photo('p', { w: 412, h: 312, crop: { zoom: 2, x: 0.5, y: 0.5 } }), { w: 800, h: 600 });
    assert.equal(Math.round(cropped.source.w), 400);
    assert.equal(cropped.width, 400);
    assert.equal(cropped.height, 300);
  });

  it('draws a drawing at twice its size and keeps any copy within the export\u2019s longest edge', () => {
    assert.deepEqual(pictureCopyArea(photo('d', { src: DRAWING, w: 150, h: 100 }), { w: 0, h: 0 }), { source: { x: 0, y: 0, w: 0, h: 0 }, width: 300, height: 200 });
    const huge = pictureCopyArea(photo('p'), { w: 9000, h: 3000 });
    assert.equal(huge.width, EXPORT_MAX_PX);
    assert.equal(huge.height, Math.round(3000 * (EXPORT_MAX_PX / 9000)));
  });
});
