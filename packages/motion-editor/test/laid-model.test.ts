import { describe, it, test } from 'node:test';
import assert from 'node:assert/strict';
import { playSeconds, type ClipSoundUse, type LaidItem, type LaidPart, type LaidRecord } from '@openartifactsai/motion-core';
import {
  MOST_WAVE_BARS,
  barKeyOf,
  centredBox,
  coverCrop,
  laidInkValue,
  laidRowPlace,
  laidTiles,
  oneColour,
  plainBar,
  clipSoundRow,
  detachedAndMoved,
  keyedItem,
  decodeWave,
  draggedItem,
  fitBox,
  latestEachFrame,
  moveBox,
  laidDisplayName,
  resizeFrom,
  rowTracks,
  newShapeInk,
  shapeItem,
  layInTurn,
  waveBarCount,
  waveBars,
  wavePath,
} from '../src/laid/model.ts';

const parts: LaidPart[] = [
  { key: 'intro', start: 0, dur: 4, label: 'Intro' },
  { key: 'outro', start: 4, dur: 3, label: 'Outro' },
];

const rect: LaidItem = { id: 'a1', kind: 'shape', shape: 'rect', scene: 'intro', at: 1, dur: 2, box: { x: 0.2, y: 0.2, w: 0.4, h: 0.3 } };
const clip: LaidItem = { id: 'v1', kind: 'video', asset: 'clip', scene: 'intro', at: 1, dur: 2, from: 0.5, level: 1 };

describe('laid boxes on the picture', () => {
  test('a corner drag keeps the opposite corner', () => {
    const box = { x: 0.2, y: 0.2, w: 0.4, h: 0.4 };
    assert.deepEqual(resizeFrom(box, 'se', 0.1, 0.05), { x: 0.2, y: 0.2, w: 0.5, h: 0.45 });
    const nw = resizeFrom(box, 'nw', 0.1, 0.1);
    assert.ok(Math.abs(nw.x - 0.3) < 1e-9 && Math.abs(nw.x + nw.w - 0.6) < 1e-9);
    assert.ok(Math.abs(nw.y - 0.3) < 1e-9 && Math.abs(nw.y + nw.h - 0.6) < 1e-9);
  });

  test('a box never gets thinner than 2% of the picture', () => {
    const box = resizeFrom({ x: 0.2, y: 0.2, w: 0.1, h: 0.1 }, 'ne', -0.5, 0.5);
    assert.equal(box.w, 0.02);
    assert.equal(box.h, 0.02);
    assert.equal(box.x, 0.2);
  });

  test('a new box is centred and held to 80% of the picture high', () => {
    assert.deepEqual(centredBox(0.24, 1, 16 / 9), { x: 0.38, y: 0.2867, w: 0.24, h: 0.4267 });
    const tall = centredBox(0.4, 9 / 16, 16 / 9);
    assert.equal(tall.h, 0.8);
    assert.ok(tall.w < 0.4);
  });

  test('names are worked out, not stored: kind and number, shapes by form counted from the topmost; lines lie flat', () => {
    const one = { ...rect, id: 'r1', name: undefined, shape: 'rect' as const };
    const two = { ...rect, id: 'r2', name: undefined, shape: 'rect' as const };
    const oval = { ...rect, id: 'o1', name: undefined, shape: 'oval' as const };
    const items = [one, two, oval];
    assert.equal(laidDisplayName(items, two), 'Rectangle 1', 'the later one is drawn on top');
    assert.equal(laidDisplayName(items, one), 'Rectangle 2');
    assert.equal(laidDisplayName(items, oval), 'Ellipse 1');
    assert.equal(laidDisplayName(items, { ...one, name: 'Logo' }), 'Logo');
    const record: LaidRecord = { items, mutes: [] };
    const line = shapeItem('arrow', record, 'b2', 16 / 9, 'accent');
    assert.equal(line.name, undefined);
    assert.deepEqual(line.points, ['w', 'e']);
    assert.equal(line.layer, undefined, 'a new shape goes behind the titles');
    assert.equal(line.weight, undefined);
    assert.ok(line.box !== undefined && line.box.h < line.box.w);
  });

  test('a new rectangle is a third of the picture with soft corners, a circle a third of its short side', () => {
    const empty: LaidRecord = { items: [], mutes: [] };
    const box = shapeItem('rect', empty, 'r1', 16 / 9, 'accent');
    assert.deepEqual(box.box, { x: 0.333, y: 0.333, w: 0.333, h: 0.333 });
    assert.equal(box.round, 0.02);
    const circle = shapeItem('oval', empty, 'o1', 16 / 9, 'accent');
    assert.ok(circle.box !== undefined && Math.abs(circle.box.w * 16 - circle.box.h * 9) < 0.02);
    assert.equal(circle.round, undefined);
    const next = shapeItem('rect', empty, 'r2', 16 / 9, 'accent', 1);
    assert.deepEqual(next.box, { x: 0.373, y: 0.373, w: 0.333, h: 0.333 });
  });

  test('a new shape takes the accent, else the second last ink', () => {
    assert.equal(newShapeInk([{ name: 'ground', value: '#fff' }, { name: 'accent', value: '#f00' }, { name: '#ffffff', value: '#ffffff' }]), 'accent');
    assert.equal(newShapeInk([{ name: '#f4f2ee', value: '#f4f2ee' }, { name: '#2b2118', value: '#2b2118' }, { name: '#ffffff', value: '#ffffff' }, { name: '#000000', value: '#000000' }]), '#ffffff');
  });
});

