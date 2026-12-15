import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { history, undo } from 'prosemirror-history';
import { EditorState, TextSelection } from 'prosemirror-state';
import type { CommentThread } from '@openartifactsai/runtime';
import { schema } from '../src/editor/schema.ts';
import { applyWording, passageOf, uniqueQuote } from '../src/writing/passage.ts';
import { previousVisit, turnOf } from '../src/writing/activity.ts';
import { ask, makePrompt, parseAnswer, READING, requestFailure, UNFINISHED, WRITING } from '../src/writing/requests.ts';

const page = (text: string) => {
  const doc = schema.node(
    'doc',
    {},
    text.split('\n').map((line, i) => schema.node('paragraph', { bid: 'p' + i }, line ? schema.text(line, [schema.mark('bold')]) : undefined)),
  );
  return EditorState.create({ doc, selection: TextSelection.create(doc, 1, doc.content.size - 1), plugins: [history()] });
};

describe('working with a passage', () => {
  it('keeps paragraph identities, inline marks, spacing, and one undo step', () => {
    const state = page('Alpha  \nBeta');
    const passage = passageOf(state, false)!;
    assert.deepEqual(
      passage.lines.map(line => line.text),
      ['Alpha  ', 'Beta'],
    );
    const next = state.apply(applyWording(state, passage, ['One', 'Two'])!);
    assert.equal(next.doc.child(0).textContent, 'One  ');
    assert.equal(next.doc.child(1).attrs.bid, 'p1');
    assert.equal(next.doc.child(1).firstChild?.marks[0]?.type.name, 'bold');
    assert.ok(undo(next, tr => assert.ok(next.apply(tr).doc.eq(state.doc))));
  });

  it('leaves stale or malformed replacements alone', () => {
    const state = page('Alpha');
    const passage = passageOf(state, false)!;
    assert.equal(applyWording(state.apply(state.tr.insertText('!', 2)), passage, ['Beta']), null);
    assert.equal(applyWording(state, passage, ['One', 'Two']), null);
    assert.equal(applyWording(state, passage, ['One\nTwo']), null);
    assert.equal(applyWording(state, passage, [' ']), null);
  });

  it('keeps chips and suggested words out of rewrites', () => {
    const state = page('Alpha');
    for (const item of [schema.node('date', { value: '2026-03-31' }), schema.text('ABC', [schema.mark('suggestIns', { suggestId: 'abc' })])]) {
      const doc = state.tr.insert(2, item).doc;
      assert.equal(passageOf(EditorState.create({ doc, selection: TextSelection.create(doc, 1, doc.content.size - 1) }), false), null);
    }
  });

  it('inserts at a caret, including on an empty line', () => {
    for (const text of ['', 'One.', '一。']) {
      const state = page(text);
      const atEnd = state.apply(state.tr.setSelection(TextSelection.create(state.doc, text.length + 1)));
      const passage = passageOf(atEnd, true)!;
      const edited = atEnd.apply(applyWording(atEnd, passage, [text === '一。' ? '二。' : 'Two.'])!);
      assert.equal(edited.doc.textContent, text === '一。' ? '一。二。' : text ? 'One. Two.' : 'Two.');
    }
  });

  it('locates a review note only on a unique quote', () => {
    const { doc } = page('Word.\nA word with Word.');
    assert.deepEqual(uniqueQuote(doc, 'word'), { from: 10, to: 14 });
    assert.equal(uniqueQuote(doc, 'Word'), null);
    assert.equal(uniqueQuote(doc, 'Missing'), null);
  });
});

describe('private writing and review requests', () => {
  it('keeps document material separate from instructions and rejects incomplete output', () => {
    for (const tool of Object.keys(WRITING) as (keyof typeof WRITING)[]) {
      const input = { passage: ['{"title":"About"}'], request: 'In French' };
      assert.deepEqual(JSON.parse(makePrompt(tool, input).split('\n').at(-1)!), input);
      assert.equal(parseAnswer(tool, '{"versions":[{"lines":["only one"]}]}', 2), null);
      assert.equal(parseAnswer(tool, '{"versions":[{"lines":[""]}]}', 1), null);
    }
    assert.equal(parseAnswer('versions', '{"versions":[{"lines":["one"]}]}', 1), null);
    assert.deepEqual(parseAnswer('versions', '{"versions":[{"lines":["one"]},{"lines":["two"]}]}', 1), {
      versions: [
        { title: '', lines: ['one'] },
        { title: '', lines: ['two'] },
      ],
    });
    for (const tool of Object.keys(READING) as (keyof typeof READING)[]) {
      assert.deepEqual(parseAnswer(tool, '{"notes":[{"text":"Check the date."}]}', 0), { notes: [{ title: '', quote: '', text: 'Check the date.' }] });
      assert.equal(parseAnswer(tool, '{"notes":[{"text":{}}]}', 0), null);
    }
  });

  it('reports missing permission and oversized input without exposing a provider error', () => {
    assert.match(requestFailure({ code: 'not_granted' }), /permission/);
    assert.match(requestFailure({ code: 'prompt_too_large' }), /shorter passage/);
    assert.doesNotMatch(requestFailure(new Error('private detail')), /private detail/);
  });

  it('ignores replies after Stop and partial output from the model', async () => {
    const stop = new AbortController();
    const reply = { text: '{"notes":[]}', truncated: false, modelTierApplied: 'default' as const };
    const result = ask(async () => reply, 'review', {}, stop.signal);
    stop.abort();
    await assert.rejects(result, { name: 'AbortError' });
    await assert.rejects(
      ask(async () => ({ ...reply, truncated: true }), 'review', {}, new AbortController().signal),
      { message: UNFINISHED },
    );
  });

  it('keeps only a revision and time for catch-up and sorts open threads by the latest assignment', () => {
    assert.equal(previousVisit(null), null);
    assert.equal(previousVisit('now/42'), null);
    assert.deepEqual(previousVisit('2500/42'), { at: 2500, rev: 42 });
    const thread: CommentThread = {
      id: 't',
      label: 'date',
      location: {},
      anchor: '',
      status: 'open',
      messages: [{ id: '1', author: { name: 'Liam', kind: 'person' }, at: '', text: 'Which date?', assignee: 'Ava' }],
    };
    assert.equal(turnOf(thread, 'Ava'), 'you');
    assert.equal(turnOf(thread, 'Liam'), 'others');
    assert.equal(turnOf({ ...thread, status: 'resolved' }, 'Ava'), null);
  });
});
