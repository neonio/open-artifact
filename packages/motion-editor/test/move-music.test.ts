import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FilmModule, LaidItem } from '@openartifactsai/motion-core';
import { musicHoldsMove, scoreCode, scoreNamesScene } from '../src/timeline/move-music.ts';

const scenes = [
  { id: 'intro', dur: 2 },
  { id: 'v1', dur: 3 },
  { id: 'v2', dur: 4 },
];
const module = (name: string, text: string): FilmModule => ({ name, kind: 'js', text });
const laidVideo = (fields: Partial<LaidItem>): LaidItem => ({ id: 'a', kind: 'video', scene: 'v2', at: 0, dur: 1, from: 0, level: 0, layer: 'front', ...fields });

describe('scene moves and the music', () => {
  it('reads a scene named in the score in its three spellings, and no other', () => {
    assert.equal(scoreNamesScene('hit(T.v1 + 0.5)', 'v1'), true);
    assert.equal(scoreNamesScene("hit(T['v-1'])", 'v-1'), true);
    assert.equal(scoreNamesScene('hit(T["v1"])', 'v1'), true);
    assert.equal(scoreNamesScene('hit(T.v10)', 'v1'), false);
    assert.equal(scoreNamesScene('hit(AT.v1)', 'v1'), false);
    assert.equal(scoreNamesScene('hit(t.v1)', 'v1'), false);
  });

  it('refuses a move that shifts a scene the music is timed to, in any variation', () => {
    const score = scoreCode([module('score.js', 'pad(0)'), module('score-2.js', 'hit(T.v2)')]);
    assert.equal(musicHoldsMove(score, scenes, ['intro', 'v2', 'v1'], []), true);
    assert.equal(musicHoldsMove(scoreCode([module('score.js', 'hit(T.intro)')]), scenes, ['intro', 'v2', 'v1'], []), false);
    assert.equal(musicHoldsMove('', scenes, ['intro', 'v2', 'v1'], []), false);
  });

  it('follows a gone scene to where its pictures went', () => {
    const gone = laidVideo({ was: 'old', scene: 'v1' });
    assert.equal(musicHoldsMove('hit(T.old)', scenes, ['intro', 'v2', 'v1'], [gone]), true);
    assert.equal(musicHoldsMove('hit(T.old)', scenes, ['v1', 'intro', 'v2'], [laidVideo({ was: 'old', scene: 'v2' })]), false);
  });
});
