/**
 * Embeds that change the board: when one is in use, what the board says
 * about its changes and views, and when it says it.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BoardElement, NoteElement } from '@openartifactsai/whiteboard-core';
import {
  alreadyInViewNews,
  clipName,
  createEmbedNews,
  embedNewsName,
  EMBED_NEWS_BEFORE_PRESS,
  EMBED_NEWS_MS,
  mixedItemsNews,
  oneItemNews,
  sameItemsNews,
  viewMovedNews,
  whatEmbedDid,
} from '../src/lib/embed-news.ts';
import { createEmbedUse, EMBED_HEARD_MS, EMBED_USE_MS } from '../src/lib/embed-use.ts';

/** A clock and timers that only move when told. */
function fakeTime() {
  let now = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  let next = 1;
  return {
    now: () => now,
    later(run: () => void, ms: number): number {
      const id = next++;
      timers.set(id, { at: now + ms, run });
      return id;
    },
    cancel(handle: unknown) {
      timers.delete(handle as number);
    },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (due === undefined) break;
        timers.delete(due[0]);
        now = due[1].at;
        due[1].run();
      }
      now = end;
    },
  };
}

describe('when an embed is in use', () => {
  const sense = (state: { owns: boolean; holds: boolean; acted: boolean }, time: ReturnType<typeof fakeTime>) => ({
    owns: () => state.owns,
    holds: () => state.holds,
    acted: () => state.acted,
    now: time.now,
  });

  it('is in use for a minute after a person acted in it, while the board keeps hearing from it', () => {
    const time = fakeTime();
    const state = { owns: true, holds: true, acted: true };
    const use = createEmbedUse(sense(state, time));
    assert.equal(use.inUse(), false);
    use.heard();
    assert.equal(use.inUse(), true);
    state.acted = false;
    time.advance(EMBED_HEARD_MS);
    assert.equal(use.inUse(), false, 'not heard from lately');
    use.heard();
    assert.equal(use.inUse(), true);
    time.advance(EMBED_USE_MS - EMBED_HEARD_MS);
    use.heard();
    assert.equal(use.inUse(), false, 'the minute is over');
  });

  it('does not count what it reports while it may not hold the keyboard', () => {
    const time = fakeTime();
    const use = createEmbedUse(sense({ owns: false, holds: true, acted: true }, time));
    use.heard();
    assert.equal(use.inUse(), false);
  });

  it('says the minute ran out once, while the person is still in it', () => {
    const time = fakeTime();
    const state = { owns: true, holds: true, acted: true };
    const use = createEmbedUse(sense(state, time));
    use.heard();
    assert.equal(use.ranOut(), false);
    time.advance(EMBED_USE_MS);
    assert.equal(use.ranOut(), true);
    assert.equal(use.ranOut(), false);
    use.heard();
    time.advance(EMBED_USE_MS);
    state.holds = false;
    assert.equal(use.ranOut(), false, 'they left it');
  });
});

describe('what the board says an embed did', () => {
  const note = (fields: Partial<NoteElement> = {}): BoardElement => ({ type: 'note', id: 'n', color: 'yellow', text: 'Idea', x: 0, y: 0, w: 160, h: 160, ...fields }) as NoteElement;

  it('tells moving from changing, adding and deleting', () => {
    const before = note();
    const moved = note({ x: 40 });
    assert.equal(whatEmbedDid(before, moved, moved), 'moved');
    const recolored = note({ color: 'green' });
    assert.equal(whatEmbedDid(before, recolored, recolored), 'changed');
    assert.equal(whatEmbedDid(undefined, before, before), 'added');
    assert.equal(whatEmbedDid(before, undefined, undefined), 'deleted');
    assert.equal(whatEmbedDid(before, before, before), undefined);
  });

  it('leaves to others what they changed since', () => {
    const before = note();
    const moved = note({ x: 40 });
    assert.equal(whatEmbedDid(before, moved, note({ x: 90 })), undefined);
    assert.equal(whatEmbedDid(before, moved, undefined), undefined);
    assert.equal(whatEmbedDid(before, moved, note({ x: 40, text: 'Other' })), 'moved');
  });

  it('names the embed and its items', () => {
    assert.equal(embedNewsName(undefined), 'A web embed');
    assert.equal(embedNewsName('Sorter'), 'Web embed “Sorter”');
    assert.equal(embedNewsName('A very long title for a small sorter'), 'Web embed “A very long title for a small…”');
    assert.equal(clipName('abc', 3), 'abc');
    assert.equal(clipName('abcd', 3), 'ab…');
    const embed = embedNewsName('Sorter');
    assert.equal(oneItemNews(embed, 'moved', 'Note, Idea'), 'Web embed “Sorter” moved Note, Idea');
    assert.equal(sameItemsNews(embed, 'deleted', 1), 'Web embed “Sorter” deleted 1 item');
    assert.equal(sameItemsNews(embed, 'moved', 1200), 'Web embed “Sorter” moved 1,200 items');
    assert.equal(mixedItemsNews(embed, 0, 3, 1), 'Web embed “Sorter” changed 3 items and deleted 1');
    assert.equal(mixedItemsNews(embed, 2, 0, 1), 'Web embed “Sorter” added 2 items and deleted 1');
    assert.equal(mixedItemsNews(embed, 1, 4, 0), 'Web embed “Sorter” added 1 item and changed 4');
    assert.equal(mixedItemsNews(embed, 2, 3, 1), 'Web embed “Sorter” added 2 items, changed 3, and deleted 1');
    assert.equal(viewMovedNews(embed, 'Section, Plan'), 'Web embed “Sorter” moved the view to Section, Plan');
    assert.equal(alreadyInViewNews('Section, Plan'), 'Section, Plan is already in view');
  });
});