describe('laid bars on the timeline', () => {
  test('dragging the middle moves the bar to the scene under it', () => {
    const moved = draggedItem(rect, parts, 'move', 3.5);
    assert.equal(moved.scene, 'outro');
    assert.equal(moved.at, 0.5);
    assert.equal(moved.dur, 2);
  });

  test('dragging the start keeps the end; a video keeps each moment where it was', () => {
    const later = draggedItem(clip, parts, 'start', 0.5);
    assert.equal(later.at, 1.5);
    assert.equal(later.dur, 1.5);
    assert.equal(later.from, 1);
    const earlier = draggedItem(clip, parts, 'start', -2);
    assert.equal(earlier.at, 0.5);
    assert.equal(earlier.from, 0);
  });

  test('dragging the end runs on past its scene', () => {
    assert.equal(draggedItem(rect, parts, 'end', 0.5).dur, 2.5);
    assert.equal(draggedItem(rect, parts, 'end', 9).dur, 11);
  });
});

describe('trying a change on the stage', () => {
  test('a drag sends the latest record once a frame, and going back at once', () => {
    const sent: Array<string | null> = [];
    const frames: Array<() => void> = [];
    const send = latestEachFrame<string | null>((value) => sent.push(value), (run) => frames.push(run));
    send('a');
    send('b');
    assert.equal(frames.length, 1);
    assert.deepEqual(sent, []);
    frames.shift()?.();
    assert.deepEqual(sent, ['b']);
    send('c');
    send(null, true);
    assert.deepEqual(sent, ['b', null]);
    frames.shift()?.();
    assert.deepEqual(sent, ['b', null], 'the frame after has nothing left to send');
  });
});

describe('laid rows', () => {
  test('bars playing at once go on tracks of their own', () => {
    assert.deepEqual(rowTracks([{ start: 0, end: 2 }, { start: 1, end: 3 }, { start: 2, end: 4 }, null]), { track: [0, 1, 0, 0], count: 2 });
    assert.deepEqual(rowTracks([]), { track: [], count: 1 });
  });

  test('a moved box keeps a tenth of itself on the picture and short numbers', () => {
    assert.deepEqual(moveBox({ x: 0.2, y: 0.2, w: 0.2, h: 0.2 }, 0.123456, 0), { x: 0.3235, y: 0.2, w: 0.2, h: 0.2 });
    assert.ok(fitBox({ x: 5, y: 0, w: 0.2, h: 0.2 }).x < 1);
  });
});

describe('the clips sound row', () => {
  const use: ClipSoundUse = { name: 'clip', level: 0.8, loop: false, at: playSeconds(0.5), dur: 3, second: 0.25, rate: 1 };

  test('each use is placed on its scene, and is off once muted there', () => {
    const [row] = clipSoundRow([use], parts, { items: [], mutes: [] });
    assert.deepEqual(row?.source, { scene: 'intro', asset: 'clip', label: 'Intro', at: 0.5, dur: 3, from: 0.25, level: 0.8 });
    assert.equal(row?.start, 0.5);
    assert.equal(row?.end, 3.5);
    assert.equal(row?.off, false);
    const [off] = clipSoundRow([use], parts, { items: [], mutes: [{ scene: 'intro', asset: 'clip' }] });
    assert.equal(off?.off, true);
  });

  test('nothing is shown before the timeline has scenes', () => {
    assert.deepEqual(clipSoundRow([use], [], { items: [], mutes: [] }), []);
  });
});

