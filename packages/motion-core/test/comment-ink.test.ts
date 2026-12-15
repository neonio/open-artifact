import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeAnimationAnchor,
  decodeInk,
  describeAnimationAnchor,
  encodeAnimationAnchor,
  encodeInk,
  filmSeconds,
  inkMarks,
  inkWords,
  withInkWords,
  type CommentAnchor,
  type InkPoint,
} from '../src/index.ts';

const ring = (cx: number, cy: number, rx: number, ry: number, count = 60): InkPoint[] =>
  Array.from({ length: count + 1 }, (_, i) => ({ x: cx + rx * Math.cos((i / count) * 2 * Math.PI), y: cy + ry * Math.sin((i / count) * 2 * Math.PI) }));
const line = (a: InkPoint, b: InkPoint, count = 30): InkPoint[] =>
  Array.from({ length: count + 1 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / count, y: a.y + ((b.y - a.y) * i) / count }));

test('ink comes back from its segments close to how it was drawn', () => {
  const picture = { width: 1280, height: 720 };
  const box = { x: 0.2, y: 0.2, w: 0.4, h: 0.5 };
  // A ring drawn in picture fractions, inside the box.
  const stroke = ring(0.4, 0.45, 0.15, 0.2);
  const segments = encodeInk([stroke], box, 6, picture);
  assert.ok(segments.length >= 1 && segments.length <= 6);
  assert.ok(segments[0]!.startsWith('id'));
  assert.ok(segments.every((segment) => segment.length <= 24 && /^i[0-9a-z]+$/.test(segment)));
  const back = decodeInk(segments, box);
  assert.ok(back !== null);
  assert.equal(back.strokes.length, 1);
  const drawn = back.strokes[0]!;
  const worst = Math.max(...drawn.map((p) => Math.min(...stroke.map((q) => Math.hypot((p.x - q.x) * 1280, (p.y - q.y) * 720)))));
  assert.ok(worst < 12, `strayed ${worst}px`);
  assert.ok(Math.abs(back.picture.width - 1280) / 1280 < 0.02);
});

test('a second stroke starts its own segment and long strokes get the spare room', () => {
  const box = { x: 0, y: 0, w: 1, h: 1 };
  const segments = encodeInk([line({ x: 0.1, y: 0.1 }, { x: 0.9, y: 0.1 }), ring(0.5, 0.6, 0.3, 0.25, 120)], box, 6, { width: 1000, height: 1000 });
  assert.equal(segments.length, 6);
  assert.equal(segments.filter((segment) => segment.startsWith('is')).length, 1);
  assert.ok(segments.filter((segment) => segment.startsWith('ic')).length >= 3);
});

test('a box comment keeps its ink and the view it was made in', () => {
  const anchor: CommentAnchor = {
    kind: 'point',
    t: filmSeconds(1.5),
    x: 0.1,
    y: 0.2,
    box: { w: 0.3, h: 0.4 },
    ink: ['id0a0b0c0d0e0f12345678', 'is00000a0123', 'ic77', 'ic88', 'ic99', 'icaa'],
    view: { version: 'b', ratio: '9:16' },
  };
  const path = encodeAnimationAnchor(anchor);
  const segments = path.split(' > ');
  assert.equal(segments.length, 10);
  assert.ok(segments.includes('version-b:nth-of-type(1)'));
  assert.ok(segments.includes('ratio-9x16:nth-of-type(1)'));
  const back = decodeAnimationAnchor(path);
  assert.ok(back !== null && back.kind === 'point');
  // Two segments go to the view: four of the six ink segments fit.
  assert.deepEqual(back.ink, anchor.ink!.slice(0, 4));
  assert.deepEqual(back.view, { version: 'b', ratio: '9:16' });
});

test('a range keeps its view; a ratio with a decimal reads back', () => {
  const path = encodeAnimationAnchor({ kind: 'range', from: filmSeconds(1), to: filmSeconds(2), view: { version: null, ratio: '2.39:1' } });
  assert.ok(path.includes('ratio-2-39x1:nth-of-type(1)'));
  const back = decodeAnimationAnchor(path);
  assert.deepEqual(back, { kind: 'range', from: 1, to: 2, view: { version: null, ratio: '2.39:1' } });
  assert.equal(decodeAnimationAnchor(encodeAnimationAnchor({ kind: 'point', t: filmSeconds(1), x: 0.5, y: 0.5 }))?.view, undefined);
});

test('the agent is told the version and ratio a comment was made in', () => {
  const said = describeAnimationAnchor({ kind: 'point', t: filmSeconds(1), x: 0.5, y: 0.5, view: { version: 'b', ratio: '9:16' } }, null, [null, 'b']);
  assert.equal(said.label, '0:01 · #2 · 9:16');
  assert.match(said.detail, /, in version b of the film \(versions\/b\), in its 9:16 aspect ratio \(1080 by 1920 pixels, from "ratios" in scenes\.json\)$/);
});

test('strokes are read as marks', () => {
  assert.deepEqual(
    inkMarks([ring(300, 200, 80, 50)]).map((mark) => mark.kind),
    ['oval'],
  );
  const square = [...line({ x: 100, y: 100 }, { x: 300, y: 100 }), ...line({ x: 300, y: 100 }, { x: 300, y: 300 }), ...line({ x: 300, y: 300 }, { x: 100, y: 300 }), ...line({ x: 100, y: 300 }, { x: 100, y: 102 })];
  assert.deepEqual(inkMarks([square]).map((mark) => mark.kind), ['rectangle']);
  const crossed = inkMarks([ring(50, 50, 20, 20), line({ x: 100, y: 100 }, { x: 300, y: 300 }), line({ x: 300, y: 100 }, { x: 100, y: 300 })]);
  assert.deepEqual(crossed.map((mark) => mark.kind), ['oval', 'cross-out']);
  // A flat line, then a short tick at its end: an arrow with an added head.
  const headed = inkMarks([ring(50, 50, 20, 20), line({ x: 100, y: 400 }, { x: 400, y: 400 }), line({ x: 380, y: 385 }, { x: 400, y: 400 }, 6)]);
  assert.equal(headed[1]?.kind, 'arrow');
  assert.ok(headed[1]?.kind === 'arrow' && headed[1].headed === true && headed[1].added === true);
});

test('a first stroke dragged out on a slant is a line from where it began', () => {
  const [mark] = inkMarks([line({ x: 100, y: 100 }, { x: 400, y: 300 })]);
  assert.ok(mark !== undefined && mark.kind === 'line' && 'drag' in mark);
});

test('the words name each mark and where it is', () => {
  const marks = inkMarks([ring(640, 360, 100, 60)]);
  assert.equal(inkWords(marks, { width: 1280, height: 720 }), 'drawing: oval at 50% across, 50% down');
  const many = inkMarks(Array.from({ length: 8 }, (_, i) => ring(100 + i * 150, 300, 40, 30)));
  assert.match(inkWords(many, { width: 1280, height: 720 }), /; \+2 more$/);
  assert.equal(withInkWords('at 1 s, the point', 'drawing: oval at 50% across, 50% down', 512), 'drawing: oval at 50% across, 50% down; at 1 s, the point');
  assert.equal(withInkWords('x'.repeat(500), 'drawing: oval at 50% across, 50% down; sketch at 1% across, 1% down', 512), 'x'.repeat(500));
});
