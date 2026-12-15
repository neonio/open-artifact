import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { askedCutouts, fittedPicture, markCutoutAsked, originalOf, parseOutline, rememberOriginal, strokeDabs, workingScale } from '../src/lib/picture-cut.ts';

function memory() {
  const data = new Map<string, string>();
  const store = { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => void data.set(key, value) };
  return () => store;
}

describe('picture cut', () => {
  it('places the picture in its box as object-fit says', () => {
    const box = { width: 200, height: 100 };
    const natural = { width: 100, height: 100 };
    assert.deepEqual(fittedPicture(undefined, box, natural), { x: 0, y: 0, width: 200, height: 100 });
    assert.deepEqual(fittedPicture('cover', box, natural), { x: 0, y: -50, width: 200, height: 200 });
    assert.deepEqual(fittedPicture('contain', box, natural), { x: 50, y: 0, width: 100, height: 100 });
    assert.deepEqual(fittedPicture('scale-down', { width: 400, height: 400 }, natural), { x: 150, y: 150, width: 100, height: 100 });
    assert.equal(workingScale(5120, 1000), 0.5);
    assert.equal(workingScale(800, 600), 1);
  });

  it('spaces the dabs of a stroke a quarter radius apart', () => {
    assert.deepEqual(strokeDabs(null, [5, 5], 8), [[5, 5]]);
    const dabs = strokeDabs([0, 0], [10, 0], 8);
    assert.equal(dabs.length, 5);
    assert.deepEqual(dabs.at(-1), [10, 0]);
  });

  it('reads an outline in the size the agent saw, and refuses anything else', () => {
    const outline = parseOutline('200 100; 0,0 200,0 200,100 0,100; 50,25 100,25 100,75');
    assert.deepEqual(outline?.rings[0], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    assert.deepEqual(outline?.rings[1], [[0.25, 0.25], [0.5, 0.25], [0.5, 0.75]]);
    assert.deepEqual(parseOutline('10 10; -5,0 20,0 5,5')?.rings[0], [[0, 0], [1, 0], [0.5, 0.5]]);
    assert.equal(parseOutline('200 100'), null);
    assert.equal(parseOutline('200 100; 1,2 3,4'), null);
    assert.equal(parseOutline('0 100; 1,2 3,4 5,6'), null);
    assert.equal(parseOutline('200 100; 1,2 3,x 5,6'), null);
    assert.equal(parseOutline(''), null);
  });

  it('remembers the first original through several edits', () => {
    const storage = memory();
    rememberOriginal('/_blob/b', '/_blob/a', storage);
    rememberOriginal('/_blob/c', '/_blob/b', storage);
    assert.equal(originalOf('/_blob/c', storage), '/_blob/a');
    assert.equal(originalOf('/_blob/z', storage), null);
  });

  it('forgets a Remove background request after an hour', () => {
    const storage = memory();
    markCutoutAsked('/_blob/a', true, 1000, storage);
    assert.deepEqual(askedCutouts(2000, storage), { '/_blob/a': 1000 });
    assert.deepEqual(askedCutouts(1000 + 60 * 60 * 1000, storage), {});
    markCutoutAsked('/_blob/a', false, 3000, storage);
    assert.deepEqual(askedCutouts(3000, storage), {});
  });
});
