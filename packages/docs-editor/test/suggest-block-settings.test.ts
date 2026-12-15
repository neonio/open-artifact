import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { type DocState, proposalIds, readSettingChanges } from '@openartifactsai/docs-core';
import { EditorState, TextSelection, type Transaction } from 'prosemirror-state';
import { pmDocOf } from '../src/editor/binding.ts';
import { setBlockStyle, toggleChecked, toggleList } from '../src/editor/commands.ts';
import { PENDING_TYPE, planBlockSettings } from '../src/suggest/block-settings.ts';
import { REFUSALS, planDeleteChar, planEnter, splitHalf, useMenu } from '../src/suggest/typing.ts';
import { planBlockDelete } from '../src/suggest/whole-blocks.ts';
import { describeSuggestion, sentenceText } from '../src/suggest/summary.ts';
import type { Plan, PlanContext } from '../src/suggest/typing.ts';
import { type DocServer, type Page, startDocServer } from './harness.ts';

// In Suggesting, a heading level, a list's kind, a task's tick or a paragraph turned into a code block go up as a
// setting suggestion on the block.

let fresh = 0;

function planOf(page: Page, started: Set<string>, caret: string, command: (state: EditorState, dispatch: (tr: Transaction) => void) => boolean): Plan | null {
  let state = EditorState.create({ doc: pmDocOf(page.sync.shadow) });
  let at = -1;
  state.doc.descendants((node, pos) => {
    if (at < 0 && node.isTextblock && node.textContent.startsWith(caret)) at = pos + 1;
    return at < 0;
  });
  assert.ok(at >= 0, `no block starting ${caret}`);
  state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)));
  let made: Transaction | null = null;
  command(state, tr => (made = tr));
  assert.ok(made, 'the command ran');
  const session = page.session;
  const ctx: PlanContext = {
    state,
    shadow: page.sync.shadow,
    mine: id => started.has(id),
    take: count => Array.from({ length: count }, (_, index) => `${session.sess}.${session.next + index}`),
    fresh: () => {
      const id = `sg_set${++fresh}`;
      started.add(id);
      return id;
    },
  };
  return planBlockSettings(ctx, made);
}

describe('Suggesting a block\u2019s settings', () => {
  let doc: DocServer;
  let pages: Page[] = [];
  beforeEach(async () => {
    doc = await startDocServer('Plan\n\n- One\n- Two\n\nThen\n\n- [ ] Ship it\n\nnpm test');
  });
  afterEach(async () => {
    for (const page of pages) await page.stop().catch(() => {});
    pages = [];
    await doc.stop();
  });
  const open = async (label: string) => {
    const page = await doc.open(label);
    pages.push(page);
    return page;
  };
  const write = (page: Page, plan: Plan | null) => {
    assert.equal(plan?.kind, 'write', JSON.stringify(plan));
    if (plan?.kind === 'write') page.sync.write(plan.ops);
    return proposalIds(page.sync.shadow.blocks).at(-1)!;
  };

  it('Heading 2 on a paragraph waits as Format: Normal text \u2192 Heading 2, and the paragraph keeps its look', async () => {
    const page = await open('heading');
    const id = write(page, planOf(page, new Set(), 'Plan', setBlockStyle('h2')));
    const block = page.sync.shadow.blocks[0]!;
    assert.deepEqual(readSettingChanges(block.suggest?.op), { heading: 2 });
    assert.equal(block.attrs?.heading, undefined);
    assert.equal(sentenceText(describeSuggestion(page.sync.shadow, id)), 'Format: Normal text \u2192 Heading 2');
    page.sync.write([{ op: 'decide', suggestId: id, verdict: 'accept' }]);
    await doc.settle(page);
    assert.equal(page.sync.shadow.blocks[0]!.attrs?.heading, 2);
  });

  it('a list\u2019s kind and a task\u2019s tick read Bulleted list \u2192 Numbered list and Unchecked \u2192 Checked', async () => {
    const page = await open('lists');
    const kind = write(page, planOf(page, new Set(), 'One', toggleList('ordered')));
    assert.equal(sentenceText(describeSuggestion(page.sync.shadow, kind)), 'Format: Bulleted list \u2192 Numbered list');
    const tick = write(page, planOf(page, new Set(), 'Ship it', toggleChecked));
    assert.equal(sentenceText(describeSuggestion(page.sync.shadow, tick)), 'Format: Unchecked \u2192 Checked');
    await doc.settle(page);
  });

  it('a paragraph turned into a code block reads Format: Code block; one holding a pending suggestion is refused', async () => {
    const page = await open('code');
    const id = write(page, planOf(page, new Set(), 'npm test', setBlockStyle('code')));
    assert.equal(sentenceText(describeSuggestion(page.sync.shadow, id)), 'Format: Code block');
    page.sync.write([{ op: 'decide', suggestId: id, verdict: 'reject' }]);
    const plan = page.sync.shadow.blocks[0]!;
    page.sync.write([{ op: 'insert', target: { kind: 'find', text: 'Plan' }, side: 'after', source: { text: ' now' }, suggest: 'sg_words' }]);
    await doc.settle(page);
    const refused = planOf(page, new Set(['sg_words']), 'Plan', setBlockStyle('code'));
    assert.deepEqual(refused, { kind: 'refuse', why: PENDING_TYPE });
    assert.ok(plan);
  });
});

