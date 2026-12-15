import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ChromeReport } from '@openartifactsai/protocol';
import { translate, type MessageKey } from '../src/lib/i18n.ts';
import { commentsButtonWords } from '../src/shell/labels.ts';
import { normalizeReport } from '../src/shell/model.ts';

type Comments = NonNullable<ChromeReport['comments']>;
const en = (key: MessageKey, vars?: Record<string, string | number>) => translate('en', key, vars);
const zh = (key: MessageKey, vars?: Record<string, string | number>) => translate('zh-CN', key, vars);
const base: Comments = { available: true, on: false, open: false, count: 0, pageButton: false };
const HINT = 'Select an element to comment, or draw on the artifact to show what you mean.';
const PEN = { cmd: 'comments_mode', on: true, tool: 'pen' };

describe('the comments button on a page that annotates', () => {
  it('says "Comment or mark" with C and a sentence under it, and is named the same way', () => {
    const words = commentsButtonWords({ ...base, annotate: true }, false, 'Claude', en);
    assert.deepEqual(words, {
      title: 'Comment or mark',
      shortcut: 'C',
      description: HINT,
      label: 'Comment or mark',
      ariaDescription: HINT,
      blocked: null,
      annotate: { command: PEN },
    });
  });

  it('folds the open count and new activity into the title', () => {
    assert.equal(commentsButtonWords({ ...base, annotate: true, count: 3 }, false, 'Claude', en).title, 'Comment or mark, 3 open');
    assert.equal(commentsButtonWords({ ...base, annotate: true, count: 120 }, false, 'Claude', en).title, 'Comment or mark, 99+ open');
    // The list is open: the count is in front of the person already.
    assert.equal(commentsButtonWords({ ...base, annotate: true, count: 3, open: true }, false, 'Claude', en).title, 'Comment or mark');
    const unread = commentsButtonWords({ ...base, annotate: true, count: 3, unread: true }, false, 'Claude', en);
    assert.equal(unread.title, 'Comment or mark, 3 open, new activity');
    assert.equal(unread.label, unread.title);
    assert.equal(unread.description, HINT);
  });

  it('says "Done commenting" with C while comment mode is on, without the sentence', () => {
    const words = commentsButtonWords({ ...base, annotate: true, on: true, count: 2 }, false, 'Claude', en);
    assert.equal(words.title, 'Done commenting');
    assert.equal(words.shortcut, 'C');
    assert.equal(words.description, undefined);
    assert.equal(words.label, 'Done commenting');
    assert.equal(words.ariaDescription, undefined);
    assert.deepEqual(words.annotate, { command: PEN });
  });

  it('says why when commenting is blocked, with Mark… off for the same reason', () => {
    const older = commentsButtonWords({ ...base, annotate: true, blocked: 'older_version' }, false, 'Claude', en);
    assert.equal(older.title, 'You can’t comment on an earlier version');
    assert.equal(older.blocked, older.title);
    assert.equal(older.shortcut, undefined);
    assert.equal(older.description, undefined);
    assert.equal(older.label, 'Comments');
    assert.equal(older.ariaDescription, older.title);
    assert.deepEqual(older.annotate, { command: PEN, off: older.title });
    const working = commentsButtonWords({ ...base, annotate: true, blocked: 'agent_working' }, false, 'Claude', en);
    assert.equal(working.annotate?.off, working.blocked);
    assert.ok(working.blocked?.includes('Claude'));
  });

  it('offers no marks to a view-only viewer, a reader, or a list-only button', () => {
    const viewOnly = commentsButtonWords({ ...base, annotate: true, viewOnly: true }, false, 'Claude', en);
    assert.equal(viewOnly.title, 'Commenting isn’t available with view-only access.');
    assert.equal(viewOnly.annotate, undefined);
    assert.equal(viewOnly.description, undefined);
    const reader = commentsButtonWords({ ...base, annotate: true, count: 2 }, true, 'Claude', en);
    assert.deepEqual(reader, { title: 'Comment, 2 open', label: 'Comments', ariaDescription: undefined, blocked: null });
    const listOnly = commentsButtonWords({ ...base, annotate: true, listOnly: true, count: 2 }, false, 'Claude', en);
    assert.deepEqual(listOnly, { title: 'Comments', label: 'Comments', ariaDescription: undefined, blocked: null });
  });

  it('speaks Chinese', () => {
    const words = commentsButtonWords({ ...base, annotate: true, count: 3 }, false, 'Claude', zh);
    assert.equal(words.title, '评论与标记，3 条未解决');
    assert.equal(words.description, '点选内容写评论，或直接在作品上画出你的意思。');
    assert.equal(zh('annotateMenu'), '标记…');
    assert.equal(en('annotateMenu'), 'Mark…');
  });
});

describe('the comments button on a page that does not annotate', () => {
  it('says what it always has', () => {
    assert.deepEqual(commentsButtonWords(base, false, 'Claude', en), { title: 'Comments', label: 'Comments', ariaDescription: undefined, blocked: null });
    assert.deepEqual(commentsButtonWords({ ...base, count: 4 }, false, 'Claude', en), { title: 'Comment, 4 open', label: 'Comments', ariaDescription: undefined, blocked: null });
    assert.deepEqual(commentsButtonWords({ ...base, on: true, count: 4 }, false, 'Claude', en), { title: 'Done commenting', label: 'Comments', ariaDescription: undefined, blocked: null });
    assert.deepEqual(commentsButtonWords({ ...base, count: 4, unread: true }, false, 'Claude', en), {
      title: 'Comment, 4 open, new activity',
      label: 'Comments',
      ariaDescription: 'Has unread comments',
      blocked: null,
    });
    const blocked = commentsButtonWords({ ...base, blocked: 'older_version' }, false, 'Claude', en);
    assert.equal(blocked.title, 'You can’t comment on an earlier version');
    assert.equal(blocked.annotate, undefined);
    assert.equal(commentsButtonWords({ ...base, annotate: false }, false, 'Claude', en).annotate, undefined);
  });
});

describe('the comments report', () => {
  it('keeps annotate as the page sent it', () => {
    const report = normalizeReport({ comments: { ...base, annotate: true, pins: 'shown' } });
    assert.equal(report.comments?.annotate, true);
    assert.equal(normalizeReport({ comments: base }).comments?.annotate, undefined);
  });
});
