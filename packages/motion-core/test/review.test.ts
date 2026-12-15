import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { fasterRate, floorToFrame, frameTimecode, momentFragment, readMoment, safeZonesFor } from '../src/review.ts';

describe('review tools', () => {
  it('names the frame a time is in as a timecode, hours only from an hour on', () => {
    assert.equal(frameTimecode(0, 30), '00:00:00');
    assert.equal(frameTimecode(3.5, 30), '00:03:15');
    assert.equal(frameTimecode(61.999, 24), '01:01:23');
    assert.equal(frameTimecode(3600 + 2, 25), '01:00:02:00');
    assert.equal(frameTimecode(1 / 3, 30), '00:00:10', 'a hair under a frame still counts as it');
    assert.equal(floorToFrame(-2, 30), 0);
  });

  it('links to the frame a moment is in and reads such links back', () => {
    assert.equal(momentFragment(3.519, 30, false), '#t3.5');
    assert.equal(momentFragment(1 / 3, 30, true), '#watch-t0.333');
    assert.equal(momentFragment(Number.NaN, 30, false), '#t0');
    assert.deepEqual(readMoment('#t12.5'), { t: 12.5, watch: false });
    assert.deepEqual(readMoment('watch-t4'), { t: 4, watch: true });
    for (const other of ['#t', '#t1.2345', '#tt1', '#watch', '#comment-t1', '#t1234567']) assert.equal(readMoment(other), null, other);
  });

  it('steps L up through 1, 1.5 and 2 times', () => {
    assert.equal(fasterRate(0.5), 1);
    assert.equal(fasterRate(1), 1.5);
    assert.equal(fasterRate(1.5), 2);
    assert.equal(fasterRate(2), null);
  });

  it('draws the safe zones the shape is made for', () => {
    const social = safeZonesFor({ width: 1080, height: 1920 });
    assert.equal(social.kind, 'social');
    const square = safeZonesFor({ width: 1080, height: 1080 });
    assert.deepEqual(square, { kind: 'grid', box: { top: 0, right: 12.5, bottom: 0, left: 12.5 } });
    assert.equal(safeZonesFor({ width: 1080, height: 1350 }).kind, 'grid');
    const wide = safeZonesFor({ width: 1920, height: 1080 });
    assert.equal(wide.kind, 'tv');
    if (wide.kind === 'tv') assert.deepEqual([wide.title.top, wide.action.left], [5, 3.5]);
    assert.equal(safeZonesFor({ width: 1080, height: 1440 }).kind, 'tv', '3:4 is not a grid shape');
  });
});
