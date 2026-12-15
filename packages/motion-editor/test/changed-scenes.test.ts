import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { filmSeconds } from '@openartifactsai/motion-core';
import { AWAY_HOLD_MS, awayWatch, changedSceneIds, sceneOfPart } from '../src/timeline/changed-scenes.ts';
import { useWorking } from '../src/stores/working.ts';

describe('scenes the agent changed', () => {
  test('lists new and rewritten scenes, not those gone or the same', () => {
    const before = new Map([
      ['a', '1'],
      ['b', '2'],
      ['c', '3'],
    ]);
    const after = new Map([
      ['a', '1'],
      ['b', '9'],
      ['d', '4'],
    ]);
    assert.deepEqual(changedSceneIds(before, after), ['b', 'd']);
    assert.deepEqual(changedSceneIds(new Map(), new Map([['c', '3']]), new Map([['c', '3']])), [], 'back as it was');
  });

  test('counts a piece of a split scene as that scene', () => {
    assert.equal(sceneOfPart({ key: '_2', piece: { of: 'intro', from: filmSeconds(1), was: filmSeconds(4) } }), 'intro');
    assert.equal(sceneOfPart({ key: 'intro' }), 'intro');
    assert.equal(sceneOfPart(undefined), null);
  });

  test('holds the person away while the agent works and a while after', () => {
    let now = 0;
    let hidden = false;
    useWorking.setState({ activity: 'working', waitsOnYou: false });
    const watch = awayWatch(() => now, () => hidden);
    assert.equal(watch.away(), true);
    useWorking.setState({ waitsOnYou: true });
    assert.equal(watch.away(), false, 'not while it waits on the person');
    useWorking.setState({ waitsOnYou: false, activity: 'idle' });
    watch.look();
    now = AWAY_HOLD_MS - 1;
    assert.equal(watch.away(), true);
    now = AWAY_HOLD_MS + 1;
    assert.equal(watch.away(), false);
    useWorking.setState({ activity: 'working' });
    watch.look();
    useWorking.setState({ activity: 'idle' });
    hidden = true;
    watch.look();
    now += AWAY_HOLD_MS * 3;
    watch.look();
    hidden = false;
    watch.look();
    assert.equal(watch.away(), true, 'back to the page: the hold starts again');
    useWorking.setState({ activity: 'unknown' });
  });
});