describe('waves', () => {
  const rate = 100;
  const samples = new Float32Array(400);
  for (let i = 100; i < 200; i += 1) samples[i] = i % 2 === 0 ? 0.5 : -0.5;

  test('a bar is the loudest sample under it, times the level', () => {
    assert.deepEqual(waveBars({ samples, rate }, 0, 4, 4), [0, 0.5, 0, 0]);
    assert.deepEqual(waveBars({ samples, rate }, 1, 1, 2, 0.5), [0.25, 0.25]);
  });

  test('past the end of the file the bars are flat', () => {
    assert.deepEqual(waveBars({ samples, rate }, 3, 2, 2), [0, 0]);
  });

  test('reading a wave leaves the shared bytes whole for the clip’s own sound', async () => {
    const bytes = new Uint8Array([1, 2, 3, 4]).buffer;
    const channel = new Float32Array([0.5]);
    const decoder = {
      decodeAudioData(given: ArrayBuffer): Promise<AudioBuffer> {
        // As a browser does: what it is given is taken away.
        structuredClone(given, { transfer: [given] });
        const buffer: Pick<AudioBuffer, 'getChannelData' | 'sampleRate'> = { getChannelData: () => channel, sampleRate: 8000 };
        return Promise.resolve(buffer as AudioBuffer);
      },
    };
    const wave = await decodeWave(bytes, decoder);
    assert.equal(wave.rate, 8000);
    assert.equal(wave.samples, channel);
    assert.equal(bytes.byteLength, 4);
  });

  test('bars are 3 px apart, 4000 at most', () => {
    assert.equal(waveBarCount(31), 10);
    assert.equal(waveBarCount(1e9), MOST_WAVE_BARS);
    assert.equal(wavePath([0, 1]), 'M0 0.48h2v0.04h-2ZM3 0h2v1h-2Z');
  });
});

describe('arrow keys on a bar', () => {
  const press = (key: string, mods: Partial<{ shiftKey: boolean; altKey: boolean; ctrlKey: boolean; metaKey: boolean }> = {}) => ({ key, shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, ...mods });

  test('Left and Right move, Alt changes the length, Alt and Shift move the start, Up and Down order', () => {
    assert.deepEqual(barKeyOf(press('ArrowRight')), { what: 'move', step: 0.1 });
    assert.deepEqual(barKeyOf(press('ArrowLeft', { shiftKey: true })), { what: 'move', step: -1 });
    assert.deepEqual(barKeyOf(press('ArrowRight', { altKey: true })), { what: 'tail', step: 0.1 });
    assert.deepEqual(barKeyOf(press('ArrowLeft', { altKey: true, shiftKey: true })), { what: 'head', step: -0.1 });
    assert.deepEqual(barKeyOf(press('ArrowUp')), { what: 'order', step: -1 });
    assert.equal(barKeyOf(press('ArrowDown', { shiftKey: true })), null);
    assert.equal(barKeyOf(press('ArrowRight', { metaKey: true })), null);
    assert.equal(barKeyOf(press('Enter')), null);
  });

  test('a time key moves the bar, its start or its end', () => {
    assert.equal(keyedItem(rect, parts, 'move', 0.5).at, 1.5);
    const tail = keyedItem(rect, parts, 'tail', 0.5);
    assert.equal(tail.at, 1);
    assert.equal(tail.dur, 2.5);
    const head = keyedItem(rect, parts, 'head', -0.5);
    assert.equal(head.at, 0.5);
    assert.equal(head.dur, 2.5);
  });
});

describe('a clip sound dragged off its clip', () => {
  test('is split off and moved in one change', () => {
    const source = { scene: 'intro', asset: 'clip', label: 'Intro', at: 0.5, dur: 2, from: 0, level: 1 };
    const done = detachedAndMoved({ items: [], mutes: [] }, source, parts, 1, () => 0.5);
    assert.ok(done !== null);
    const sound = done.record.items.find((item) => item.id === done.id)!;
    assert.equal(sound.of, 'intro');
    assert.equal(sound.at, 1.5);
    assert.deepEqual(done.record.mutes, [{ scene: 'intro', asset: 'clip' }]);
  });
});

