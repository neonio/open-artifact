import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { changedScenes, mentionedNewly, sceneToShow, wordsRestTime } from '../src/player/follow-change.ts';

const film = (scenes: Array<{ id: string; dur: number }>, code: Record<string, string>): Map<string, string> =>
  new Map([['scenes.json', JSON.stringify({ scenes })], ...Object.entries(code).map(([id, text]): [string, string] => [`scene-${id}.js`, text])]);

describe('following the agent to what it changed', () => {
  const before = film([{ id: 'a', dur: 2 }, { id: 'b', dur: 3 }], { a: 'A', b: 'B' });

  it('names the scenes whose code changed, else one whose list entry changed', () => {
    assert.deepEqual(changedScenes(before, film([{ id: 'a', dur: 2 }, { id: 'b', dur: 3 }], { a: 'A', b: 'B2' })), ['b']);
    assert.deepEqual(changedScenes(before, film([{ id: 'a', dur: 4 }, { id: 'b', dur: 3 }], { a: 'A', b: 'B' })), ['a']);
    assert.deepEqual(changedScenes(before, before), []);
  });

  it('goes to a scene new to the film first, then the one on show', () => {
    const after = film([{ id: 'a', dur: 2 }, { id: 'b', dur: 3 }, { id: 'c', dur: 1 }], { a: 'A2', b: 'B2', c: 'C' });
    assert.equal(sceneToShow(changedScenes(before, after), before, () => false), 'c');
    assert.equal(sceneToShow(['a', 'b'], before, (id) => id === 'b'), 'b');
    assert.equal(sceneToShow(['a', 'b'], before, () => false), 'a');
  });

  it('rests where the most words show, and stays when some already do', () => {
    const words = [
      { from: 0, to: 1 },
      { from: 2, to: 5 },
      { from: 3, to: 4 },
    ];
    assert.equal(wordsRestTime(words, 1.5), 3.5);
    assert.equal(wordsRestTime(words, 0.5), null);
  });

  it('tells words the change brought in', () => {
    assert.equal(mentionedNewly(new Map([['x', 'old words']]), new Map([['x', 'old words and Launch day']]), 'Launch day'), true);
    assert.equal(mentionedNewly(new Map([['x', 'Launch day']]), new Map([['x', 'Launch day']]), 'Launch day'), false);
  });
});