describe('Suggesting whole blocks out, and what a line can\u2019t take yet', () => {
  let doc: DocServer;
  let pages: Page[] = [];
  beforeEach(async () => {
    doc = await startDocServer('Intro\n\n```\nnpm test\n```\n\n```mermaid\ngraph TD; A-->B\n```\n\nAfter\n\n- Lead\n\n  More');
  });
  afterEach(async () => {
    for (const page of pages) await page.stop().catch(() => {});
    pages = [];
    await doc.stop();
  });
  const open = async (label: string) => {
    const page = await doc.open(label);
    pages.push(page);
    return page;
  };
  const ctxOf = (page: Page, started: Set<string>, state: EditorState): PlanContext => {
    const session = page.session;
    return {
      state,
      shadow: page.sync.shadow,
      mine: id => started.has(id),
      take: count => Array.from({ length: count }, (_, index) => `${session.sess}.${session.next + index}`),
      fresh: () => {
        const id = `sg_whole${++fresh}`;
        started.add(id);
        return id;
      },
    };
  };
  const blockAt = (state: EditorState, type: string, nth = 0) => {
    let found = -1;
    let seen = 0;
    state.doc.forEach((node, offset) => {
      if (found < 0 && node.type.name === type && seen++ === nth) found = offset;
    });
    return { pos: found, node: state.doc.nodeAt(found)! };
  };

  it('Delete code block from its menu proposes the block goes; Delete on a selected diagram points at its menu', async () => {
    const page = await open('menu');
    const state = EditorState.create({ doc: pmDocOf(page.sync.shadow) });
    const code = blockAt(state, 'codeBlock', 0);
    const plan = planBlockDelete(ctxOf(page, new Set(), state), code.pos, code.pos + code.node.nodeSize, true);
    assert.equal(plan?.kind, 'write');
    if (plan?.kind === 'write') page.sync.write(plan.ops);
    const struck = page.sync.shadow.blocks[1]!;
    assert.equal(struck.suggest?.op, 'del');
    assert.equal(sentenceText(describeSuggestion(page.sync.shadow, struck.suggest!.id)).startsWith('Delete'), true);
    const diagram = blockAt(state, 'codeBlock', 1);
    assert.deepEqual(planBlockDelete(ctxOf(page, new Set(), state), diagram.pos, diagram.pos + diagram.node.nodeSize, false), { kind: 'refuse', why: useMenu('mermaid') });
    await doc.settle(page);
  });

  it('Backspace at the start of the line after a diagram points at its menu; Enter at the start of an item with more is refused', async () => {
    const page = await open('edges');
    const state = EditorState.create({ doc: pmDocOf(page.sync.shadow) });
    const after = blockAt(state, 'paragraph', 1);
    assert.deepEqual(planDeleteChar(ctxOf(page, new Set(), state), after.pos + 1, -1), { kind: 'refuse', why: useMenu('mermaid') });
    let lead = -1;
    state.doc.descendants((node, pos) => {
      if (lead < 0 && node.isTextblock && node.textContent === 'Lead') lead = pos + 1;
      return lead < 0;
    });
    assert.deepEqual(planEnter(ctxOf(page, new Set(), state), lead), { kind: 'refuse', why: REFUSALS.itemLead });
    await doc.settle(page);
  });

  it('Backspace in an empty item someone else ticked as a suggestion keeps the item and says why', async () => {
    const page = await open('rides');
    page.sync.write([{ op: 'insert', target: { kind: 'blocks', ids: [page.sync.shadow.blocks[0]!.id] }, side: 'after', source: { markdown: '- [ ] Ship\n- [ ] x' } }]);
    await doc.settle(page);
    const list = page.sync.shadow.blocks[1]!;
    const item = list.children![1]!;
    const words = item.children![0]!.inline!;
    page.sync.write([{ op: 'delete', target: { kind: 'chars', range: [words[0]!.id, words[words.length - 1]!.id] } }]);
    page.sync.write([{ op: 'set', target: { kind: 'blocks', ids: [item.id] }, attrs: { checked: true }, suggest: 'sg_tick' }]);
    await doc.settle(page);
    const state = EditorState.create({ doc: pmDocOf(page.sync.shadow) });
    let empty = -1;
    state.doc.descendants((node, pos) => {
      if (node.type.name === 'listItem' && node.attrs.bid === item.id) empty = pos + 2;
      return empty < 0;
    });
    assert.deepEqual(planDeleteChar(ctxOf(page, new Set(), state), empty, -1), { kind: 'refuse', why: REFUSALS.settingRides });
  });

  it('a line split by a pending suggestion takes no quote or deletion of either half yet', async () => {
    const page = await open('split');
    const intro = page.sync.shadow.blocks[0]!;
    page.sync.write([{ op: 'split', target: { kind: 'chars', range: [intro.inline![2]!.id, intro.inline![2]!.id] }, side: 'before', suggest: 'sg_split' }]);
    await doc.settle(page);
    assert.equal(splitHalf(page.sync.shadow, intro.id), true);
    const state = EditorState.create({ doc: pmDocOf(page.sync.shadow) });
    const half = blockAt(state, 'paragraph', 0);
    assert.deepEqual(planBlockDelete(ctxOf(page, new Set(['sg_split']), state), half.pos, half.pos + half.node.nodeSize, false), { kind: 'refuse', why: REFUSALS.splitHome });
  });
});

it('a captioned picture proposed to go says its caption stays as text', () => {
  const shadow: DocState = {
    rev: 1,
    blocks: [
      {
        id: 'f',
        type: 'figure',
        suggest: { id: 'sg_fig', op: 'del' },
        children: [
          { id: 'p1', type: 'paragraph', inline: [{ id: 'm1', atom: 'media', attrs: { src: 'https://example.com/a.png' } }] },
          { id: 'p2', type: 'paragraph', inline: [{ id: 'c1', ch: 'H' }, { id: 'c2', ch: 'i' }] },
        ],
      },
    ],
  };
  assert.match(sentenceText(describeSuggestion(shadow, 'sg_fig')), /, Caption stays as text$/);
});

it('a code block\u2019s language proposed reads the old and new names', () => {
  const shadow: DocState = {
    rev: 1,
    blocks: [{ id: 'c', type: 'codeBlock', attrs: { language: 'js' }, suggest: { id: 'sg_lang', op: 'set:{"language":"python"}' }, inline: [{ id: 'c1', ch: 'x' }] }],
  };
  assert.equal(sentenceText(describeSuggestion(shadow, 'sg_lang')), 'Format: Code language: JavaScript \u2192 Python');
});
