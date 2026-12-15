import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EditorState, type Transaction } from 'prosemirror-state';
import type { EditorView } from 'prosemirror-view';
import { foldedIds, foldKey, foldPlugin } from '../src/editor/fold.ts';
import { useEditor } from '../src/editor/format.ts';
import { schema } from '../src/editor/schema.ts';
import { headingAtScroll, headingsOf, jumpToHeading } from '../src/tabs/outline.ts';

const heading = (level: number, bid: string, words = bid) =>
  schema.nodes.paragraph!.create({ heading: level, bid }, schema.text(words));

describe('tab outline', () => {
  it('keeps the title and nonempty headings through level three', () => {
    const doc = schema.nodes.doc!.create(null, [
      heading(4, 'title'),
      heading(2, 'start', '  First   section '),
      heading(3, 'next'),
      heading(4, 'detail'),
      heading(1, 'empty', '   '),
      heading(1, 'end'),
    ]);
    assert.deepEqual(headingsOf(doc).map(h => h.text), ['title', 'First section', 'next', 'end']);
  });

  it('marks the first heading at the top and the last at the bottom, even when it cannot reach the top quarter', () => {
    const headings = headingsOf(schema.nodes.doc!.create(null, [heading(1, 'a'), heading(2, 'b')]));
    const pane = { scrollTop: 0, clientHeight: 800, scrollHeight: 1300 };
    assert.equal(headingAtScroll([], pane, () => 0), null);
    assert.equal(headingAtScroll(headings, pane, () => 120), 'a');
    assert.equal(headingAtScroll(headings, { ...pane, scrollTop: 498 }, () => 460), 'b');
    assert.equal(headingAtScroll(headings, { ...pane, scrollHeight: 805, scrollTop: 5 }, () => 460), 'a');
  });

  it('tracks a zoomed heading at one quarter of the viewport without measuring the whole document', () => {
    const headings = Array.from({ length: 1024 }, (_, pos) => ({ pos, key: String(pos), level: 1, text: 'Section' }));
    for (const scale of [0.5, 1, 2]) {
      const pane = { scrollTop: 400 * 100 * scale - 150, clientHeight: 600, scrollHeight: 102400 * scale };
      let measured = 0;
      const at = headingAtScroll(headings, pane, heading => {
        measured++;
        return heading.pos * 100 * scale - pane.scrollTop;
      });
      assert.equal(at, '400');
      assert.ok(measured <= 11);
    }
  });

  it('finds a moved heading by id and opens folded ancestors before placing the cursor', () => {
    const before = schema.nodes.doc!.create(null, [heading(1, 'a'), heading(2, 'b'), heading(3, 'c')]);
    const doc = schema.nodes.doc!.create(null, [heading(1, 'a', 'A longer title'), heading(2, 'b'), heading(3, 'c')]);
    let state = EditorState.create({ doc, plugins: [foldPlugin()] });
    for (const id of ['b', 'a']) state = state.apply(state.tr.setMeta(foldKey, id));
    const view = {
      get state() { return state; },
      editable: true,
      dispatch: (tr: Transaction) => { state = state.apply(tr); },
      focus: () => {},
      nodeDOM: () => null,
    } as unknown as EditorView;
    const previous = useEditor.getState();
    useEditor.setState({ view });
    try {
      jumpToHeading(headingsOf(before)[2]!);
      assert.equal(foldedIds(state).size, 0);
      assert.equal(state.selection.$from.parent.attrs.bid, 'c');
      assert.equal(state.selection.$from.parentOffset, 0);
    } finally {
      useEditor.setState(previous, true);
    }
  });
});
