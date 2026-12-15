/**
 * A row label dragged sideways steps its number a step per pixel (ten with Shift), held between the bounds, and says
 * nothing until the value has left where it started.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { startLabelScrub } from '../src/design/label-scrub.ts';

const corners = { from: 8, step: 1, min: 0, max: 32 };

describe('label scrub', () => {
  it('steps one per pixel and reports each new value once', () => {
    const scrub = startLabelScrub(corners, 100);
    assert.equal(scrub.move(101, false), 9);
    assert.equal(scrub.move(101, false), null);
    assert.equal(scrub.move(104, false), 12);
    assert.equal(scrub.changed(), true);
  });

  it('steps ten per pixel with Shift', () => {
    const scrub = startLabelScrub(corners, 100);
    assert.equal(scrub.move(101, true), 18);
  });

  it('holds the value between the bounds', () => {
    const scrub = startLabelScrub(corners, 100);
    assert.equal(scrub.move(90, true), 0);
    assert.equal(scrub.move(80, false), null);
    assert.equal(scrub.move(200, false), 32);
  });

  it('says nothing while the value has not left where it started', () => {
    const scrub = startLabelScrub({ ...corners, step: 4 }, 100);
    assert.equal(scrub.move(100.4, false), null);
    assert.equal(scrub.changed(), false);
  });

  it('starts from the number an empty field shows', () => {
    const scrub = startLabelScrub({ ...corners, from: 12 }, 0);
    assert.equal(scrub.move(-2, false), 10);
  });
});
