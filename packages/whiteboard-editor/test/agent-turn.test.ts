/** The agent's turn: its phases, the items it changed, and what it says when it ends. */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BoardElement, NoteElement } from '@openartifactsai/whiteboard-core';
import { cursorSize, turnCursorSpot, type CursorView } from '../src/lib/turn-cursor.ts';
import { createTurn, TURN_FADE_MS, TURN_JUST_ENDED_MS, TURN_MARKS_MAX, TURN_QUIET_MS, turnDoneLine, type TurnResult } from '../src/lib/agent-turn.ts';

const note = (id: string, text = ''): NoteElement => ({ type: 'note', id, x: 0, y: 0, w: 100, h: 100, color: 'yellow', text, tilt: 0 });

function setup(initial: BoardElement[] = []) {
  let now = 0;
  const timers = new Map<number, { at: number; run: () => void }>();
  let next = 1;
  const agent = { working: false, waits: false };
  let elements: readonly BoardElement[] = initial;
  const ended: TurnResult[] = [];
  let began = 0;
  const turn = createTurn({
    elements: () => elements,
    working: () => agent.working,
    waits: () => agent.waits,
    showing: () => false,
    now: () => now,
    after(ms, run) {
      const id = next++;
      timers.set(id, { at: now + ms, run });
      return () => timers.delete(id);
    },
    began: () => void (began += 1),
    ended: (result) => void ended.push(result),
  });
  const advance = (ms: number): void => {
    const until = now + ms;
    for (;;) {
      const due = [...timers].filter(([, timer]) => timer.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].run();
    }
    now = until;
  };
  const write = (next: BoardElement[], byAgent = true): void => {
    const previous = elements;
    elements = next;
    turn.changed(previous, next, () => byAgent);
  };
  return { turn, agent, advance, write, ended, began: () => began };
}

describe("the agent's turn", () => {
  it('works, waits, and fades out once the agent has been quiet', () => {
    const { turn, agent, advance, began } = setup();
    agent.working = true;
    turn.activity();
    assert.equal(turn.state().phase, 'working');
    assert.equal(began(), 1);
    agent.waits = true;
    turn.activity();
    assert.equal(turn.state().phase, 'waits');
    agent.working = false;
    agent.waits = false;
    turn.activity();
    advance(TURN_QUIET_MS - 1);
    assert.equal(turn.state().phase, 'waits');
    advance(1);
    assert.equal(turn.state().phase, 'fading');
    assert.equal(turn.state().justEnded, true);
    advance(TURN_FADE_MS);
    assert.equal(turn.state().phase, 'rest');
    advance(TURN_JUST_ENDED_MS);
    assert.equal(turn.state().justEnded, false);
  });

  it('frames the existing items the agent changed, at most a few, and counts each change', () => {
    const items = Array.from({ length: TURN_MARKS_MAX + 2 }, (_, index) => note(`n${index}`));
    const { turn, agent, write } = setup(items);
    agent.working = true;
    turn.activity();
    write(items.map((item) => ({ ...item, text: 'changed' })));
    assert.equal(turn.state().marks.length, TURN_MARKS_MAX);
    assert.equal(turn.state().at, `n${TURN_MARKS_MAX + 1}`);
    write(items.map((item, index) => (index === 0 ? { ...item, text: 'again' } : { ...item, text: 'changed' })));
    assert.equal(turn.state().times.get('n0'), 2);
    assert.equal(turn.state().marks.at(-1), 'n0');
  });

  it('leaves the items others change alone', () => {
    const { turn, agent, write } = setup([note('a')]);
    agent.working = true;
    turn.activity();
    write([note('a', 'by someone')], false);
    assert.deepEqual(turn.state().marks, []);
    write([note('a', 'by the agent')]);
    assert.deepEqual(turn.state().marks, ['a']);
    turn.disown(['a']);
    assert.deepEqual(turn.state().marks, []);
    assert.equal(turn.state().times.size, 0);
  });

  it('says how many items the agent added, or updated', () => {
    const { turn, agent, advance, write, ended } = setup([note('a')]);
    agent.working = true;
    turn.activity();
    write([note('a'), note('b'), note('c')]);
    agent.working = false;
    turn.activity();
    advance(TURN_QUIET_MS);
    assert.deepEqual(ended, [{ count: 2, onlyAdded: true }]);
    agent.working = true;
    turn.activity();
    write([note('a', 'x'), note('b'), note('c'), note('d')]);
    agent.working = false;
    turn.activity();
    advance(TURN_QUIET_MS);
    assert.deepEqual(ended[1], { count: 2, onlyAdded: false });
  });

  it('words', () => {
    assert.equal(turnDoneLine('Agent', { count: 1, onlyAdded: true }), 'The agent added 1 item');
    assert.equal(turnDoneLine('Pal', { count: 3, onlyAdded: false }), 'Pal updated 3 items');
  });
});

describe("where the agent's cursor sits", () => {
  const view: CursorView = { x: 0, y: 0, zoom: 1, width: 1000, height: 800, top: 0, bottom: 0 };
  const size = { w: 100, h: 26 };
  const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

  it('sits inside the lower right of an item with room, and hangs from the corner of a small one', () => {
    assert.deepEqual(turnCursorSpot({ x: 100, y: 100, w: 300, h: 200 }, 'item', size, [], view), { x: 292, y: 266 });
    assert.deepEqual(turnCursorSpot({ x: 100, y: 100, w: 40, h: 30 }, 'item', size, [], view), { x: 124, y: 115 });
  });

  it('stays in view, and moves off an item it would cover', () => {
    const edge = turnCursorSpot({ x: 900, y: 700, w: 40, h: 30 }, 'item', size, [], view);
    assert.deepEqual(edge, { x: 892, y: 715 });
    const neighbour = { x: 120, y: 110, w: 200, h: 100 };
    const spot = turnCursorSpot({ x: 100, y: 100, w: 40, h: 30 }, 'item', size, [neighbour], view);
    assert.ok(spot !== undefined && !overlaps(neighbour, { ...spot, w: 100, h: 26 }), `covers its neighbour at ${JSON.stringify(spot)}`);
  });

  it('sits in the middle of claimed ground, and in an open spot when waiting with nothing in view', () => {
    assert.deepEqual(turnCursorSpot({ x: 0, y: 0, w: 400, h: 200 }, 'ground', size, [], view), { x: 150, y: 87 });
    const middle = { x: 400, y: 300, w: 200, h: 200 };
    const free = turnCursorSpot(undefined, 'free', size, [middle], view);
    assert.ok(free !== undefined && !overlaps(middle, { ...free, w: 100, h: 26 }));
    assert.equal(turnCursorSpot(undefined, 'item', size, [], view), undefined);
  });

  it('sizes the label by its words', () => {
    assert.deepEqual(cursorSize(5), { w: 71, h: 36 });
    assert.equal(cursorSize(500).w, 260);
  });
});
