/**
 * Tests of the comments controller's optional adapter hooks (the editor's
 * own text check, detail, delete permission, agent requests and hearing of
 * threads) and of stopping it.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CommentsCapability, CommentThread } from '@openartifactsai/runtime';
import { COMMENT_TEXT_BYTES, COMMENT_TOO_LONG, commentTextBytes, createComments, type CommentsAdapter } from '../src/index.ts';

const thread = (id: string, anchor: string): CommentThread =>
  ({
    id,
    anchor,
    label: anchor,
    location: {},
    status: 'open',
    messages: [{ id: `${id}m`, author: { id: 'u', name: 'Ana', kind: 'person' }, at: new Date(0).toISOString(), text: 'hi' }],
  }) as unknown as CommentThread;

/** A fake capability recording calls; `change` plays a change from the host. */
function fakeCapability(initial: CommentThread[]) {
  const calls: string[] = [];
  let listener: ((threads: CommentThread[]) => void) | null = null;
  const capability = {
    list: async () => initial,
    create: async (input: { anchor: string; detail?: string; text: string }) => (calls.push(`create ${input.anchor} ${input.detail ?? '-'} ${input.text}`), thread('new', input.anchor)),
    reply: async (id: string, text: string) => (calls.push(`reply ${id} ${text}`), thread(id, 'x')),
    setResolved: async (id: string) => (calls.push(`resolve ${id}`), thread(id, 'x')),
    move: async (id: string, anchor: string) => (calls.push(`move ${id}`), thread(id, anchor)),
    edit: async (id: string) => (calls.push(`edit ${id}`), thread(id, 'x')),
    remove: async (id: string) => void calls.push(`remove ${id}`),
    sendToAgent: async (id: string) => (calls.push(`send ${id}`), thread(id, 'x')),
    onChange: (fn: (threads: CommentThread[]) => void) => {
      listener = fn;
      return () => {
        listener = null;
      };
    },
  } as unknown as CommentsCapability;
  return { capability, calls, change: (threads: CommentThread[]) => listener?.(threads) };
}

function adapter(overrides: Partial<CommentsAdapter<string>> = {}): CommentsAdapter<string> {
  return {
    parse: (text) => text,
    serialize: (anchor) => anchor,
    label: (anchor) => `on ${anchor}`,
    canComment: () => true,
    canSendToAgent: () => true,
    ...overrides,
  };
}

