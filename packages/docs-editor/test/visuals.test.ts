import assert from 'node:assert/strict';
import { it, describe } from 'node:test';
import { type Block, type DocState, applyOps } from '@openartifactsai/docs-core';
import { history, undo } from 'prosemirror-history';
import { EditorState, NodeSelection } from 'prosemirror-state';
import { anchorLocation, parseAnchor, serializeAnchor } from '../src/comments/anchor.ts';
import { pmDocOf } from '../src/editor/binding.ts';
import { diffPage } from '../src/sync/diff.ts';
import type { PageNode } from '../src/sync/page.ts';
import { proposedVisuals, publication, visibleSource, visualId, visualPart, visualPartName } from '../src/visuals/model.ts';

const picture = (): Block => ({ id: 'x.1', type: 'embed', attrs: { ref: 'node/week', caption: 'New signups' } });

describe('drawings in a doc', () => {
  it('only reads a node from this doc', () => {
    assert.equal(visualId('node/chart-2'), 'chart-2');
    assert.equal(visualId('node/../sample'), null);
    assert.equal(visualId('https://example.org/node/diagram'), null);
    assert.equal(visualId(null), null);
    assert.throws(() => publication('chart-2', { id: 'diagram', pub: 1, code: '{}' }));
  });

  it('keeps source and draft data out of projections with only a drawing', () => {
    const answer = { id: 'chart', pub: 2, drawing: { svg: '<svg/>', title: 'Visits', text: 'extra' }, draft: { code: '{}' } };
    assert.deepEqual(publication('chart', answer), { id: 'chart', pub: 2, pending: false, drawing: { svg: '<svg/>', title: 'Visits' } });
  });

  it('labels, groups, and data points keep their identities in a comment and its location', () => {
    for (const visual of [{ text: 'title' }, { anchor: 'next-step' }, { source: 'rows', row: 0, column: 'calls' }]) {
      const anchor = { kind: 'block', tab: 'main', block: 'x.1', visual } as const;
      assert.deepEqual(parseAnchor(serializeAnchor(anchor)), anchor);
      assert.deepEqual(anchorLocation(anchor, 'x.1'), { tab: 'main', block: 'x.1', visual });
    }
    const damaged = { source: 'rows', row: -1, column: 'x' };
    assert.equal(visualPart(damaged), undefined);
    assert.deepEqual(parseAnchor(JSON.stringify({ block: 'x.1', tab: 'main', visual: damaged })), { kind: 'block', tab: 'main', block: 'x.1' });
    assert.equal(visualPartName({ source: 'rows', row: 0, column: 'calls' }, { sources: { rows: { data: [{ calls: 5 }] } } }), 'rows · Row 1 · calls · 5');
  });

  it('reviews proposed additions just once, ignoring a struck drawing and suggestions left alone', () => {
    const insert: Block = { ...picture(), suggest: { id: 's1', op: 'ins' } };
    const remove: Block = { id: 'x.2', type: 'embed', attrs: { ref: 'node/last' }, suggest: { id: 's1', op: 'del' } };
    const other: Block = { id: 'x.3', type: 'embed', attrs: { ref: 'node/month' }, suggest: { id: 's2', op: 'ins' } };
    const doc = { rev: 1, blocks: [insert, remove, other, { ...insert, id: 'x.4' }] };
    assert.deepEqual(proposedVisuals(doc, ['s1']), ['week']);
    assert.deepEqual(proposedVisuals(doc, ['s1', 's2']), ['week', 'month']);
    assert.equal(visibleSource('abc\u202e\u200b\n🪶'), 'abc⟦U+202E⟧⟦U+200B⟧\n🪶');
  });

  it('changes only the layout, then removes it on undo, preserving the caption and block id', () => {
    const doc: DocState = { rev: 1, blocks: [picture()] };
    const session = { sess: 'local', next: 1 };
    let state = EditorState.create({ doc: pmDocOf(doc), plugins: [history()] });
    const tr = state.tr.setNodeAttribute(0, 'data', { ...picture().attrs, width: 'small', align: 'right' });
    state = state.apply(tr.setSelection(NodeSelection.create(tr.doc, 0)));
    const change = diffPage(doc, state.doc.toJSON() as PageNode, session);
    assert.equal(change.replaced, false);
    assert.equal(change.ops.length, 1);
    assert.equal(change.ops[0]!.op, 'set');
    assert.deepEqual(change.ops[0]!.attrs, { width: 'small', align: 'right' });
    assert.equal(change.shadow.blocks[0]!.id, 'x.1');
    assert.equal(undo(state, tr => (state = state.apply(tr))), true);
    const back = diffPage(change.shadow, state.doc.toJSON() as PageNode, session);
    assert.equal(back.replaced, false);
    assert.deepEqual(back.shadow.blocks, doc.blocks);
  });

  it('aligning an embed inside a cell leaves the cell alone', () => {
    const cell: Block = { id: 'x.2', type: 'cell', children: [picture()] };
    const table: Block = { id: 'x.4', type: 'table', children: [{ id: 'x.3', type: 'tableRow', children: [cell] }] };
    const result = applyOps({ rev: 1, blocks: [table] }, [{ op: 'set', target: { kind: 'blocks', ids: ['x.1'] }, attrs: { align: 'right' } }], { sess: 'local', next: 1 });
    const updated = result.doc.blocks[0]!.children![0]!.children![0]!;
    assert.equal(updated.attrs?.align, undefined);
    assert.equal(updated.children![0]!.attrs?.align, 'right');
  });
});
