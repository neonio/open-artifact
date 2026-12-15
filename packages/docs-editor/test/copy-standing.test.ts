import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Slice } from 'prosemirror-model';
import { EditorState, TextSelection } from 'prosemirror-state';
import { schema } from '../src/editor/schema.ts';
import { cutSuggested, dropSuggested, pasteRefusal, standingCopy } from '../src/suggest/copy.ts';

const text = (words: string, ...marks: [string, Record<string, unknown>?][]) => ({ type: 'text', text: words, marks: marks.map(([type, attrs]) => ({ type, attrs })) });
const docOf = (...content: unknown[]) => schema.nodeFromJSON({ type: 'doc', content });
const words = (slice: Slice) => slice.content.textBetween(0, slice.content.size, '|');

describe('a copy of words that hold suggestions', () => {
  const doc = docOf(
    { type: 'paragraph', content: [text('We meet on '), text('Monday', ['suggestDel', { suggestId: 's1' }]), text('Tuesday', ['suggestIns', { suggestId: 's1' }]), text('.', ['bold'])] },
    { type: 'paragraph', attrs: { suggestId: 's2', suggestOp: 'ins' }, content: [text('A whole new line.', ['suggestIns', { suggestId: 's2' }])] },
    { type: 'paragraph', content: [text('The end.')] },
  );

  it('leaves out what a suggestion adds, keeps what it crosses out as plain words, and keeps other marks', () => {
    const copy = standingCopy(doc.slice(0, doc.content.size));
    assert.equal(words(copy.slice), 'We meet on Monday.|The end.');
    assert.equal(copy.leftOut, true);
    assert.equal(copy.held, true);
    const marks = new Set<string>();
    copy.slice.content.descendants(node => {
      node.marks.forEach(mark => marks.add(mark.type.name));
      assert.equal(node.attrs.suggestId ?? null, null);
    });
    assert.deepEqual([...marks], ['bold']);
  });

  it('has nothing to copy when all of it is suggested', () => {
    const start = doc.child(0).nodeSize + 1;
    const copy = standingCopy(doc.slice(start, start + 'A whole new line.'.length));
    assert.equal(copy.held, false);
    assert.equal(copy.leftOut, true);
  });

  it('is the same slice in substance when nothing is suggested', () => {
    const start = doc.child(0).nodeSize + doc.child(1).nodeSize;
    const copy = standingCopy(doc.slice(start, doc.content.size));
    assert.equal(words(copy.slice), 'The end.');
    assert.equal(copy.leftOut, false);
  });
});

describe('cutting, pasting and dragging words that hold suggestions', () => {
  const doc = docOf(
    { type: 'paragraph', content: [text('We meet on '), text('Monday', ['suggestDel', { suggestId: 's1' }]), text('Tuesday', ['suggestIns', { suggestId: 's1' }]), text(' at noon.')] },
    { type: 'paragraph', content: [text('The end.')] },
  );
  const state = (from: number, to: number) => EditorState.create({ doc, selection: TextSelection.create(doc, from, to) });
  const first = (state: { doc: EditorState['doc'] }) => state.doc.child(0).textContent;
  const whole = [1, doc.child(0).nodeSize - 1] as const;
  const sliceOf = (from: number, to: number) => doc.slice(from, to);

  it('a cut copies as a copy would and takes only the words outside the suggestion from the page', () => {
    const made = cutSuggested(state(...whole));
    assert.ok(made?.tr);
    assert.equal(made.tr.doc.child(0).textContent, 'MondayTuesday');
    assert.equal(words(made.copy.slice), 'We meet on Monday at noon.');
    const onlyHeld = cutSuggested(state(1 + 'We meet on '.length, 1 + 'We meet on MondayTuesday'.length));
    assert.equal(onlyHeld?.tr, null);
    assert.equal(onlyHeld?.copy.held, true);
    const onlyAdded = cutSuggested(state(1 + 'We meet on Monday'.length, 1 + 'We meet on MondayTuesday'.length));
    assert.equal(onlyAdded?.copy.held, false);
    assert.equal(cutSuggested(state(doc.child(0).nodeSize + 1, doc.content.size - 1)), null);
  });

  it('a paste of a copy is refused over the suggestion it held, and once a suggestion it kept is decided', () => {
    const copies = [{ plain: 'We meet on Monday at noon.', ids: new Set(['s1']), kept: new Set(['s1']) }];
    assert.equal(pasteRefusal(doc, copies, 'We meet on  Monday at noon.', ...whole), 'pasteOver');
    const end = doc.content.size - 1;
    assert.equal(pasteRefusal(doc, copies, 'We meet on Monday at noon.', end, end), null);
    assert.equal(pasteRefusal(doc, copies, 'Something else.', ...whole), null);
    const decided = docOf({ type: 'paragraph', content: [text('We meet on Tuesday at noon.')] });
    assert.equal(pasteRefusal(decided, copies, 'We meet on Monday at noon.', 1, 1), 'pasteOfRejected');
  });

  it('a drag moves the unsuggested words and leaves the suggested ones, and a drag copy leaves out the added words', () => {
    const end = doc.content.size - 1;
    const moved = dropSuggested(state(...whole), sliceOf(...whole), end, true);
    assert.ok(moved && 'tr' in moved);
    assert.equal(moved.said, 'dragLeft');
    assert.equal(first(moved.tr), 'MondayTuesday');
    assert.equal(moved.tr.doc.child(1).textContent, 'The end.We meet on  at noon.');
    const copied = dropSuggested(state(...whole), sliceOf(...whole), end, false);
    assert.ok(copied && 'tr' in copied);
    assert.equal(copied.said, 'dragCopyLeft');
    assert.equal(copied.tr.doc.child(1).textContent, 'The end.We meet on Monday at noon.');
    const onlyAdded = [1 + 'We meet on Monday'.length, 1 + 'We meet on MondayTuesday'.length] as const;
    assert.deepEqual(dropSuggested(state(...onlyAdded), sliceOf(...onlyAdded), end, false), { said: 'dragCopyOnly' });
    assert.deepEqual(dropSuggested(state(...onlyAdded), sliceOf(...onlyAdded), end, true), { said: 'crossesPending' });
    assert.equal(dropSuggested(state(doc.child(0).nodeSize + 1, end), sliceOf(doc.child(0).nodeSize + 1, end), 1, true), null);
    assert.deepEqual(dropSuggested(state(end, end), sliceOf(...whole), 1, true), { said: 'dragGone' });
  });
});
