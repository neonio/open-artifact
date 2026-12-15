import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps, blockText, type DocState, parseMarkdown, proposalIds, walk } from '@openartifactsai/docs-core';
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { deleteRow } from 'prosemirror-tables';
import { pmDocOf } from '../src/editor/binding.ts';
import { noLongerProposed, typedInDeletions } from '../src/suggest/own-part.ts';
import { planTableShape } from '../src/suggest/table-shape.ts';
import { type PlanContext, REFUSALS, intentOf, planDeleteChar, planInsert, textContent } from '../src/suggest/typing.ts';
import { planBlockDelete } from '../src/suggest/whole-blocks.ts';

const id = 'sg_remove';
const person = { author: 'Robin' };

function start(text: string, kind: 'codeBlock' | 'tableRow') {
  const session = { sess: 'page', next: 1 };
  const doc: DocState = { rev: 1, blocks: parseMarkdown(text, { take: () => 'page.' + session.next++ }) };
  const block = [...walk(doc.blocks)].map(place => place.block).find(block => block.type === kind && blockText(block).startsWith('Sample'))!;
  let shadow = applyOps(doc, [{ op: 'delete', target: { kind: 'blocks', ids: [block.id] }, suggest: id }], session, person).doc;
  const context = (): PlanContext => {
    const doc = pmDocOf(shadow);
    let at = -1;
    doc.descendants((node, pos) => {
      if (node.isTextblock && node.textContent.startsWith('Sample')) at = pos + 1 + node.content.size;
    });
    assert.ok(at > 0);
    return {
      state: EditorState.create({ doc, selection: TextSelection.create(doc, at) }), shadow,
      mine: key => key === id, fresh: () => assert.fail('words inside the deletion belong to its suggestion'),
      take: count => Array.from({ length: count }, (_, n) => 'page.' + (session.next + n)),
    };
  };
  const write = (text: string | null) => {
    const ctx = context();
    const at = ctx.state.selection.head;
    const plan = text === null ? planDeleteChar(ctx, at, -1) : planInsert(ctx, at, at, textContent(text));
    assert.ok(plan?.kind === 'write' && plan.id === id, JSON.stringify(plan));
    shadow = applyOps(shadow, plan.ops, session, person).doc;
  };
  const decide = (verdict: string) => applyOps(shadow, [{ op: 'decide', suggestId: id, verdict }], session).doc;
  return { context, write, decide };
}

test('only characters proposed here inside the deletion count when its rejection turns them into plain text', () => {
  const { context, write, decide } = start('Example\n\n```txt\nSample\n```', 'codeBlock');
  const ctx = context();
  const at = ctx.state.selection.head;
  assert.deepEqual(planInsert({ ...ctx, mine: () => false }, at, at, textContent('!')), { kind: 'refuse', why: REFUSALS.peer });
  write(' revised');
  write('!');
  write(null);
  const { shadow } = context();
  assert.deepEqual(proposalIds(shadow.blocks), [id]);
  const typed = typedInDeletions(shadow, () => true);
  assert.equal(typed.size, 8);
  assert.equal(typedInDeletions(shadow, () => false).size, 0);
  assert.equal(noLongerProposed(typed, shadow), false);
  assert.equal(noLongerProposed(typed, decide('accept')), false);
  assert.equal(noLongerProposed(typed, decide('withdraw')), false);
  const rejected = decide('reject');
  assert.equal(noLongerProposed(typed, rejected), true);
  assert.equal(blockText(rejected.blocks[1]!), 'Sample revised');
});

test('a second deletion of a struck row with new suggested text says why it has to wait', () => {
  const { context, write, decide } = start('| A | B |\n| --- | --- |\n| Sample | z |\n| Third | y |', 'tableRow');
  write(' value');
  const ctx = context();
  let request: Transaction | undefined;
  assert.ok(deleteRow(ctx.state, tr => { request = tr; }));
  assert.ok(request);
  const intent = intentOf(request);
  const plan = intent.kind === 'remove' ? planBlockDelete(ctx, intent.from, intent.to, false) : planTableShape(ctx, request);
  assert.deepEqual(plan, { kind: 'refuse', why: REFUSALS.typedInDeletion });
  assert.equal(decide('accept').blocks[0]!.children!.length, 2);
  assert.equal(blockText(decide('reject').blocks[0]!.children![1]!), 'Sample value\nz');
});
