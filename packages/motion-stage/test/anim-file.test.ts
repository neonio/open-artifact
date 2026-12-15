import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ANIMATION_BUDGET, readAnimationFile, RefusedAnimation } from '../src/runtime/anim/prepare.ts';
import type { AnimationData } from '../src/runtime/anim/prepare.ts';
import { namesAnimFile } from '../src/runtime/anim/names.ts';
import { swapAnimationColors } from '../src/runtime/anim/swap.ts';
import type { SwapTarget } from '../src/runtime/anim/swap.ts';

const transform = { o: { a: 0, k: 100 }, p: { a: 0, k: [0, 0] } };
const fill = (color: number[], opacity: unknown = { a: 0, k: 100 }) => ({ ty: 'fl', c: { a: 0, k: color }, o: opacity });
const shapeLayer = (shapes: unknown[], extra: Record<string, unknown> = {}) => ({ ty: 4, ind: 1, ks: transform, shapes, ...extra });
const file = (layers: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ v: '5.9.0', fr: 30, ip: 0, op: 60, w: 200, h: 100, layers, ...extra });

const refusal = (text: string): string => {
  try {
    readAnimationFile(text);
  } catch (error) {
    assert.ok(error instanceof RefusedAnimation);
    return error.message;
  }
  return 'played';
};

test('an animation file gives its size, rate and length in frames', () => {
  const read = readAnimationFile(file([shapeLayer([fill([1, 0, 0, 1])])]));
  assert.deepEqual([read.width, read.height, read.fps, read.frames, read.mattes, read.leftOut], [200, 100, 30, 60, 0, []]);
});

test('a file that is not an animation, or whose sizes are out of range, is refused with the reason', () => {
  assert.equal(refusal('{'), 'it is not JSON');
  assert.equal(refusal('{"w": 10}'), 'it is not an animation file (no layers)');
  assert.equal(refusal(file([], { w: 0 })), 'its "w" is missing or out of range');
  assert.equal(refusal(file([], { op: 0 })), 'its "op" is missing or out of range');
  assert.equal(refusal(file([{ ty: 4 }])), 'a layer is not a layer');
  assert.equal(refusal(file([{ ty: 0, ind: 1, ks: transform, refId: 'gone' }])), 'a composition is missing');
});

test('layers that follow each other in a circle are refused', () => {
  const layers = [shapeLayer([], { ind: 1, parent: 2 }), shapeLayer([], { ind: 2, parent: 1 })];
  assert.equal(refusal(file(layers)), 'its layers follow each other in a circle');
});

test('pictures, sound, expressions and effects are named as left out; their layers stay in place, empty', () => {
  const layers = [
    { ty: 2, ind: 1, refId: 'img', ks: transform, ip: 0, op: 60 },
    { ty: 6, ind: 2, ks: transform },
    shapeLayer([fill([0, 0, 0, 1])], { ind: 3, parent: 1, ef: [{ ty: 0, en: 1 }], ks: { ...transform, r: { a: 0, k: 0, x: 'wiggle(1,2)' } } }),
  ];
  const read = readAnimationFile(file(layers, { assets: [{ id: 'img', p: 'img.png' }] }));
  assert.deepEqual(new Set(read.leftOut), new Set(['pictures', 'sound', 'expressions', 'effects']));
  const kept = read.data['layers'] as Record<string, unknown>[];
  assert.deepEqual(kept[0], { ty: 3, ind: 1, ks: transform, ip: 0, op: 60, ddd: 0 });
  assert.equal(kept[2]?.['ef'], undefined);
  assert.deepEqual(read.data['assets'], []);
});

test('text whose letters are not shapes is left out, and kept when the file carries them', () => {
  const text = { ty: 5, ind: 1, ks: transform, t: { d: { k: [{ s: { t: 'Hi' } }] } } };
  assert.deepEqual(readAnimationFile(file([text])).leftOut, ['text whose letters are not in the file as shapes']);
  const withLetters = readAnimationFile(file([text], { chars: [{ ch: 'H', data: { shapes: [] } }], fonts: { list: [{ fName: 'A', fFamily: 'A', fStyle: 'Regular', ascent: 70, fPath: 'https://x' }] } }));
  assert.deepEqual(withLetters.leftOut, []);
  assert.deepEqual(withLetters.data['fonts'], { list: [{ fName: 'A', fFamily: 'A', fStyle: 'Regular', ascent: 70 }] });
});

