/**
 * Links to pages in text: what is typed after `@`, the words of a link or a
 * mention, switching one link's look, and where a card goes beside an item.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  nextPageLinkLook,
  pageLinkMarkup,
  pageLinkWords,
  pageMentionQuery,
  pageNameMatches,
  pageNameRank,
  placeBeside,
  replaceLinkTo,
} from '../src/page-links.ts';

describe('mentions of pages', () => {
  it('finds what was typed after an @ at a word start', () => {
    assert.equal(pageMentionQuery('see @'), '');
    assert.equal(pageMentionQuery('see @Ide'), 'Ide');
    assert.equal(pageMentionQuery('(@Later on'), 'Later on');
    assert.equal(pageMentionQuery('@Risks'), 'Risks');
    assert.equal(pageMentionQuery('mail me@home'), undefined);
    assert.equal(pageMentionQuery('see @ x'), undefined);
    assert.equal(pageMentionQuery('see @' + 'a'.repeat(31)), undefined);
  });

  it('matches names anywhere, those that start with it first', () => {
    assert.equal(pageNameMatches('Ideas', ''), true);
    assert.equal(pageNameMatches('Old ideas', 'IDEA'), true);
    assert.equal(pageNameMatches('Risks', 'idea'), false);
    assert.equal(pageNameMatches('Plan 1.5', '1,5'), true);
    const names = ['Old ideas', 'Ideas', 'Risks'].filter((name) => pageNameMatches(name, 'ide'));
    assert.deepEqual(names.toSorted((a, b) => pageNameRank(b, 'ide') - pageNameRank(a, 'ide')), ['Ideas', 'Old ideas']);
  });

  it('writes a link or a mention without what links cannot hold', () => {
    assert.equal(pageLinkWords('Ideas', 'link'), 'Ideas');
    assert.equal(pageLinkWords('Ideas', 'mention'), '@Ideas');
    assert.equal(pageLinkWords('@ [Draft] *one*', 'mention'), '@Draft one');
    assert.equal(pageLinkWords('[]', 'link'), '-');
    assert.equal(pageLinkMarkup('Later', '#page-p4', 'mention'), '[@Later](#page-p4)');
  });

  it('steps through the looks both ways', () => {
    assert.equal(nextPageLinkLook('link', true), 'mention');
    assert.equal(nextPageLinkLook('card', true), 'link');
    assert.equal(nextPageLinkLook('link', false), 'card');
  });
});

describe('switching one link', () => {
  it('rewrites the nth link to the page only', () => {
    const text = 'see [Ideas](#page-p2) and [@Ideas](#page-p2), not [x](https://a.example)';
    assert.equal(replaceLinkTo(text, '#page-p2', 1, '[Ideas](#page-p2)'), 'see [Ideas](#page-p2) and [Ideas](#page-p2), not [x](https://a.example)');
    assert.equal(replaceLinkTo(text, '#page-p2', 0, '[@Ideas](#page-p2)'), 'see [@Ideas](#page-p2) and [@Ideas](#page-p2), not [x](https://a.example)');
    assert.equal(replaceLinkTo(text, '#page-p2', 2, '[@Ideas](#page-p2)'), undefined);
  });

  it('skips links in code and escaped brackets, and counts across lines', () => {
    const text = '`[A](#page-p2)` \\[B](#page-p2)\n- [C](#page-p2)';
    assert.equal(replaceLinkTo(text, '#page-p2', 0, '[@C](#page-p2)'), '`[A](#page-p2)` \\[B](#page-p2)\n- [@C](#page-p2)');
  });
});

describe('a card beside an item', () => {
  const card = { w: 240, h: 176 };
  const item = { x: 0, y: 0, w: 200, h: 100 };

  it('goes below the item when there is room', () => {
    assert.deepEqual(placeBeside(item, card, []), { x: 0, y: 124 });
  });

  it('goes to the right, above or left when below is taken', () => {
    const below = { x: 0, y: 130, w: 200, h: 100 };
    assert.deepEqual(placeBeside(item, card, [below]), { x: 224, y: 0 });
    const right = { x: 220, y: -10, w: 300, h: 200 };
    assert.deepEqual(placeBeside(item, card, [below, right]), { x: 0, y: -200 });
  });

  it('ignores sections and what the item sits in the middle of', () => {
    const section = { x: -500, y: -500, w: 2000, h: 2000, section: true };
    const around = { x: -100, y: -100, w: 400, h: 300 };
    assert.deepEqual(placeBeside(item, card, [section, around]), { x: 0, y: 124 });
  });
});
