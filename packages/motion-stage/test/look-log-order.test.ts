import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { orderLookLog } from '../src/stills.ts';

describe('the order a look lists the film log in', () => {
  it('puts the film’s own errors first and a missing file last', () => {
    const log = [
      { level: 'error', text: 'kit.assets: no asset "a.png"' },
      { level: 'warn', text: 'slow frame' },
      { level: 'error', text: 'text over text from 1.0 s' },
      { level: 'error', text: 'scene intro: x is not defined' },
      { level: 'error', text: 'something else' },
    ];
    assert.deepEqual(
      orderLookLog(log).map((entry) => entry.text),
      ['scene intro: x is not defined', 'text over text from 1.0 s', 'something else', 'kit.assets: no asset "a.png"', 'slow frame'],
    );
  });
});