describe('when the board says it', () => {
  function newsDesk() {
    const time = fakeTime();
    const said: string[] = [];
    let idle = true;
    const news = createEmbedNews({
      now: time.now,
      later: time.later,
      cancel: time.cancel,
      sayIfIdle(words) {
        if (!idle) return false;
        said.push(words);
        return true;
      },
    });
    return { time, said, news, busy: (value: boolean) => (idle = !value) };
  }

  it('says a run of changes once, after they settle', () => {
    const { time, said, news } = newsDesk();
    news.post('change e', true, () => 'one');
    time.advance(200);
    news.post('change e', true, () => 'two');
    time.advance(EMBED_NEWS_MS.settle - 1);
    assert.deepEqual(said, []);
    time.advance(1);
    assert.deepEqual(said, ['two']);
  });

  it('says a long run within two seconds of its start', () => {
    const { time, said, news } = newsDesk();
    for (let step = 0; step < 10; step += 1) {
      news.post('change e', true, () => `step ${step}`);
      time.advance(300);
    }
    assert.equal(said.length, 1);
  });

  it('keeps a moment and a half between two things it says', () => {
    const { time, said, news } = newsDesk();
    news.post('change a', true, () => 'a');
    news.post('change b', true, () => 'b');
    time.advance(EMBED_NEWS_MS.settle);
    assert.deepEqual(said, ['a']);
    time.advance(EMBED_NEWS_MS.apart - 1);
    assert.deepEqual(said, ['a']);
    time.advance(1);
    assert.deepEqual(said, ['a', 'b']);
  });

  it('keeps news no click led to ten seconds after the last thing it said, and after three waits for a click', () => {
    const { time, said, news } = newsDesk();
    news.post('change e', false, () => 'first');
    time.advance(EMBED_NEWS_MS.settle);
    assert.deepEqual(said, ['first']);
    news.post('change e', false, () => 'second');
    time.advance(EMBED_NEWS_MS.unasked - 1);
    assert.deepEqual(said, ['first']);
    time.advance(1);
    assert.deepEqual(said, ['first', 'second']);
    news.post('change e', false, () => 'third');
    time.advance(EMBED_NEWS_MS.unasked);
    assert.equal(said.length, EMBED_NEWS_BEFORE_PRESS);
    news.post('change e', false, () => 'held');
    time.advance(60_000);
    assert.equal(said.length, EMBED_NEWS_BEFORE_PRESS);
    news.pressed();
    time.advance(EMBED_NEWS_MS.unasked);
    assert.equal(said.at(-1), 'held');
  });

  it('tries once more what the screen reader was too busy for', () => {
    const { time, said, news, busy } = newsDesk();
    busy(true);
    news.post('view', true, () => 'shown');
    time.advance(EMBED_NEWS_MS.settle);
    busy(false);
    time.advance(EMBED_NEWS_MS.apart);
    assert.deepEqual(said, ['shown']);
  });

  it('drops news that was taken back', () => {
    const { time, said, news } = newsDesk();
    news.post('view', true, () => 'shown');
    news.drop('view');
    time.advance(5_000);
    assert.deepEqual(said, []);
  });
});