test('a repeater multiplies what it repeats, so a file past the budget is refused', () => {
  const path = { ty: 'sh', ks: { a: 0, k: { v: [[0, 0], [1, 0], [1, 1]], i: [], o: [] } } };
  const repeated = shapeLayer([{ ty: 'rp', c: { a: 0, k: ANIMATION_BUDGET.cost } }, path]);
  assert.equal(refusal(file([repeated])), 'it has too many points to draw');
});

test('a composition counts every time it is placed', () => {
  const inner = { id: 'c', layers: [shapeLayer([])] };
  const placed = Array.from({ length: 3 }, (_, i) => ({ ty: 0, ind: i + 1, ks: transform, refId: 'c', tt: 1 }));
  const read = readAnimationFile(file(placed, { assets: [inner] }));
  assert.equal(read.mattes, 3);
});

test('only code that names animFile asks for the player', () => {
  assert.equal(namesAnimFile(['const a = kit.animFile("a.json")']), true);
  assert.equal(namesAnimFile(['kit.video("a.mp4")', 'const animFiles = 1']), false);
});

const target = (r: number, g: number, b: number, a: number, css = 'x'): SwapTarget => ({ rgba: [r, g, b, a], css });

test('swap repaints a fill, and its own colors in an older file’s 0..255 scale', () => {
  const data = readAnimationFile(file([shapeLayer([fill([1, 0, 0, 1])])])).data;
  const outcome = swapAnimationColors(data, new Map([['#ff0000', target(0, 0, 1, 1)]]));
  assert.deepEqual([...outcome.found], ['#ff0000']);
  assert.deepEqual(JSON.parse(JSON.stringify(data)).layers[0].shapes[0].c.k, [0, 0, 1, 1]);

  const old: AnimationData = JSON.parse(file([shapeLayer([fill([255, 0, 0, 255])])], { v: '4.1.0' }));
  swapAnimationColors(old, new Map([['#ff0000', target(0, 1, 0, 1)]]));
  assert.deepEqual(JSON.parse(JSON.stringify(old)).layers[0].shapes[0].c.k, [0, 255, 0, 255]);
});

test('"none" hides a fill through its opacity; a solid layer takes the CSS color', () => {
  const data: AnimationData = JSON.parse(file([shapeLayer([fill([1, 0, 0, 1], { a: 0, k: 80 })]), { ty: 1, ind: 2, ks: transform, sc: '#00FF00' }]));
  swapAnimationColors(
    data,
    new Map([
      ['#ff0000', target(1, 0, 0, 0)],
      ['#00ff00', target(0, 0, 1, 1, 'rgba(0, 0, 255, 1)')],
    ]),
  );
  const layers = JSON.parse(JSON.stringify(data)).layers;
  assert.deepEqual(layers[0].shapes[0].o, { a: 0, k: 0 });
  assert.equal(layers[1].sc, 'rgba(0, 0, 255, 1)');
});

test('a fill whose keys swap to different alphas takes an opacity that follows them', () => {
  const keyed = { a: 1, k: [{ t: 0, s: [1, 0, 0, 1] }, { t: 10, s: [0, 0, 1, 1] }] };
  const data: AnimationData = JSON.parse(file([shapeLayer([{ ty: 'fl', c: keyed, o: { a: 0, k: 100 } }])]));
  swapAnimationColors(data, new Map([['#ff0000', target(1, 0, 0, 0.5)]]));
  const opacity = JSON.parse(JSON.stringify(data)).layers[0].shapes[0].o;
  assert.deepEqual(opacity.k.map((key: { s: number[] }) => key.s), [[50], [100]]);
});

test('a see-through color that the shape cannot take is kept, and said', () => {
  const keyed = { a: 1, k: [{ t: 0, s: [1, 0, 0, 1] }, { t: 10, s: [0, 0, 1, 1] }] };
  const fading = { a: 1, k: [{ t: 0, s: [100] }, { t: 10, s: [0] }] };
  const data: AnimationData = JSON.parse(file([shapeLayer([{ ty: 'fl', c: keyed, o: fading }])]));
  const outcome = swapAnimationColors(data, new Map([['#ff0000', target(0, 1, 0, 0.5)]]));
  assert.deepEqual([...outcome.kept], ['#ff0000']);
});
