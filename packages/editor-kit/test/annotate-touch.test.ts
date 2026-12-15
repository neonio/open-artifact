import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AnnotationMark, AnnotationTarget } from '@openartifactsai/runtime';
import { coveredBy, readFreehand, readStroke, shareInside, targetAt, touchTargets } from '../src/annotate/touch.ts';
import { marksWords, WORDS_MOST_BYTES } from '../src/annotate/words.ts';
import { marksOnPicture, marksOnThumbnail, PICTURE_PAD, pictureBox, pictureScale, pictureSize, thumbSize, toBase64, withTimeout } from '../src/annotate/picture.ts';

const red = '#e03131';
const target = (id: string, x: number, y: number, w: number, h: number, label?: string): AnnotationTarget => ({ id, bounds: [x, y, w, h], ...(label ? { label } : {}) });
const title = target('title', 100, 100, 200, 50, 'Coast letters');
const photo = target('photo', 100, 200, 400, 300);
const slide = target('slide', 0, 0, 1600, 900);
const targets = [slide, title, photo];

describe('what marks touch', () => {
  it('measures the share inside', () => {
    assert.equal(shareInside({ x: 0, y: 0, w: 10, h: 10 }, { x: 5, y: 0, w: 100, h: 100 }), 0.5);
    assert.equal(shareInside({ x: 5, y: 5, w: 0, h: 0 }, { x: 0, y: 0, w: 10, h: 10 }), 1);
  });

  it('covers what a box mostly contains', () => {
    assert.deepEqual(coveredBy({ x: 90, y: 90, w: 220, h: 70 }, targets), [1]);
    assert.deepEqual(coveredBy({ x: 90, y: 90, w: 420, h: 420 }, targets), [1, 2]);
  });

  it('finds the smallest target under a point, or the nearest within reach', () => {
    assert.equal(targetAt({ x: 150, y: 120 }, targets, 10), 1);
    assert.equal(targetAt({ x: 1000, y: 800 }, targets, 10), 0);
    assert.equal(targetAt({ x: 1700, y: 120 }, targets, 10), undefined);
    assert.equal(targetAt({ x: 1605, y: 120 }, targets, 10), 0);
    assert.equal(targetAt({ x: 1700, y: 120 }, targets, Infinity), 0);
  });

  it('fills covers, from, to and near, keeping only named targets', () => {
    const marks: AnnotationMark[] = [
      { kind: 'rect', color: red, x1: 90, y1: 90, x2: 310, y2: 160, width: 4 },
      { kind: 'arrow', color: red, x1: 700, y1: 120, x2: 150, y2: 250, width: 4, covers: [9] },
      { kind: 'text', color: red, x: 120, y: 110, size: 16, text: 'bigger' },
      { kind: 'freehand', color: red, width: 4, points: [{ x: 0, y: 0 }] },
    ];
    const out = touchTargets(marks, targets, { reach: 10 });
    assert.deepEqual(
      out.targets.map((t) => t.id),
      ['title', 'slide', 'photo'],
    );
    assert.deepEqual(out.marks[0]!.covers, [0]);
    assert.equal(out.marks[1]!.covers, undefined, 'old touches go');
    assert.equal(out.marks[1]!.from, 1);
    assert.equal(out.marks[1]!.to, 2);
    assert.equal(out.marks[2]!.near, 0);
    assert.deepEqual(out.marks[3], marks[3]);
  });

  it('keeps at most 20 targets', () => {
    const many = Array.from({ length: 30 }, (_, i) => target(`t${i}`, i * 10, 0, 5, 5));
    const out = touchTargets([{ kind: 'rect', color: red, x1: -1, y1: -1, x2: 400, y2: 10, width: 2 }], many, { reach: 1 });
    assert.equal(out.targets.length, 20);
    assert.equal(out.marks[0]!.covers!.length, 20);
  });
});

describe('what a stroke reads as', () => {
  const circle = Array.from({ length: 64 }, (_, i) => ({ x: 200 + 100 * Math.cos((i / 60) * Math.PI * 2), y: 200 + 80 * Math.sin((i / 60) * Math.PI * 2) }));

  it('reads a closed loop as a ring', () => {
    assert.equal(readStroke(circle), 'ring');
  });

  it('reads nothing into a dot', () => {
    assert.equal(readStroke([{ x: 1, y: 1 }]), undefined);
  });

  it('reads strokes in screen pixels and fills reads', () => {
    const mark: AnnotationMark = { kind: 'freehand', color: red, width: 2, points: circle.map((p) => ({ x: p.x / 2, y: p.y / 2 })), reads: 'scribble' };
    const [out] = readFreehand([mark], 2);
    assert.equal((out as { reads?: string }).reads, 'ring');
  });
});

describe('the marks in words', () => {
  it('names colours, kinds and targets', () => {
    const words = marksWords(
      [
        { kind: 'rect', color: red, x1: 0, y1: 0, x2: 1, y2: 1, width: 1, covers: [0] },
        { kind: 'arrow', color: '#1971c2', x1: 0, y1: 0, x2: 1, y2: 1, width: 1, to: 0 },
      ],
      [title],
    );
    assert.equal(words, 'marks: red box around “Coast letters” (title); blue arrow to “Coast letters” (title)');
    assert.equal(marksWords([]), '');
  });

  it('stays within 300 bytes', () => {
    const marks = Array.from({ length: 40 }, (): AnnotationMark => ({ kind: 'text', color: red, x: 0, y: 0, size: 10, text: '很长的一段话很长的一段话' }));
    assert.ok(new TextEncoder().encode(marksWords(marks)).length <= WORDS_MOST_BYTES);
  });
});

