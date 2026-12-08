/**
 * The Ask pane after the owner session took what waited in its inbox (`wake/state` with `via: "taken"`): every message
 * of this tab that was waiting is delivered now, kept that way across a reload; delivered, drafted and failed ones stay
 * as they were. Before, a message that went to the inbox showed "waiting for the session" for as long as the tab lived.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { appendSent, deliveryOfState, isWorking, ownerState, parseSent, sentAfterRequests, takenSent, type Owner, type SentMessage } from '../src/shell/model.ts';

test('taken: waiting messages become delivered, the others stay', () => {
  const list: SentMessage[] = [
    { text: 'a', at: '1', delivery: 'inbox' },
    { text: 'b', at: '2', delivery: 'delivered' },
    { text: 'c', at: '3', delivery: 'failed' },
    { text: 'd', at: '4', delivery: 'drafted' },
    { text: 'e', at: '5', delivery: 'inbox' },
  ];
  const next = takenSent(list);
  assert.deepEqual(next.map((m) => m.delivery), ['delivered', 'delivered', 'failed', 'drafted', 'delivered']);
  assert.deepEqual(parseSent(JSON.stringify(next)), next, 'kept across a reload');
});

test('taken with nothing waiting returns the same list (no store update)', () => {
  const list: SentMessage[] = [{ text: 'b', at: '2', delivery: 'delivered' }];
  assert.equal(takenSent(list), list);
});

// 2026-12-03 (#120): "the session took something" moved every waiting message of the tab, also one the session never
// had. A message the host follows by id is shown as the host says that request stands, and by nothing else.
test('a message with an id follows its own request: another one being taken does not move it', () => {
  const list: SentMessage[] = [
    { text: 'first', at: '1', delivery: 'inbox', id: 'ask_1' },
    { text: 'second', at: '2', delivery: 'inbox', id: 'ask_2' },
    { text: 'from an older host', at: '3', delivery: 'inbox' },
  ];
  // The session took its inbox, where only the first was (the second went to another session's, say).
  assert.deepEqual(takenSent(list).map((m) => m.delivery), ['inbox', 'inbox', 'delivered'], 'only the one without an id goes by the old signal');
  const taken = sentAfterRequests(list, [{ id: 'ask_1', state: 'taken' }]);
  assert.deepEqual(taken.map((m) => m.delivery), ['delivered', 'inbox', 'inbox']);
  // Put back: it waits again. Then the whole list, as the artifact's view gives it after a reload.
  assert.deepEqual(sentAfterRequests(taken, [{ id: 'ask_1', state: 'waiting' }]).map((m) => m.delivery), ['inbox', 'inbox', 'inbox']);
  const whole = sentAfterRequests(list, [
    { id: 'ask_1', state: 'done' },
    { id: 'ask_2', state: 'failed' },
    { id: 'someone-elses', state: 'taken' },
  ]);
  assert.deepEqual(whole.map((m) => m.delivery), ['delivered', 'failed', 'inbox']);
  assert.equal(whole[0]?.settled, 'done');
  assert.deepEqual(parseSent(JSON.stringify(whole)), whole, 'the id and settled state are kept across a reload');
});

test('each state as the pane shows it; nothing named, nothing changes', () => {
  assert.deepEqual(
    (['waiting', 'taken', 'drafted', 'done', 'stopped', 'failed'] as const).map(deliveryOfState),
    ['inbox', 'delivered', 'drafted', 'delivered', 'delivered', 'failed'],
  );
  const list: SentMessage[] = [{ text: 'a', at: '1', delivery: 'inbox', id: 'ask_1' }];
  assert.equal(sentAfterRequests(list, []), list);
  assert.equal(sentAfterRequests(list, [{ id: 'other', state: 'done' }]), list);
  assert.equal(sentAfterRequests(list, [{ id: 'ask_1', state: 'waiting' }]), list, 'the same state: the same list (no store update)');
});

test('agent replies and hydrated Ask history sync from requests and survive reload; wakes/working drive ownerState', () => {
  const initial: SentMessage[] = [{ text: 'brand 换成 Open Artifacts', at: '2026-12-07T15:12:59Z', delivery: 'inbox', id: 'ask_1' }];
  const answered = sentAfterRequests(initial, [
    {
      id: 'ask_1',
      kind: 'request',
      state: 'done',
      at: '2026-12-07T15:12:59Z',
      text: 'brand 换成 Open Artifacts',
      reply: '已完成品牌与链接更新。',
      repliedAt: '2026-12-07T15:15:50Z',
    },
  ]);
  assert.equal(answered[0]?.delivery, 'delivered');
  assert.equal(answered[0]?.settled, 'done');
  assert.equal(answered[0]?.reply, '已完成品牌与链接更新。');
  assert.equal(answered[0]?.repliedAt, '2026-12-07T15:15:50Z');
  assert.equal(sentAfterRequests(answered, [{ id: 'ask_1', state: 'done', reply: '已完成品牌与链接更新。', repliedAt: '2026-12-07T15:15:50Z' }]), answered);
  assert.deepEqual(parseSent(JSON.stringify(answered)), answered);

  // New tab / restarted Desktop (`list` is empty): hydrates Ask exchanges from the daemon's requests.
  const hydrated = sentAfterRequests([], [
    {
      id: 'ask_1',
      kind: 'request',
      state: 'done',
      at: '2026-12-07T15:12:59Z',
      text: 'brand 换成 Open Artifacts',
      reply: '已完成品牌与链接更新。',
      repliedAt: '2026-12-07T15:15:50Z',
    },
    { id: 't_comment', kind: 'thread', state: 'done', at: '2026-12-07T15:16:00Z' },
  ]);
  assert.equal(hydrated.length, 1);
  assert.equal(hydrated[0]?.text, 'brand 换成 Open Artifacts');
  assert.equal(hydrated[0]?.reply, '已完成品牌与链接更新。');

  // Hook/nudge session presence: idle when `wakes` is true, working when `working` is true, offline otherwise.
  const offlineHook: Owner = { harness: 'antigravity', session: 's1', workspace: '/w', live: false, status: 'offline' };
  assert.equal(ownerState(offlineHook, {}), 'offline');
  assert.equal(ownerState({ ...offlineHook, wakes: true }, {}), 'idle');
  assert.equal(isWorking({ ...offlineHook, working: true }, {}), true);
  assert.equal(ownerState({ ...offlineHook, working: true }, {}), 'working');
});

test("a request the host named before the send's answer is shown once", () => {
  // 2026-12-07: `request/state` (with what was sent) comes as soon as the request waits; the send's answer comes after
  // the wake merge window. The pane showed the message twice, and the agent's reply under each.
  const heard = sentAfterRequests([], [{ id: 'ask_1', kind: 'request', state: 'taken', at: '2026-12-07T19:16:46.001Z', text: 'Rename the brand' }]);
  assert.equal(heard.length, 1);
  const sent = appendSent(heard, { text: 'Rename the brand', at: '2026-12-07T19:16:47.512Z', delivery: 'inbox', id: 'ask_1' });
  assert.equal(sent, heard, 'the same list: nothing added');
  assert.equal(sent[0]?.delivery, 'delivered', 'what the host said is kept, not the older answer of the send');

  const replied = sentAfterRequests(sent, [{ id: 'ask_1', state: 'done', reply: 'Renamed it.' }]);
  assert.deepEqual(replied.map((m) => m.reply), ['Renamed it.']);

  // Another request, and a message the host does not follow by id, are added as before.
  assert.equal(appendSent(sent, { text: 'Shorter ending', at: '2026-12-07T19:17:40.929Z', delivery: 'inbox', id: 'ask_2' }).length, 2);
  const noIds: SentMessage[] = [{ text: 'Same words', at: '2026-12-07T19:18:00Z', delivery: 'delivered' }];
  assert.equal(appendSent(noIds, { text: 'Same words', at: '2026-12-07T19:18:01Z', delivery: 'delivered' }).length, 2);
});
