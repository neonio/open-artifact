import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MOST_SHADER_PICTURES, isPictureValue, shapeOf, uniformNumbers } from '../src/runtime/fx/glsl.ts';
import { pictureId, pictureSize } from '../src/runtime/fx/picture.ts';

const SAMPLER_2D = 0x8b5e;
const SAMPLER_3D = 0x8b5f;

test('a sampler2D takes a picture; other samplers take nothing', () => {
  assert.deepEqual(shapeOf(SAMPLER_2D), { count: 1, send: 'picture' });
  assert.equal(shapeOf(SAMPLER_3D).send, 'none');
  assert.ok(MOST_SHADER_PICTURES >= 4);
});

test('a picture given to a number uniform is refused by name', () => {
  const picture = { picture: {} as TexImageSource, key: 'picture 1 4x4' };
  assert.ok(isPictureValue(picture));
  assert.equal(isPictureValue([1, 2, 3]), false);
  assert.throws(() => uniformNumbers('shore', picture, shapeOf(0x1406)), /uniform "shore" is given a picture/);
});

test('only canvases, bitmaps and loaded images count as pictures, and each keeps one id', () => {
  class FakeCanvas {
    width = 64;
    height = 32;
  }
  class FakeImage {
    complete = false;
    naturalWidth = 10;
    naturalHeight = 20;
  }
  const g = globalThis as Record<string, unknown>;
  const kept = { canvas: g.HTMLCanvasElement, image: g.HTMLImageElement };
  g.HTMLCanvasElement = FakeCanvas;
  g.HTMLImageElement = FakeImage;
  try {
    const canvas = new FakeCanvas();
    assert.deepEqual(pictureSize(canvas), [64, 32]);
    canvas.width = 0;
    assert.equal(pictureSize(canvas), null);
    const image = new FakeImage();
    assert.equal(pictureSize(image), null);
    image.complete = true;
    assert.deepEqual(pictureSize(image), [10, 20]);
    assert.equal(pictureSize({ width: 5, height: 5 }), null);
    assert.equal(pictureSize(7), null);
    assert.equal(pictureId(image), pictureId(image));
    assert.notEqual(pictureId(image), pictureId(canvas));
  } finally {
    g.HTMLCanvasElement = kept.canvas;
    g.HTMLImageElement = kept.image;
  }
});