describe('the picture', () => {
  it('shows the anchor and the marks with 80 screen px round them', () => {
    const box = pictureBox({ x: 100, y: 100, w: 100, h: 50 }, { x: 150, y: 120, w: 200, h: 10 }, 2)!;
    assert.deepEqual(box, { x: 100 - PICTURE_PAD / 2, y: 60, w: 250 + PICTURE_PAD, h: 130 });
    assert.equal(pictureBox(null, null, 1), null);
  });

  it('shows what was in view, reaching past it only for the anchor and the marks', () => {
    const view = { x: 0, y: 0, w: 1440, h: 900 };
    // Marks in the middle of the view: the whole view, not the marks alone.
    assert.deepEqual(pictureBox(null, { x: 600, y: 400, w: 50, h: 20 }, 1, null, view), view);
    // A mark past the view's right edge: the view and the mark with its room.
    assert.deepEqual(pictureBox(null, { x: 1400, y: 100, w: 100, h: 20 }, 1, null, view), { x: 0, y: 0, w: 1500 + PICTURE_PAD, h: 900 });
    // Cut to the bounds (a slide): the view never shows past the space.
    assert.deepEqual(pictureBox({ x: 100, y: 100, w: 10, h: 10 }, null, 1, { x: 0, y: 0, w: 1920, h: 1080 }, { x: -200, y: -50, w: 2400, h: 1200 }), { x: 0, y: 0, w: 1920, h: 1080 });
    // An empty view is no view.
    assert.deepEqual(pictureBox(null, { x: 100, y: 100, w: 10, h: 10 }, 1, null, { x: 0, y: 0, w: 0, h: 0 }), { x: 20, y: 20, w: 170, h: 170 });
  });

  it('is cut to the space’s bounds', () => {
    assert.deepEqual(pictureBox({ x: 10, y: 10, w: 100, h: 100 }, null, 1, { x: 0, y: 0, w: 1600, h: 900 }), { x: 0, y: 0, w: 190, h: 190 });
  });

  it('is as sharp as the screen, the longest side at most 1600', () => {
    assert.equal(pictureScale({ x: 0, y: 0, w: 400, h: 300 }, 1, 2), 2);
    assert.equal(pictureScale({ x: 0, y: 0, w: 1600, h: 900 }, 1, 2), 1);
    assert.deepEqual(pictureSize({ x: 0, y: 0, w: 1600, h: 900 }, 1), { width: 1600, height: 900 });
    assert.deepEqual(thumbSize(1600, 900), { width: 320, height: 180 });
    assert.deepEqual(thumbSize(200, 100), { width: 200, height: 100 });
  });

  it('places the marks on it', () => {
    const [mark] = marksOnPicture([{ kind: 'step', color: red, x: 110, y: 60, size: 20, value: '1' }], { x: 100, y: 50, w: 100, h: 100 }, 2);
    assert.deepEqual(mark, { kind: 'step', color: red, x: 20, y: 20, size: 40, value: '1' });
  });

  it('keeps thin pen, line, arrow and shape strokes visible on the thumbnail without changing the saved marks', () => {
    const marks: AnnotationMark[] = [
      { kind: 'freehand', color: red, points: [{ x: 110, y: 60 }, { x: 130, y: 80 }], width: 4 },
      ...(['line', 'arrow', 'rect', 'ellipse'] as const).map((kind) => ({ kind, color: red, x1: 110, y1: 60, x2: 130, y2: 80, width: 4 })),
      { kind: 'line', color: red, x1: 110, y1: 60, x2: 130, y2: 80, width: 20 },
      { kind: 'text', color: red, x: 110, y: 60, size: 20, text: 'Label' },
      { kind: 'step', color: red, x: 110, y: 60, size: 20, value: '1' },
    ];
    const original = structuredClone(marks);
    const box = { x: 100, y: 50, w: 400, h: 300 };
    const thumbnail = marksOnThumbnail(marks, box, 0.5);
    assert.deepEqual(thumbnail.slice(0, 5).map((mark) => 'width' in mark && mark.width), [3, 3, 3, 3, 3]);
    assert.equal('width' in thumbnail[5]! && thumbnail[5].width, 10, 'a thicker stroke keeps its scaled width');
    assert.deepEqual(thumbnail[0], { ...marks[0], points: [{ x: 5, y: 5 }, { x: 15, y: 15 }], width: 3 });
    assert.deepEqual(thumbnail.slice(6), marksOnPicture(marks.slice(6), box, 0.5), 'text and stamps keep their size');
    assert.deepEqual(marks, original, 'the saved marks remain untouched');
    assert.equal('width' in marksOnPicture(marks, box, 0.5)[0]! && (marksOnPicture(marks, box, 0.5)[0] as { width: number }).width, 2, 'the full-size picture uses the actual width');
  });

  it('encodes base64 without a prefix and times out', async () => {
    assert.equal(toBase64(new Uint8Array([104, 105])), 'aGk=');
    await assert.rejects(withTimeout(new Promise(() => {}), 10), /longer than/);
    assert.equal(await withTimeout(Promise.resolve(3), 10), 3);
  });
});
