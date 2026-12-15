import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { EditorState } from 'prosemirror-state';
import { schema } from '../src/editor/schema.ts';
import { chipStands, deleteChip, duplicateChip } from '../src/insert/chip-menu.ts';

const date = (ts: string, suggestId?: string) => ({ type: 'date', attrs: { ts }, ...(suggestId ? { marks: [{ type: 'suggestIns', attrs: { suggestId } }] } : {}) });
const stateOf = (...content: unknown[]) => EditorState.create({ doc: schema.nodeFromJSON({ type: 'doc', content: [{ type: 'paragraph', content }] }) });
const shape = (state: EditorState) => {
  const out: string[] = [];
  state.doc.firstChild!.forEach(node => out.push(node.isText ? node.text! : `${node.type.name}:${node.attrs.ts ?? ''}`));
  return out;
};

describe('a chip\u2019s menu', () => {
  it('Duplicate puts a copy after the chip and after the chips that follow it, with the cursor after the copy', () => {
    const state = stateOf({ type: 'text', text: 'Due ' }, date('2026-12-01'), date('2026-12-02'), { type: 'text', text: ' ok' });
    const tr = duplicateChip(state, 5);
    assert.ok(tr);
    assert.deepEqual(shape(state.apply(tr)), ['Due ', 'date:2026-12-01', 'date:2026-12-02', 'date:2026-12-01', ' ok']);
    assert.equal(tr.selection.from, 8);
    assert.equal(duplicateChip(state, 1), null);
  });

  it('Delete chip takes it out and leaves the cursor where it was', () => {
    const state = stateOf({ type: 'text', text: 'Due ' }, date('2026-12-01'), { type: 'text', text: ' ok' });
    const tr = deleteChip(state, 5);
    assert.ok(tr);
    assert.deepEqual(shape(state.apply(tr)), ['Due  ok']);
    assert.equal(tr.selection.from, 5);
  });

  it('a chip a pending suggestion adds, or in a block it adds, does not stand yet', () => {
    assert.equal(chipStands(stateOf({ type: 'text', text: 'Due ' }, date('2026-12-01')), 5), true);
    assert.equal(chipStands(stateOf({ type: 'text', text: 'Due ' }, date('2026-12-01', 's1')), 5), false);
    const inBlock = EditorState.create({ doc: schema.nodeFromJSON({ type: 'doc', content: [{ type: 'paragraph', attrs: { suggestId: 's2', suggestOp: 'ins' }, content: [date('2026-12-01')] }] }) });
    assert.equal(chipStands(inBlock, 1), false);
  });
});
