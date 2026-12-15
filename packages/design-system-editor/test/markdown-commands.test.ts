import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CommandHistory } from '../src/lib/command-history.ts';
import { plainPaste } from '../src/lib/markdown-clipboard.ts';

describe('Markdown commands', () => {
  it('keeps a bounded series of link changes, ends redo on a fresh edit and drops stale selections', () => {
    const history = new CommandHistory<number>();
    let current = 41;
    function apply(change: number): number {
      const previous = current;
      current = change;
      return previous;
    }
    for (let i = 0; i <= 40; i++) history.record(i);
    for (let i = 0; i < 40; i++) assert.equal(history.step(false, apply), true);
    assert.equal(current, 1);
    assert.equal(history.step(false, apply), false);
    assert.equal(history.step(true, apply), true);
    assert.equal(current, 2);
    history.record(7);
    assert.equal(history.step(true, apply), false);
    assert.equal(history.step(false, () => null), false);
    assert.equal(history.step(false, apply), false);
  });

  it('takes the written source for code and Markdown, and rich text for ordinary words', () => {
    const html = '<p>Sample</p>';
    assert.equal(plainPaste('Sample', html, false), false);
    for (const markdown of ['`code`', '> words', 'One\n## Two', '**a**', '[link](guide.md)']) {
      assert.equal(plainPaste(markdown, html, false), true);
    }
    assert.equal(plainPaste('sample', '<PRE>sample</PRE>', false), true);
    assert.equal(plainPaste('sample', html, true), true);
    assert.equal(plainPaste('a\tb', '<table><tr><td>a</td><td>b</td></tr></table>', false), true);
  });
});
