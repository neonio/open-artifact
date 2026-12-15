import assert from 'node:assert/strict';
import { afterEach, describe, it, mock } from 'node:test';
import { buildClock, filmSeconds } from '@openartifactsai/motion-core';
import { partsBehind, READY_POLL_MS, whenReady } from '../src/edit-tools/when-ready.ts';

const listed = (ids: string[]): unknown => ({ v: 1, stage: 'rough', scenes: ids.map((id) => ({ id, name: id, dur: 2 })) });
const clockOf = (ids: string[]) => buildClock(ids.map((key) => ({ key, name: key, dur: filmSeconds(2) })));

describe('waiting for the page', () => {
  afterEach(() => mock.timers.reset());

  it('acts at once when ready, and otherwise once it is, saying when it waits', () => {
    const seen: string[] = [];
    whenReady(() => true, () => seen.push('now'));
    assert.deepEqual(seen, ['now']);
    mock.timers.enable({ apis: ['setInterval'] });
    let ready = false;
    whenReady(() => ready, () => seen.push('later'), (on) => seen.push(on ? 'waits' : 'done'));
    mock.timers.tick(READY_POLL_MS * 3);
    assert.deepEqual(seen, ['now', 'waits']);
    ready = true;
    mock.timers.tick(READY_POLL_MS);
    assert.deepEqual(seen, ['now', 'waits', 'done', 'later']);
  });

  it('can be stopped before it acts', () => {
    mock.timers.enable({ apis: ['setInterval'] });
    let ready = false;
    let acted = false;
    const stop = whenReady(() => ready, () => (acted = true));
    stop();
    ready = true;
    mock.timers.tick(READY_POLL_MS * 2);
    assert.equal(acted, false);
  });

  it('counts the parts behind until they are the scenes listed', () => {
    const shown = clockOf(['a', 'b']);
    assert.equal(partsBehind(shown, listed(['a', 'b']), undefined), false);
    const placed = {
      v: 1,
      scenes: [
        { id: 'a', place: { was: 0, v: 1 } },
        { id: 'b', place: { was: 1, v: 0 } },
      ],
    };
    assert.equal(partsBehind(clockOf(['b', 'a']), listed(['a', 'b']), placed), false, 'a completed drag accepts the next split');
    assert.equal(partsBehind(shown, listed(['a', 'b']), placed), true, 'the previous stage still plays in source order');
    assert.equal(partsBehind(shown, listed(['b', 'a']), undefined), true, 'reordered in the file, not yet on show');
    assert.equal(partsBehind(shown, listed(['a']), undefined), true, 'a scene still on show was taken out');
    const hidden = { v: 1, scenes: [{ id: 'b', gone: { was: 2 } }] };
    assert.equal(partsBehind(clockOf(['a']), listed(['a', 'b']), hidden), false, 'a hidden scene is not on show');
    assert.equal(partsBehind(shown, 'not scenes', undefined), false, 'a file that does not read says nothing');
  });
});
