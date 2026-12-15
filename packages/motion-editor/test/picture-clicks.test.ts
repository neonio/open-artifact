import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPictureClicks, type PictureSpot } from '../src/player/stage-clicks.ts';

function film() {
  const said: string[] = [];
  let playing = false;
  let time = 0;
  const clicks = createPictureClicks({
    playing: () => playing,
    now: () => time,
    pause: () => ((playing = false), said.push('pause')),
    play: () => ((playing = true), said.push('play')),
    seek: (t) => ((time = t), said.push(`seek ${t}`)),
    comment: (spot: PictureSpot, t) => said.push(`comment ${spot.x},${spot.y} @${t}`),
  });
  return { clicks, said, advance: (t: number) => (time = t) };
}

test('a click plays at once; the second click of a double click goes back and starts a comment there', () => {
  const { clicks, said, advance } = film();
  clicks.down({ x: 10, y: 10 }, false);
  clicks.click(1, { x: 11, y: 10 });
  assert.deepEqual(said, ['play']);
  advance(0.4);
  clicks.down({ x: 11, y: 10 }, false);
  clicks.click(2, { x: 11, y: 10 });
  assert.deepEqual(said, ['play', 'pause', 'seek 0', 'comment 11,10 @0']);
});

test('a click that moved, or a double click begun off the picture, does nothing; a tap toggles', () => {
  const { clicks, said } = film();
  clicks.down({ x: 0, y: 0 }, false);
  clicks.click(1, { x: 20, y: 0 });
  clicks.click(1, { x: 20, y: 0 });
  clicks.down({ x: 20, y: 0 }, false);
  clicks.click(2, { x: 20, y: 0 });
  assert.deepEqual(said, []);
  clicks.down({ x: 0, y: 0 }, true);
  clicks.click(1, { x: 12, y: 0 });
  assert.deepEqual(said, ['play']);
});
