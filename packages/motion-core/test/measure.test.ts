import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  type Gray,
  type Rgb,
  type ScreenLook,
  changeMap,
  compareLooks,
  createTimeline,
  findBoxes,
  findLines,
  guessDensity,
  pointerAt,
  regions,
  rgbImage,
  simplifyPath,
  stitchScroll,
  verticalShift,
  writeLabel,
  writeReport,
} from '@openartifactsai/motion-core/measure';

function gray(w: number, h: number, at: (x: number, y: number) => number): Gray {
  const px = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px[y * w + x] = at(x, y);
  return { w, h, px };
}

/** A small arrow, dark with a light edge, its tip at its top left. */
function arrowAt(x: number, y: number, px: number, py: number): number | null {
  const r = py - y;
  const c = px - x;
  if (r < 0 || r > 17 || c < 0) return null;
  const edge = Math.floor(r * 0.6);
  if (c < edge) return 20;
  if (c === edge) return 250;
  return null;
}

function fillRect(img: Rgb, x0: number, y0: number, w: number, h: number, color: readonly [number, number, number], radius = 0): void {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const cx = Math.min(Math.max(x, x0 + radius), x0 + w - 1 - radius);
      const cy = Math.min(Math.max(y, y0 + radius), y0 + h - 1 - radius);
      if (Math.hypot(x - cx, y - cy) > radius) continue;
      img.px.set(color, (y * img.w + x) * 3);
    }
  }
}

describe('changes between frames', () => {
  it('finds the region that changed', () => {
    const a = gray(160, 100, () => 230);
    const b = gray(160, 100, (x, y) => (x >= 40 && x < 80 && y >= 30 && y < 50 ? 40 : 230));
    const found = regions(changeMap(a, b));
    assert.equal(found.length, 1);
    assert.deepEqual(found[0]?.box, [40, 24, 40, 32]);
  });

  it('tells a scroll by how far the content moved', () => {
    const stripes = (shift: number): Gray => gray(200, 160, (x, y) => ((((y + shift) * 7) % 23) < 5 ? 30 : 220 - ((y + shift) % 11) * 3));
    assert.equal(verticalShift(stripes(0), stripes(12), [0, 0, 200, 160], 80), -12);
    assert.equal(verticalShift(stripes(0), stripes(0), [0, 0, 200, 160], 80), null);
  });

  it('stitches a scroll into one tall picture of all that passed', () => {
    const tall = rgbImage(60, 300);
    for (let y = 0; y < 300; y++) for (let x = 0; x < 60; x++) tall.px.set([(y * 37) % 256, (y * 11) % 256, x * 4], (y * 60 + x) * 3);
    const view = (top: number): Rgb => ({ w: 60, h: 100, px: tall.px.slice(top * 60 * 3, (top + 100) * 60 * 3) });
    const done = stitchScroll([view(0), view(10), view(25), view(25)]);
    assert.equal(done?.img.h, 125);
    assert.equal(done?.startRow, 0);
  });
});

