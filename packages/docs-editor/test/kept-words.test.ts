import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { KEPT_SHOWN, KEPT_TRAY_WORDS, deleteKeptWords, keepWords, useKeptWords } from '../src/saving/kept-words.ts';

describe('words kept at the top of the page', () => {
  beforeEach(() => useKeptWords.setState({ items: [] }));

  it('keeps each text with its tab until it is deleted, and nothing for blank words', () => {
    keepWords('t1', 'First words');
    keepWords('t2', 'Other tab');
    keepWords('t1', '   ');
    const items = useKeptWords.getState().items;
    assert.deepEqual(items.map(item => [item.tab, item.text]), [['t1', 'First words'], ['t2', 'Other tab']]);
    deleteKeptWords(items[0]!.id);
    assert.deepEqual(useKeptWords.getState().items.map(item => item.text), ['Other tab']);
  });

  it('says how many more are folded', () => {
    assert.equal(KEPT_SHOWN, 3);
    assert.equal(KEPT_TRAY_WORDS.more(1), '1 more snippet is kept here — nothing is dropped.');
    assert.equal(KEPT_TRAY_WORDS.more(2), '2 more snippets are kept here — nothing is dropped.');
  });
});
