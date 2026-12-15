import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalizePages, type BoardContent, type BoardElement, type ClaimedArea, type PageId } from '@openartifactsai/whiteboard-core';
import {
  agentWorkPage,
  createPageTurner,
  noteRunChange,
  RUN_EXPIRY_MS,
  startRun,
  TURN_GIVE_UP_MS,
  TURN_QUIET_MS,
  type PageTurnerHost,
} from '../src/lib/agent-page.ts';

const shape = (id: string): BoardElement => ({ id, type: 'shape', kind: 'rect', x: 0, y: 0, w: 100, h: 60, color: 'blue' }) as BoardElement;

function content(items: Record<string, PageId>, pages: PageId[] = ['p1', 'p2', 'p3']): BoardContent {
  const paged: Record<string, PageId> = {};
  for (const [id, page] of Object.entries(items)) if (page !== 'p1') paged[id] = page;
  return {
    elements: Object.keys(items).map(shape),
    paged,
    pages: normalizePages(pages.map((id, at) => ({ id, name: `Page ${id}`, at }))),
  };
}

describe('where the agent works', () => {
  it('finds a page the agent claimed an area on', () => {
    const before = content({ a: 'p1', b: 'p2' });
    const run = startRun(before, []);
    const claim: ClaimedArea = { key: 'k', x: 0, y: 0, w: 10, h: 10, page: 'p2' };
    assert.equal(agentWorkPage(run, before, [claim], 'p1'), 'p2');
    assert.equal(agentWorkPage(run, before, [{ ...claim, page: 'p1' }], 'p1'), undefined, 'a claim on the page the person is on is no turn');
  });

  it('finds a claim by its first item', () => {
    const now = content({ a: 'p1', b: 'p2' });
    const run = startRun(now, []);
    assert.equal(agentWorkPage(run, now, [{ key: 'k', ids: ['b'] }], 'p1'), 'p2');
  });

  it('finds a new page with the agent’s items on it', () => {
    const before = content({ a: 'p1' }, ['p1', 'p2']);
    const run = startRun(before, []);
    const after = content({ a: 'p1', c: 'p3' }, ['p1', 'p2', 'p3']);
    assert.equal(agentWorkPage(run, after, [], 'p1'), 'p3');
    assert.equal(agentWorkPage(run, before, [], 'p1'), undefined);
  });

  it('leaves out what the person moved there themselves', () => {
    const before = content({ a: 'p1', b: 'p1' }, ['p1', 'p2']);
    const run = startRun(before, []);
    const moved = content({ a: 'p1', b: 'p3' }, ['p1', 'p2', 'p3']);
    noteRunChange(run, moved, false);
    assert.equal(agentWorkPage(run, moved, [], 'p1'), undefined);
  });
});

/** A host with a clock the test moves. */
function fakeHost(over: Partial<PageTurnerHost> = {}) {
  let now = 0;
  let timers: Array<{ at: number; run: () => void }> = [];
  const state = { working: false, open: 'p1' as PageId, found: undefined as PageId | null | undefined, occupied: false, lastEditAt: -Infinity, inView: true };
  const turned: PageId[] = [];
  const host: PageTurnerHost = {
    now: () => now,
    after(ms, run) {
      const timer = { at: now + ms, run };
      timers.push(timer);
      return () => {
        timers = timers.filter((each) => each !== timer);
      };
    },
    agentWorking: () => state.working,
    inView: () => state.inView,
    openPage: () => state.open,
    occupied: () => state.occupied,
    lastEditAt: () => state.lastEditAt,
    begin: () => undefined,
    find: () => state.found,
    turn: (page) => turned.push(page),
    ...over,
  };
  const advance = (ms: number): void => {
    const end = now + ms;
    for (;;) {
      const next = timers.filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at)[0];
      if (next === undefined) break;
      timers = timers.filter((timer) => timer !== next);
      now = next.at;
      next.run();
    }
    now = end;
  };
  return { host, state, turned, advance };
}

describe('turning to the agent’s page', () => {
  it('turns once the person has been still', () => {
    const { host, state, turned, advance } = fakeHost();
    const turner = createPageTurner(host);
    state.working = true;
    turner.agentChanged();
    state.lastEditAt = 0;
    advance(500);
    state.found = 'p2';
    turner.boardChanged(true);
    assert.deepEqual(turned, [], 'not while the person just edited');
    advance(TURN_QUIET_MS);
    assert.deepEqual(turned, ['p2']);
    turner.boardChanged(true);
    advance(TURN_QUIET_MS);
    assert.deepEqual(turned, ['p2'], 'once per run');
  });

  it('gives up when the person goes to another page', () => {
    const { host, state, turned, advance } = fakeHost();
    const turner = createPageTurner(host);
    state.working = true;
    turner.agentChanged();
    state.occupied = true;
    state.found = 'p2';
    turner.boardChanged(true);
    state.open = 'p3';
    advance(TURN_QUIET_MS * 2);
    assert.deepEqual(turned, []);
  });

  it('gives up after a minute of the person staying busy', () => {
    const { host, state, turned, advance } = fakeHost();
    const turner = createPageTurner(host);
    state.working = true;
    turner.agentChanged();
    state.occupied = true;
    state.found = 'p2';
    turner.boardChanged(true);
    advance(TURN_GIVE_UP_MS + 200);
    state.occupied = false;
    advance(TURN_QUIET_MS * 2);
    assert.deepEqual(turned, []);
  });

  it('stays put when the person already left the page', () => {
    const { host, state, turned, advance } = fakeHost();
    const turner = createPageTurner(host);
    state.working = true;
    turner.agentChanged();
    state.found = null;
    turner.boardChanged(true);
    state.found = 'p2';
    turner.boardChanged(true);
    advance(TURN_QUIET_MS * 2);
    assert.deepEqual(turned, [], 'the run is over');
  });

  it('ends the run half a minute after the agent stops', () => {
    const { host, state, turned, advance } = fakeHost();
    const turner = createPageTurner(host);
    state.working = true;
    turner.agentChanged();
    state.working = false;
    turner.agentChanged();
    advance(RUN_EXPIRY_MS + 1);
    state.found = 'p2';
    turner.boardChanged(true);
    advance(TURN_QUIET_MS * 2);
    assert.deepEqual(turned, []);
  });

  it('ignores changes while no run is on', () => {
    const { host, state, turned, advance } = fakeHost();
    const turner = createPageTurner(host);
    turner.agentChanged();
    state.found = 'p2';
    turner.boardChanged(true);
    advance(TURN_QUIET_MS * 2);
    assert.deepEqual(turned, []);
  });
});