describe('the pointer and the timeline', () => {
  it('drops the points of a path that lie on a straight line', () => {
    const path = simplifyPath(
      [
        [0, 0, 0],
        [1, 10, 10],
        [2, 20, 20],
        [3, 20, 40],
      ],
      1,
    );
    assert.deepEqual(path, [
      [0, 0, 0],
      [2, 20, 20],
      [3, 20, 40],
    ]);
    assert.deepEqual(pointerAt(path, 1), [10, 10]);
    assert.equal(pointerAt(path, 5), null);
  });

  it('follows a moving pointer, then reads a change made while it rests as one after a click', () => {
    const w = 320;
    const h = 200;
    const tl = createTimeline({ w, h, step: 0.1, pointerMax: 40 });
    const at = (i: number): [number, number] => (i <= 10 ? [40 + i * 16, 40 + i * 8] : [200, 120]);
    for (let i = 0; i <= 24; i++) {
      const [px, py] = at(i);
      tl.feed(
        i / 10,
        gray(w, h, (x, y) => {
          const p = arrowAt(px, py, x, y);
          if (p !== null) return p;
          if (i >= 15 && x >= 100 && x < 180 && y >= 150 && y < 180) return 60;
          return x < 30 ? 200 : 240;
        }),
      );
    }
    const found = tl.finish();
    assert.equal(found.pointer.shapes.length, 1);
    assert.equal(found.pointer.shapes[0]?.kind, 'arrow');
    const last = found.pointer.path[found.pointer.path.length - 1];
    assert.ok(last && Math.abs(last[1] - 200) <= 2 && Math.abs(last[2] - 120) <= 2, `ends at ${last?.join(',')}`);
    const cut = found.events.find((e) => e.t0 >= 1.3);
    assert.ok(cut, 'the box appearing is an event');
    assert.equal(cut.kind, 'cut');
    assert.equal(cut.pointer?.still, true);
    assert.ok(cut.box[0] <= 100 && cut.box[0] + cut.box[2] >= 180 && cut.box[1] <= 150 && cut.box[1] + cut.box[3] >= 180);
    assert.equal(found.states.length, 2);
    assert.equal(found.states[1]?.big, false);
    assert.equal(found.states[1]?.like?.n, 1);

    const report = writeReport(
      { name: 'clip.mov', w, h, fps: 10, duration: 2.5, from: 0, to: 2.5, step: 0.1, density: 1, work: 1, sound: false, read: false },
      found,
      new Map(),
      [],
    );
    assert.match(report, /^POINTER arrow /m);
    assert.match(report, /^POINTER PATH /m);
    assert.match(report, /^1\.4(-1\.5)? cut 9\d,1\d\d,\d+,\d+, pointer at rest at (199|200),(119|120)$/m);
    assert.match(report, /^PART 2, 1\.4 to 2\.4 s \(screen-02\.jpg\), as screen 1 but for /m);
  });
});

describe('what a screen holds', () => {
  it('finds a filled box with its color and corner radius', () => {
    const img = rgbImage(300, 200);
    fillRect(img, 40, 50, 160, 60, [59, 78, 240], 12);
    const boxes = findBoxes(img, [255, 255, 255]);
    assert.equal(boxes.length, 1);
    const box = boxes[0];
    assert.deepEqual(box?.box, [40, 50, 160, 60]);
    assert.deepEqual(box?.fill?.map(Math.round), [59, 78, 240]);
    assert.ok(box && Math.abs(box.radius - 12) <= 3, `radius ${box?.radius}`);
  });

  it('finds a line of words, but not the box around it', () => {
    const img = rgbImage(400, 160);
    fillRect(img, 20, 20, 360, 120, [210, 210, 214], 6);
    fillRect(img, 22, 22, 356, 116, [255, 255, 255], 5);
    writeLabel(img, 'shelf42', 60, 60, 3, [30, 30, 30]);
    const lines = findLines(img);
    assert.equal(lines.length, 1);
    const [x, y, w, h] = lines[0]?.box ?? [0, 0, 0, 0];
    assert.ok(Math.abs(x - 60) <= 1 && Math.abs(y - 60) <= 1 && w >= 120 && w <= 130 && Math.abs(h - 21) <= 1, `line at ${x},${y},${w},${h}`);
  });

  it('takes twice-sized recordings with large words as two pixels to one', () => {
    assert.equal(guessDensity(1440, 900, [14, 14, 20]), 1);
    assert.equal(guessDensity(2880, 1800, [28, 28, 30, 40]), 2);
    assert.equal(guessDensity(2560, 1440, [14, 15, 15]), 1);
  });
});

describe('comparing a still with the recording', () => {
  const look = (dx: number): ScreenLook => ({
    ground: [255, 255, 255],
    boxes: [{ box: [100, 40, 200, 48], fill: [59, 78, 240], border: null, radius: 8 }],
    lines: [{ box: [120 + dx, 56, 80, 14], size: 15, bold: true, color: [20, 20, 20], words: 'Save' }],
  });

  it('says nothing is off when it all sits within 2 px', () => {
    assert.deepEqual(compareLooks(look(0), look(1)), ['1 of 1 lines and 1 of 1 boxes sit within 2 px of the recording.']);
  });

  it('says how far a line sits off', () => {
    const said = compareLooks(look(0), look(5));
    assert.equal(said[0], '0 of 1 lines and 1 of 1 boxes sit within 2 px of the recording.');
    assert.equal(said[1], 'line 120,56,80,14 "Save": in the still at 125,56,80,14, 5 px right');
  });
});