describe('frames along a video bar', () => {
  test('fill the bar with frames of the picture\'s shape, at most eight, each from the moment under its middle', () => {
    const tiles = laidTiles(100, 18, 16 / 9, 2, 4);
    assert.equal(tiles.length, 4);
    assert.equal(tiles[0]!.width, 32);
    assert.equal(tiles[0]!.second, 2.64);
    const long = laidTiles(2000, 18, 16 / 9, 0, 10);
    assert.equal(long.length, 8);
    assert.equal(long[0]!.width, 250);
    assert.ok(long.at(-1)!.second <= 10 - 0.05);
    assert.deepEqual(laidTiles(0, 18, 1, 0, 1), []);
    assert.equal(laidTiles(100, 18, Number.NaN, 0, 4)[0]!.width, 32, 'an unknown shape is taken as 16:9');
  });

  test('a frame fills its tile, cut to its middle', () => {
    assert.deepEqual(coverCrop(160, 90, 32, 18), { sx: 0, sy: 0, sw: 160, sh: 90 });
    assert.deepEqual(coverCrop(100, 100, 50, 25), { sx: 0, sy: 25, sw: 100, sh: 50 });
  });
});

describe('a laid item in the panel', () => {
  test('says which row it is on, from the topmost picture, sounds among the sounds', () => {
    const sound: LaidItem = { id: 's1', kind: 'sound', asset: 'x', scene: 'intro', at: 0, dur: 1 };
    const record: LaidRecord = { items: [rect, { ...clip, layer: 'front' }, sound], mutes: [] };
    assert.deepEqual(laidRowPlace(record, rect), { n: 2, total: 2 });
    assert.deepEqual(laidRowPlace(record, sound), { n: 1, total: 1 });
  });

  test('a shape\'s ink shows as the film\'s palette color, a hex as it is, else white', () => {
    const inks = [{ name: 'accent', value: '#ff8800' }];
    assert.equal(laidInkValue(undefined, inks), '#ff8800');
    assert.equal(laidInkValue('#123456', inks), '#123456');
    assert.equal(laidInkValue('main', inks), '#ffffff');
  });
});

describe('resizing a laid box from a side or keeping its shape', () => {
  const box = { x: 0.2, y: 0.2, w: 0.4, h: 0.2 };
  test('moves a side along its own axis only', () => {
    assert.deepEqual(resizeFrom(box, 'e', 0.1, 0.3), { x: 0.2, y: 0.2, w: 0.5, h: 0.2 });
    assert.deepEqual(resizeFrom(box, 'n', 0.3, -0.1), { x: 0.2, y: 0.1, w: 0.4, h: 0.3 });
  });
  test('keeps the shape with Shift, and a picture keeps it from a side too', () => {
    const corner = resizeFrom(box, 'se', 0.2, 0.02, true);
    assert.ok(Math.abs(corner.w / corner.h - 2) < 1e-3);
    const side = resizeFrom(box, 'e', 0.2, 0, 'picture');
    assert.deepEqual([side.w, side.h, side.x], [0.6, 0.3, 0.2]);
    assert.equal(side.y, 0.15, 'a side keeps the box centred across it');
  });
  test('lets a picture grow no bigger than twice the picture', () => {
    const big = resizeFrom(box, 'se', 5, 5, 'picture');
    assert.ok(big.w <= 2 + 1e-9 && big.h <= 2 + 1e-9);
  });
});

describe('a laid video bar of one flat colour', () => {
  it('reads an image as one colour within a small spread, alpha aside', () => {
    assert.equal(oneColour([10, 20, 30, 255, 14, 24, 34, 0, 18, 28, 38, 128]), true);
    assert.equal(oneColour([10, 20, 30, 255, 10, 20, 40, 255]), false);
    assert.equal(oneColour([]), true);
  });

  it('is plain once a frame has drawn and every drawn frame is flat', () => {
    assert.equal(plainBar([]), false);
    assert.equal(plainBar([undefined, undefined]), false);
    assert.equal(plainBar([true, undefined]), true);
    assert.equal(plainBar([true, false]), false);
  });
});

test('several files are laid one after another from the playhead; photos alone end with the film', () => {
  assert.deepEqual(layInTurn([{ seconds: 3, photo: false }, { seconds: 2, photo: true }], 1, 20), { starts: [1, 4], seconds: [3, 2] });
  assert.deepEqual(layInTurn([{ seconds: 4, photo: true }, { seconds: 4, photo: true }], 15, 20), { starts: [12, 16], seconds: [4, 4] });
  assert.deepEqual(layInTurn([{ seconds: 30, photo: true }], 15, 20), { starts: [0], seconds: [20] });
  assert.equal(layInTurn([{ seconds: 15, photo: true }, { seconds: 15, photo: true }], 5, 20), null);
  assert.equal(layInTurn([{ seconds: 5, photo: false }, { seconds: 5, photo: true }], 15, 20), null);
  assert.deepEqual(layInTurn([{ seconds: 8, photo: false }], 15, 20), { starts: [15], seconds: [8] });
});
