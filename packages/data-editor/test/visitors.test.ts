import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { Peer } from '@openartifactsai/runtime';
import { accept, decline, invite, leave, offTour, prompt, reconcile, visitors, type Visitor } from '../src/collaboration/visitors.ts';

const ada: Visitor = { id: 'a', kind: 'person', name: 'Ada', viewer: 'ada', color: '#002233', panel: 0, progress: 0 };
const bo: Visitor = { ...ada, id: 'b', viewer: 'bo', name: 'Bo' };
const request = { ...ada, leading: 200 };
const meet = (busy = false) => reconcile(offTour(), [request], 'me', busy, 202);

it('lists other readers with valid positions, ignoring the agent, unrelated state and malformed values', () => {
  const peer: Peer = { id: 'a', kind: 'person', name: 'Ada', state: { viewer: 'ada', data: { panel: 1, progress: 0.25 } } };
  const others = visitors([peer, { ...peer, id: 'me' }, { ...peer, id: 'agent', kind: 'agent' }, { ...peer, id: 'b', state: {} },
    { ...peer, id: 'bad key' }, { ...peer, id: 'c', state: { data: { panel: 0, progress: -1 } } }], 'me');
  assert.deepEqual(others.map(({ id, name, viewer, panel, progress }) => ({ id, name, viewer, panel, progress })),
    [{ id: 'a', name: 'Ada', viewer: 'ada', panel: 1, progress: 0.25 }]);
});

it('offers an invitation while typing and remembers a decline when the leader moves', () => {
  const busy = meet(true);
  assert.equal(busy.guide, null);
  assert.equal(prompt(busy), request);
  const no = decline(busy);
  const moved = reconcile(no, [{ ...request, progress: 0.25 }], 'me', false, 311);
  assert.equal(moved.guide, null);
  assert.equal(prompt(moved), null);
  const next = reconcile(moved, [{ ...request, leading: 441 }], 'me', false, 447);
  assert.equal(next.guide, null);
  assert.equal(prompt(next)?.leading, 441);
  const yes = accept(next, next.request!, 550);
  assert.equal(prompt(yes), null);
  assert.equal(yes.guide?.id, 'a');
  assert.equal(reconcile(yes, [ada], 'me', false, 560).guide, null);
});

it('lets someone stop immediately and limits automatic starts per person across tabs', () => {
  let active = meet();
  assert.equal(active.guide?.id, 'a');
  assert.equal(reconcile(leave(active), [{ ...request, leading: 209 }], 'me', false, 210).guide, null);
  for (let time = 300; time <= 500; time += 100) {
    active = reconcile(active, [ada], 'me', false, time - 1);
    active = reconcile(active, [{ ...ada, id: 'tab-' + time, leading: time }], 'me', false, time);
    assert.equal(active.guide !== null, time < 500);
  }
  assert.equal(prompt(active)?.leading, 500);
  assert.equal(reconcile(active, [{ ...ada, leading: 62_000 }], 'me', false, 62_000).guide?.viewer, 'ada');
  assert.equal(reconcile(active, [{ ...bo, leading: 512 }], 'me', false, 515).guide?.id, 'b');
});

it('tracks the active tab of someone picked manually and releases a missing or reciprocal guide', () => {
  const chosen = accept(offTour(), ada, 100);
  const other = { ...ada, id: 'a2', panel: 2 };
  assert.equal(reconcile(chosen, [{ ...ada, hidden: true }, other], 'me', false, 209).guide, other);
  assert.equal(reconcile(chosen, [bo], 'me', false, 211).guide, null);
  const back = { ...ada, follows: 'me' };
  assert.equal(reconcile(chosen, [back], 'me', false, 500).guide, back);
  assert.equal(reconcile(chosen, [back], 'me', false, 1700).guide, null);
});

it('resolves simultaneous invitations by serial then by peer id', () => {
  const leading = invite(meet(), true, 100);
  assert.equal(leading.leading, 201);
  assert.equal(leading.guide, null);
  assert.equal(reconcile(leading, [{ ...bo, leading: 201 }], 'z', false, 204).leading, 201);
  const latest = reconcile(leading, [{ ...bo, leading: 202 }], 'z', false, 204);
  assert.equal(latest.leading, 0);
  assert.equal(latest.guide?.id, 'b');
});
