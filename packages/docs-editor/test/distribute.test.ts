import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type DocState, applyOps } from '@openartifactsai/docs-core';
import type { Node as PMNode } from 'prosemirror-model';
import { schema } from '../src/editor/schema.ts';
import { docToPage } from '../src/sync/page.ts';
import { DISTRIBUTE_PARTLY, DISTRIBUTE_PENDING, evenWidths, planDistribute } from '../src/tables/distribute.ts';

function tableOf(markdown: string, change?: (doc: DocState) => DocState): PMNode {
  const empty: DocState = { rev: 0, blocks: [{ id: 's0.0', type: 'paragraph', inline: [] }] };
  let doc = applyOps(empty, [{ op: 'replace', target: { kind: 'blocks', ids: ['s0.0'] }, with: { as: 'markdown', from: { kind: 'inline', content: markdown } } }], { sess: 's0', next: 1 }).doc;
  if (change) doc = change(doc);
  let table: PMNode | null = null;
  schema.nodeFromJSON(docToPage(doc)).forEach(node => {
    if (node.type.name === 'table') table = node;
  });
  return table!;
}

const TABLE = '| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |';
const cells = (doc: DocState, col: number) => doc.blocks[0]!.children!.map(row => row.children![col]!.id);
const propose = (ops: object[]) => (doc: DocState) => applyOps(doc, ops.map(op => ({ ...op, suggest: 'sg_x' })), { sess: 's9', next: 1 }, { author: 'u9' }).doc;

describe('Distribute columns', () => {
  it('shares the total out evenly, the first columns taking the pixels left over', () => {
    assert.deepEqual(evenWidths([100, 200, 302]), [201, 201, 200]);
  });

  it('evens out every column; a table of one column has nothing to do', () => {
    assert.deepEqual(planDistribute(tableOf(TABLE), [90, 120, 90], false, () => false), { cols: [0, 1, 2], px: [100, 100, 100] });
    assert.equal(planDistribute(tableOf('| A |\n| --- |\n| 1 |'), [100], false, () => false), null);
  });

  it('a column width someone proposed stops it, unless it is the person\u2019s own in Suggesting', () => {
    const table = tableOf(TABLE, doc => propose([{ op: 'set', target: { kind: 'blocks', ids: cells(doc, 1) }, attrs: { colwidth: [300] } }])(doc));
    assert.deepEqual(planDistribute(table, [90, 120, 90], false, () => false), { refused: DISTRIBUTE_PENDING });
    assert.deepEqual(planDistribute(table, [90, 120, 90], true, id => id === 'sg_x'), { cols: [0, 1, 2], px: [100, 100, 100] });
  });

  it('in Suggesting, a column proposed for deletion keeps its width; a new first row stops it; in Editing neither matters', () => {
    const struck = tableOf(TABLE, doc => propose([{ op: 'delete', target: { kind: 'blocks', ids: cells(doc, 2) } }])(doc));
    assert.deepEqual(planDistribute(struck, [90, 110, 300], true, () => false), { cols: [0, 1], px: [100, 100] });
    assert.deepEqual(planDistribute(struck, [90, 110, 100], false, () => false), { cols: [0, 1, 2], px: [100, 100, 100] });
    const two = tableOf('| A | B |\n| --- | --- |\n| 1 | 2 |', doc => propose([{ op: 'delete', target: { kind: 'blocks', ids: cells(doc, 1) } }])(doc));
    assert.deepEqual(planDistribute(two, [90, 110], true, () => false), { refused: DISTRIBUTE_PARTLY });
    const topRow = tableOf(TABLE, doc =>
      propose([{ op: 'insert', target: { kind: 'blocks', ids: [doc.blocks[0]!.children![0]!.id] }, side: 'before', with: { as: 'blocks', from: { kind: 'blocks', content: [{ type: 'tableRow', content: [1, 2, 3].map(() => ({ type: 'cell', content: [{ type: 'paragraph' }] })) }] } } }])(doc),
    );
    assert.deepEqual(planDistribute(topRow, [90, 110, 100], true, () => false), { refused: DISTRIBUTE_PARTLY });
  });
});
