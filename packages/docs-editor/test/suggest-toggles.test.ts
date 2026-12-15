import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps, blockText, committed, type DocState, parseMarkdown, type Session } from '@openartifactsai/docs-core';
import { type Command, EditorState, Plugin, TextSelection } from 'prosemirror-state';
import { pmDocOf } from '../src/editor/binding.ts';
import { toggleList } from '../src/editor/commands.ts';
import { toggleToggleList } from '../src/editor/toggles.ts';
import { planBlockSettings } from '../src/suggest/block-settings.ts';
import { intentOf, type PlanContext, planShape } from '../src/suggest/typing.ts';

function proposal(text: string, command: Command, line: string) {
  const session: Session = { sess: 'edit', next: 1 };
  const shadow: DocState = { rev: 1, blocks: parseMarkdown(text, { take: () => 'edit.' + session.next++ }) };
  const doc = pmDocOf(shadow);
  let at = -1;
  doc.descendants((node, pos) => {
    if (node.isTextblock && node.textContent === line) at = pos + 1;
  });
  assert.ok(at > 0);
  // Only the final change should reach the suggestion filter.
  let filters = 0;
  const state = EditorState.create({
    doc,
    selection: TextSelection.create(doc, at),
    plugins: [new Plugin({ filterTransaction: () => { filters++; return false; } })],
  });
  const id = 'sg_toggle';
  const ctx: PlanContext = {
    shadow, state, fresh: () => id, mine: () => false,
    take: n => Array.from({ length: n }, (_, index) => 'edit.' + (session.next + index)),
  };
  let pending = shadow;
  assert.ok(command(state, tr => {
    assert.equal(intentOf(tr).kind, 'refuse');
    const plan = planBlockSettings(ctx, tr) ?? planShape(ctx, tr);
    assert.ok(plan?.kind === 'write', JSON.stringify(plan));
    pending = applyOps(shadow, plan.ops, session, { author: 'artist' }).doc;
  }));
  assert.equal(filters, 0);
  const decide = (verdict: 'accept' | 'reject') => applyOps(pending, [{ op: 'decide', suggestId: id, verdict }], session).doc;
  assert.deepEqual(committed(pending).blocks, shadow.blocks);
  assert.deepEqual(decide('reject').blocks, shadow.blocks);
  return decide('accept').blocks[0]!;
}

test('Toggle list on a paragraph makes a fold when accepted', () => {
  const list = proposal('Updates', toggleToggleList, 'Updates');
  assert.equal(list.children![0]!.attrs?.toggle, true);
  assert.equal(blockText(list), 'Updates');
});

test('a proposed toggle only changes the selected bullet', () => {
  const list = proposal('- One\n- Two', toggleToggleList, 'Two');
  assert.deepEqual(list.children!.map(item => !!item.attrs?.toggle), [false, true]);
});

test('Bulleted list on a toggle proposes a plain bullet, preserving its body', () => {
  const list = proposal('<details><summary>Day</summary>\n\nMorning.\n\n</details>', toggleList('bullet'), 'Day');
  assert.equal(list.type, 'list');
  assert.equal(list.children![0]!.attrs?.toggle, undefined);
  assert.equal(blockText(list), 'Day\nMorning.');
});

test('a proposed switch from a checklist to a toggle changes list kind and item together', () => {
  const list = proposal('- [ ] One\n- [x] Two', toggleToggleList, 'One');
  assert.equal(list.attrs?.kind, 'bullet');
  assert.equal(list.children![0]!.attrs?.toggle, true);
  assert.equal(list.children![1]!.attrs?.checked, undefined);
});
