import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { combineCopies, parseRecovery, recoveryPrefix } from '../src/lib/recovery-copy.ts';

describe('recovery copies', () => {
  it('rejects unreadable and newer copies without trusting their slide ids', () => {
    const sample = { at: 2, slides: { a: 'a' } };
    for (const value of [null, 4, [], { ...sample, at: NaN }, { ...sample, v: 2 }, { ...sample, index: {} },
      { ...sample, bases: { a: false } }, { ...sample, slides: { constructor: '' } }, { ...sample, slides: { '../x': 'x' } }]) {
      assert.equal(parseRecovery(value), null);
    }
    assert.deepEqual(parseRecovery(sample), sample);
  });

  it('chooses the newest edit or deletion separately for each slide and the outline', () => {
    const first = { key: 'a', value: { at: 1, slides: { a: 'A', b: 'B' }, bases: { b: 'old' }, index: '1', outlineBase: null } };
    const second = { key: 'b', value: { at: 2, slides: { c: 'C', b: null }, bases: { b: 'new' } } };
    const third = { key: 'c', value: { at: 3, slides: {}, index: '3', outlineBase: '2' } };
    assert.deepEqual(combineCopies([second, first, third]), {
      at: 3, slides: { a: 'A', b: null, c: 'C' }, bases: { b: 'new' }, index: '3', outlineBase: '2',
    });
    assert.equal(combineCopies([]), null);
  });

  it('isolates equal paths belonging to different hosts and viewers', () => {
    assert.notEqual(recoveryPrefix('a:b', 'c'), recoveryPrefix('a', 'b:c'));
    assert.notEqual(recoveryPrefix('a', 'c'), recoveryPrefix('a', 'd'));
  });
});
