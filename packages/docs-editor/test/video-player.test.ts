import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { addedMessage } from '../src/images/geometry.ts';
import { clockTime, positionText, SEEK_STEP, seekBy, spokenTime } from '../src/images/video-player.ts';

describe('video controls', () => {
  it('shows the time as m:ss, or h:mm:ss from an hour', () => {
    assert.equal(clockTime(0), '0:00');
    assert.equal(clockTime(5.9), '0:05');
    assert.equal(clockTime(65), '1:05');
    assert.equal(clockTime(600), '10:00');
    assert.equal(clockTime(3725), '1:02:05');
    assert.equal(clockTime(Number.NaN), '0:00');
  });

  it('reads the position aloud, leaving out the parts that are zero', () => {
    assert.equal(spokenTime(0), '0 seconds');
    assert.equal(spokenTime(1), '1 second');
    assert.equal(spokenTime(60), '1 minute');
    assert.equal(spokenTime(3661), '1 hour 1 minute 1 second');
    assert.equal(spokenTime(7205), '2 hours 5 seconds');
    assert.equal(positionText(5, 125), '5 seconds of 2 minutes 5 seconds');
    assert.equal(positionText(5, Number.NaN), '5 seconds');
  });

  it('moves the position five seconds an arrow, a tenth of the video a page', () => {
    assert.equal(seekBy('ArrowRight', 100), SEEK_STEP);
    assert.equal(seekBy('ArrowDown', 100), -SEEK_STEP);
    assert.equal(seekBy('PageUp', 100), 10);
    assert.equal(seekBy('PageDown', 0), -SEEK_STEP);
    assert.equal(seekBy('k', 100), undefined);
  });

  it('says what was added, pictures and videos apart', () => {
    assert.equal(addedMessage(1, 0), 'Image added');
    assert.equal(addedMessage(0, 1), 'Video added');
    assert.equal(addedMessage(0, 3), '3 videos added');
    assert.equal(addedMessage(2, 1), '2 images and 1 video added');
  });
});