describe('comments adapter hooks', () => {
  it('checks text the editor’s way, stores a detail and resolves whether a write was saved', async () => {
    const comments = createComments(adapter({ checkText: (text) => (text.length > 5 ? undefined : text.trim()), detail: (anchor) => `about ${anchor}` }));
    const fake = fakeCapability([]);
    await comments.start(fake.capability);
    assert.equal(await comments.create('A', 'far too long'), false);
    assert.equal(await comments.create('A', ' ok '), true);
    assert.deepEqual(fake.calls, ['create A about A ok']);
    assert.equal(await comments.reply('new', 'no, too long'), false);
    assert.equal(await comments.reply('new', 'yes'), true);
  });

  it('keeps the default text check without one', async () => {
    const comments = createComments(adapter());
    const fake = fakeCapability([]);
    await comments.start(fake.capability);
    assert.equal(await comments.create('A', '   '), false);
    assert.equal(fake.calls.length, 0);
  });

  it('refuses a comment over the UTF-8 byte limit by default, with the draft kept and nothing cut', async () => {
    const told: string[] = [];
    const comments = createComments(adapter({ notify: (message) => void told.push(message.title) }));
    const fake = fakeCapability([]);
    await comments.start(fake.capability);
    comments.store.getState().setDraftText('draft');
    // Exactly COMMENT_TEXT_BYTES: the emoji is 4 bytes and 2 UTF-16 units.
    const fits = 'Make it blue 🟦'.padStart(COMMENT_TEXT_BYTES - 2, 'x');
    assert.equal(commentTextBytes(fits), COMMENT_TEXT_BYTES);
    // 1,366 CJK characters are 4,098 bytes, though far under 4,096 UTF-16 units.
    const wide = '蓝'.repeat(Math.ceil((COMMENT_TEXT_BYTES + 1) / 3));
    for (const text of [`${fits}!`, wide]) {
      assert.equal(await comments.create('A', text), false);
      assert.equal(await comments.reply('t', text), false);
    }
    assert.deepEqual(told, Array(4).fill(COMMENT_TOO_LONG));
    assert.equal(fake.calls.length, 0);
    assert.equal(comments.store.getState().draftText, 'draft');
    assert.equal(await comments.create('A', ` ${fits}\n`), true);
    assert.deepEqual(fake.calls, [`create A - ${fits}`]);
  });

  it('keeps the saved comment once without reopening a card closed during the write', async () => {
    const comments = createComments(adapter());
    const fake = fakeCapability([]);
    await comments.start(fake.capability);
    const state = comments.store.getState;
    state().setDraft('A');
    state().setDraftText('On the title');
    const posted = comments.create('A', 'On the title');
    assert.deepEqual(state().writing, ['new']);
    // The host can announce the thread before it answers the write.
    fake.change([thread('new', 'A')]);
    state().setDraft(null);
    assert.equal(await posted, true);
    assert.deepEqual(state().threads.map(t => t.id), ['new']);
    assert.equal(state().active, null);
    assert.deepEqual(state().writing, []);
  });

  it('leaves a later draft alone even on the same spot and still hands off the posted comment', async () => {
    const comments = createComments(adapter());
    const fake = fakeCapability([]);
    await comments.start(fake.capability);
    const state = comments.store.getState;
    state().setDraft('A');
    state().setDraftText('Wider');
    state().setSendNew(true);
    const posted = comments.create('A', 'Wider', { send: true });
    state().setDraft(null);
    state().setDraft('A');
    state().setDraftText('Wider');
    state().setSendNew(true);
    assert.equal(await posted, true);
    assert.deepEqual(fake.calls, ['create A - Wider', 'send new']);
    assert.equal(state().active, null);
    assert.equal(state().draft, 'A');
    assert.equal(state().draftText, 'Wider');
    assert.equal(state().sendNew, true);
  });

  it('keeps the thread opened after posting and opens a new post normally when left alone', async () => {
    const comments = createComments(adapter());
    const fake = fakeCapability([thread('old', 'B')]);
    await comments.start(fake.capability);
    const state = comments.store.getState;
    state().setDraft('A');
    const posted = comments.create('A', 'First');
    state().setActive('old');
    assert.equal(await posted, true);
    assert.equal(state().active, 'old');

    state().setDraft('C');
    state().setDraftText('Second');
    const next = comments.create('C', 'Second');
    fake.change([thread('old', 'B'), thread('new', 'C')]);
    assert.equal(await next, true);
    assert.equal(state().active, 'new');
    assert.equal(state().draft, null);
    assert.equal(state().draftText, '');
  });

  it('deletes only for those the adapter allows', async () => {
    let may = false;
    const comments = createComments(adapter({ canRemove: () => may }));
    const t = thread('t1', 'A');
    const fake = fakeCapability([t]);
    await comments.start(fake.capability);
    assert.equal(comments.canRemove(t), false);
    await comments.remove('t1');
    assert.deepEqual(fake.calls, []);
    may = true;
    await comments.remove('t1');
    assert.deepEqual(fake.calls, ['remove t1']);
    // Permission to comment alone does not grant deletion, even on one's own message.
    const limited = createComments(adapter({ viewerName: () => 'Ana' }));
    await limited.start(fake.capability);
    assert.equal(limited.canRemove(t), false);
    await limited.remove(t.id, t.messages[0]!.id);
    assert.deepEqual(fake.calls, ['remove t1']);
  });

  it('checks the current thread before resolving, moving, deleting or editing', async () => {
    const own = thread('mine', 'A');
    const other = thread('other', 'B');
    const mayManage = (t: CommentThread) => t.id === own.id;
    const comments = createComments(adapter({ viewerName: () => 'Ana', canRemove: mayManage, canResolve: mayManage, canEdit: () => false }));
    const fake = fakeCapability([own, other]);
    await comments.start(fake.capability);
    assert.equal(comments.canEdit(own.messages[0]!.author), false);
    assert.equal(await comments.edit(own.id, own.messages[0]!.id, 'changed'), false);
    assert.equal(comments.canResolve(other), false);
    assert.equal(comments.canRemove(other), false);
    await comments.resolve(other.id, true);
    assert.equal(await comments.move(other.id, 'C'), false);
    await comments.remove(other.id);
    assert.deepEqual(fake.calls, []);
    await comments.resolve(own.id, true);
    assert.equal(await comments.move(own.id, 'C'), true);
    await comments.remove(own.id);
    assert.deepEqual(fake.calls, ['resolve mine', 'move mine', 'remove mine']);
  });

  it('keeps a reply to a resolved thread when the viewer may not reopen it', async () => {
    const closed: CommentThread = { ...thread('other', 'B'), status: 'resolved' };
    const comments = createComments(adapter({ canResolve: () => false }));
    const fake = fakeCapability([closed]);
    fake.capability.reply = async () => closed;
    await comments.start(fake.capability);
    assert.equal(await comments.reply(closed.id, 'ok'), true);
    assert.deepEqual(fake.calls, []);
    assert.equal(comments.store.getState().threads[0]!.status, 'resolved');
  });

  it('hands threads to the agent through the adapter when it has a way', async () => {
    const sent: string[] = [];
    const comments = createComments(adapter({ sendToAgent: async (t, anchor) => (sent.push(`${t.id} ${anchor}`), true) }));
    const fake = fakeCapability([thread('t1', 'A')]);
    await comments.start(fake.capability);
    assert.equal(await comments.sendToAgent('t1'), true);
    assert.deepEqual(sent, ['t1 A']);
    assert.deepEqual(fake.calls, [], 'the capability is not called directly');
    assert.equal(await comments.sendToAgent('gone'), false);
  });

  it('sends every open thread at once, with one notice', async () => {
    const notices: string[] = [];
    const comments = createComments(adapter({ notify: (m) => void notices.push(m.title) }));
    const fake = fakeCapability([thread('t1', 'A'), thread('t2', 'B'), thread('t3', 'C')]);
    // Each send stays pending until all three have started: one after another, this would never finish.
    const started: Array<() => void> = [];
    const send = fake.capability.sendToAgent;
    fake.capability.sendToAgent = (id) =>
      new Promise<void>((go) => {
        started.push(go);
        if (started.length === 3) for (const next of started) next();
      }).then(() => send(id));
    await comments.start(fake.capability);
    await comments.sendAllToAgent();
    assert.deepEqual(fake.calls, ['send t1', 'send t2', 'send t3']);
    assert.equal(notices.length, 1, 'one "Sent to" notice for all of them');
  });

  it('tells the adapter of every thread it hears of, until stopped', async () => {
    const heard: string[] = [];
    const comments = createComments(adapter({ heard: (threads) => void heard.push(threads.map((t) => t.id).join(',')) }));
    const fake = fakeCapability([thread('t1', 'A'), thread('t2', 'B')]);
    await comments.start(fake.capability);
    await comments.reply('t1', 'hey');
    fake.change([thread('t1', 'A')]);
    assert.deepEqual(heard, ['t1,t2', 't1', 't1']);
    comments.stop();
    fake.change([]);
    assert.equal(comments.store.getState().threads.length, 1, 'changes after stop are ignored');
  });

  it('starts threads the editor’s own way when the adapter has one, marks and their words included', async () => {
    const posted: Array<{ anchor: string; text: string; detail?: string; marks?: number }> = [];
    const comments = createComments(
      adapter({
        create: async (anchor, text, options) => {
          posted.push({ anchor, text, ...(options?.detail ? { detail: options.detail } : {}), ...(options?.annotation ? { marks: options.annotation.marks.length } : {}) });
          return anchor !== 'refused';
        },
      }),
    );
    const fake = fakeCapability([]);
    await comments.start(fake.capability);
    const annotation = { version: 1 as const, space: { kind: 'doc', unit: 'px' }, frame: { x: 0, y: 0, w: 10, h: 10 }, marks: [{ kind: 'rect' as const, color: '#e5484d', width: 4, x1: 0, y1: 0, x2: 10, y2: 10 }] };
    assert.equal(await comments.create('A', '', { annotation, detail: '1. red box' }), true);
    assert.equal(await comments.create('refused', 'hi'), false);
    assert.deepEqual(posted, [{ anchor: 'A', text: '', detail: '1. red box', marks: 1 }, { anchor: 'refused', text: 'hi' }]);
    assert.deepEqual(fake.calls, [], 'the capability is not written to by the kit');
  });
});
