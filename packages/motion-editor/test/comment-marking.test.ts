import assert from 'node:assert/strict';
import test from 'node:test';
import { frameOf, frameTimecodeOf, keptFromTools, markedLabel, sameFrame, thingOf, upToMs, type Thing } from '../src/comments/marking.ts';
import { frameTimecode } from '@openartifactsai/motion-core';

const frame = (at: Record<string, string | number>, size = { width: 1280, height: 720 }) => ({ kind: 'frame', unit: 'px', ...size, at });

test('a moment names the frame it is in, and its second never falls before that frame starts', () => {
  assert.deepEqual(frameOf(3.217, 30), { frame: 96, start: 96 / 30 });
  assert.equal(frameOf(96 / 30, 30).frame, 96);
  // A frame's start kept to the millisecond is still in that frame, read back at its rate.
  for (const [n, fps] of [[1, 30], [97, 60], [7, 24], [1001, 30]] as const) {
    const t = upToMs(n / fps);
    assert.equal(Math.floor(t * fps + 1e-6), n, `frame ${n} at ${fps} fps: ${t}`);
    assert.ok(t - n / fps < 0.001);
  }
});

test('marks belong to the frame, scene, cut, shape and size they were drawn in, whatever the timecode says', () => {
  const a = frame({ t: 3.2, frame: 96, fps: 30, timecode: '00:03:06', scene: 'intro' });
  assert.ok(sameFrame(a, frame({ t: 3.2, frame: 96, fps: 30, timecode: '0:03', scene: 'intro' })));
  assert.equal(sameFrame(a, frame({ t: 3.233, frame: 97, fps: 30, timecode: '00:03:07', scene: 'intro' })), false);
  assert.equal(sameFrame(a, frame({ t: 3.2, frame: 96, fps: 30, scene: 'outro' })), false);
  assert.equal(sameFrame(a, frame({ t: 3.2, frame: 96, fps: 30, scene: 'intro', version: 'v2' })), false);
  assert.equal(sameFrame(a, frame({ t: 3.2, frame: 96, fps: 30, scene: 'intro' }, { width: 720, height: 1280 })), false);
});

test('a box of marks is about the smallest thing that holds it, else the one it is drawn round', () => {
  const size = { width: 1280, height: 720 };
  const things: Thing[] = [
    { id: 'back', bounds: [0, 0, 1280, 720] },
    { id: 'card', bounds: [100, 100, 400, 300] },
    { id: 'title', kind: 'text', label: 'Hello', bounds: [150, 150, 200, 60] },
  ];
  assert.equal(thingOf({ x: 160, y: 160, w: 50, h: 20 }, size, things)?.id, 'title');
  assert.equal(thingOf({ x: 120, y: 300, w: 50, h: 20 }, size, things)?.id, 'card');
  // A ring a little larger than words that nothing small holds is about those words.
  const loose: Thing[] = [things[0]!, { id: 'caption', kind: 'caption', bounds: [400, 600, 480, 50] }];
  assert.equal(thingOf({ x: 390, y: 590, w: 500, h: 70 }, size, loose)?.id, 'caption');
  assert.equal(thingOf({ x: 900, y: 500, w: 100, h: 100 }, size, things), null);
});

test('R, J, K and L stay the page’s in comment mode, and P while the picture has the keyboard', () => {
  for (const key of ['j', 'K', 'l']) assert.equal(keptFromTools(key, false), true, key);
  assert.equal(keptFromTools('r', false), true);
  assert.equal(keptFromTools('R', true), true);
  assert.equal(keptFromTools('p', true), true);
  assert.equal(keptFromTools('p', false), false);
  assert.equal(keptFromTools('o', true), false);
});

test('a comment with marks is headed by its frame as the transport shows it, not the second', () => {
  // Frame 37 of a 30 fps film: the transport shows 00:01:07, the moment's second 0:01.
  const space = frame({ t: 1.234, frame: 37, fps: 30, timecode: frameTimecode(37 / 30, 30) });
  assert.equal(frameTimecodeOf(space), '00:01:07');
  assert.equal(markedLabel('0:01', frameTimecodeOf(space)), '00:01:07');
  assert.equal(markedLabel('0:01 \u00b7 Captions \u00b7 #2', '00:01:07'), '00:01:07 \u00b7 Captions \u00b7 #2', 'what follows the moment stays');
  assert.equal(markedLabel('0:01', null), '0:01', 'without marks the label is as it was');
  assert.equal(frameTimecodeOf({ kind: 'slide', at: { timecode: '00:01:07' } }), null);
  assert.equal(frameTimecodeOf(null), null);
});
