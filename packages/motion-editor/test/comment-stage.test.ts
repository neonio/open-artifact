import assert from 'node:assert/strict';
import test from 'node:test';
import { stageActionLabel, stageKeyHelp } from '../src/comments/stage-focus.ts';

test('the picture names what Return does in comment mode', () => {
  assert.equal(stageActionLabel(5, false, null), 'Comment on the picture at 0:05');
  assert.equal(stageActionLabel(5, true, null), 'Comment on the picture at the current moment');
  assert.match(stageActionLabel(2, false, 6.5), /^Comment on the picture from \S+ to \S+$/);
});

test('the key help follows play, a marked stretch and full screen', () => {
  assert.equal(stageKeyHelp(false, false, true), 'Return or Space comments here; Left and Right arrow change the moment; R marks the start of a stretch of time; P selects a point or area');
  assert.equal(stageKeyHelp(true, false, true), 'Return or Space comments here');
  assert.match(stageKeyHelp(false, true, true), /Escape or R goes back/);
  assert.doesNotMatch(stageKeyHelp(false, true, false), /Escape/);
});
