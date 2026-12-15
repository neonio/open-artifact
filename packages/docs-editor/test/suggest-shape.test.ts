import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { type DocState, proposalIds, readSettingChanges, type Session } from '@openartifactsai/docs-core';
import { EditorState, NodeSelection, TextSelection, type Transaction } from 'prosemirror-state';
import { pmDocOf } from '../src/editor/binding.ts';
import { toggleList, toggleQuote } from '../src/editor/commands.ts';
import { schema } from '../src/editor/schema.ts';
import { addCaption, removeCaption } from '../src/images/captions.ts';
import { describeSuggestion, sentenceText } from '../src/suggest/summary.ts';
import { intentOf, type Plan, type PlanContext, planInsert, planSettings, planShape, UPLOADED } from '../src/suggest/typing.ts';
import { type DocServer, type Page, startDocServer } from './harness.ts';

// A quote, list or caption put round blocks or taken off them, and a picture's settings, as the person's suggestions.

let fresh = 0;

function contextOf(page: Page, started: Set<string>, state: EditorState): PlanContext {
  const session = (page.sync as unknown as { session: Session }).session;
  return {
    state,
    shadow: page.sync.shadow,
    mine: id => started.has(id),
    take: count => Array.from({ length: count }, (_, index) => `${session.sess}.${session.next + index}`),
    fresh: () => {
      const id = `sg_shape${++fresh}`;
      started.add(id);
      return id;
    },
  };
}

/** What the command would do to the tab as the page shows it, as a plan. */
function planOf(page: Page, started: Set<string>, pick: (state: EditorState) => EditorState, run: (state: EditorState) => Transaction | null): Plan | null {
  const state = pick(EditorState.create({ doc: pmDocOf(page.sync.shadow) }));
  const tr = run(state);
  assert.ok(tr, 'the command ran');
  const ctx = contextOf(page, started, state);
  return planSettings(ctx, tr) ?? planShape(ctx, tr);
}

const commandTr = (command: (state: EditorState, dispatch: (tr: Transaction) => void) => boolean) => (state: EditorState) => {
  let made: Transaction | null = null;
  command(state, tr => (made = tr));
  return made;
};

const caretIn = (text: string) => (state: EditorState) => {
  let at = -1;
  state.doc.descendants((node, pos) => {
    if (at < 0 && node.isTextblock && node.textContent.startsWith(text)) at = pos + 1;
    return at < 0;
  });
  assert.ok(at >= 0, `no block starting ${text}`);
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, at)));
};

const tops = (doc: DocState) => doc.blocks.map(block => block.type + (block.suggest ? `:${block.suggest.op}` : ''));

describe('Suggesting a quote, a list, a caption or a picture’s settings', () => {
  let doc: DocServer;

  // Each case on a tab of its own.
  beforeEach(async () => {
    doc = await startDocServer('# Notes\n\nThe quick fox.\n\nA lazy dog.');
  });

  let pages: Page[] = [];
  const open = async (label: string) => {
    const page = await doc.open(label);
    pages.push(page);
    return page;
  };

  afterEach(async () => {
    for (const page of pages) await page.stop().catch(() => {});
    pages = [];
    await doc.stop();
  });

  it('the quote button proposes a quote round the paragraph; pressed again in it, the person’s quote goes', async () => {
    const page = await open('quote');
    const started = new Set<string>();
    const plan = planOf(page, started, caretIn('The quick'), commandTr(toggleQuote));
    assert.equal(plan?.kind, 'write');
    if (plan?.kind === 'write') page.sync.write(plan.ops);
    assert.deepEqual(tops(page.sync.shadow), ['paragraph', 'blockquote:wrap', 'paragraph']);
    const [id] = proposalIds(page.sync.shadow.blocks);
    assert.equal(sentenceText(describeSuggestion(page.sync.shadow, id!)), 'Format: Make quote');
    await doc.settle(page);
    const again = planOf(page, started, caretIn('The quick'), commandTr(toggleQuote));
    if (again?.kind === 'write') page.sync.write(again.ops);
    assert.deepEqual(tops(page.sync.shadow), ['paragraph', 'paragraph', 'paragraph']);
    assert.deepEqual(proposalIds(page.sync.shadow.blocks), []);
    await doc.settle(page);
  });

  it('a list proposed round a paragraph reads Make list, and a list already there proposed to go reads Remove list', async () => {
    const page = await open('list');
    const started = new Set<string>();
    const plan = planOf(page, started, caretIn('A lazy'), commandTr(toggleList('bullet')));
    if (plan?.kind === 'write') page.sync.write(plan.ops);
    assert.deepEqual(tops(page.sync.shadow), ['paragraph', 'paragraph', 'list:wrap']);
    const [id] = proposalIds(page.sync.shadow.blocks);
    assert.equal(sentenceText(describeSuggestion(page.sync.shadow, id!)), 'Format: Make list');
    page.sync.write([{ op: 'decide', suggestId: id, verdict: 'accept' }]);
    await doc.settle(page);
    const off = planOf(page, new Set(), caretIn('A lazy'), commandTr(toggleList('bullet')));
    if (off?.kind === 'write') page.sync.write(off.ops);
    assert.deepEqual(tops(page.sync.shadow), ['paragraph', 'paragraph', 'list:unwrap']);
    const [gone] = proposalIds(page.sync.shadow.blocks);
    assert.equal(sentenceText(describeSuggestion(page.sync.shadow, gone!)), 'Format: Remove list');
    page.sync.write([{ op: 'decide', suggestId: gone, verdict: 'accept' }]);
    await doc.settle(page);
    assert.deepEqual(tops(page.sync.shadow), ['paragraph', 'paragraph', 'paragraph']);
  });

  it('Add caption proposes a caption area; Remove caption on a figure with words proposes Detach caption', async () => {
    const page = await open('caption');
    const last = page.sync.shadow.blocks.at(-1)!;
    page.sync.write([
      {
        op: 'insert',
        target: { kind: 'blocks', ids: [last.id] },
        side: 'after',
        with: { as: 'blocks', from: { kind: 'blocks', content: [{ type: 'paragraph', content: [{ type: 'media', attrs: { src: 'https://example.com/a.png', width: 'medium' } }] }] } },
      },
    ]);
    await doc.settle(page);
    const mediaPos = (state: EditorState) => {
      let at = -1;
      state.doc.descendants((node, pos) => {
        if (node.type === schema.nodes.media) at = pos;
        return at < 0;
      });
      return at;
    };
    const started = new Set<string>();
    const plan = planOf(page, started, state => state, state => commandTr(addCaption(mediaPos(state)))(state));
    assert.equal(plan?.kind, 'write');
    if (plan?.kind === 'write') page.sync.write(plan.ops);
    assert.deepEqual(tops(page.sync.shadow).at(-1), 'figure:wrap');
    const [id] = proposalIds(page.sync.shadow.blocks);
    assert.equal(sentenceText(describeSuggestion(page.sync.shadow, id!)), 'Format: Add caption area');
    page.sync.write([{ op: 'decide', suggestId: id, verdict: 'reject' }]);
    await doc.settle(page);
    assert.deepEqual(tops(page.sync.shadow).at(-1), 'paragraph');

    // A figure with words under the picture: Remove caption is Detach caption.
    const line = page.sync.shadow.blocks.at(-1)!;
    page.sync.write([
      { op: 'wrap', target: { kind: 'blocks', ids: [line.id] }, in: { type: 'figure' } },
    ]);
    const figure = page.sync.shadow.blocks.at(-1)!;
    page.sync.write([{ op: 'insert', target: { kind: 'blocks', ids: [figure.id] }, side: 'end', with: { as: 'blocks', from: { kind: 'blocks', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'A fox' }] }] } } }]);
    await doc.settle(page);
    const detach = planOf(page, new Set(), state => state, state => commandTr(removeCaption(mediaPos(state)))(state));
    if (detach?.kind === 'write') page.sync.write(detach.ops);
    const [off] = proposalIds(page.sync.shadow.blocks);
    assert.equal(sentenceText(describeSuggestion(page.sync.shadow, off!)), 'Format: Detach caption');
    await doc.settle(page);
  });

  it('a picture’s size and alignment wait as a setting until accepted', async () => {
    const page = await open('settings');
    const last = page.sync.shadow.blocks.at(-1)!;
    page.sync.write([
      {
        op: 'insert',
        target: { kind: 'blocks', ids: [last.id] },
        side: 'after',
        with: { as: 'blocks', from: { kind: 'blocks', content: [{ type: 'paragraph', content: [{ type: 'media', attrs: { src: 'https://example.com/b.png', width: 'medium' } }] }] } },
      },
    ]);
    await doc.settle(page);
    const started = new Set<string>();
    const resize = (attrs: Record<string, unknown>) => (state: EditorState) => {
      let at = -1;
      state.doc.descendants((node, pos) => {
        if (node.type === schema.nodes.media && node.attrs.src === 'https://example.com/b.png') at = pos;
        return at < 0;
      });
      const node = state.doc.nodeAt(at)!;
      const tr = state.tr.setNodeMarkup(at, undefined, { ...node.attrs, ...attrs });
      return tr.setSelection(NodeSelection.create(tr.doc, at));
    };
    const plan = planOf(page, started, state => state, resize({ width: 'small', align: 'center' }));
    assert.equal(plan?.kind, 'write');
    if (plan?.kind === 'write') page.sync.write(plan.ops);
    const [id] = proposalIds(page.sync.shadow.blocks);
    const atom = page.sync.shadow.blocks.at(-1)!.inline![0]!;
    assert.deepEqual(readSettingChanges(atom.suggest?.op), { align: 'center', width: 'small' });
    assert.equal(sentenceText(describeSuggestion(page.sync.shadow, id!)), 'Image alignment: Left → Center, Image size: Medium → Small');
    page.sync.write([{ op: 'decide', suggestId: id, verdict: 'accept' }]);
    await doc.settle(page);
    const kept = page.sync.shadow.blocks.at(-1)!.inline![0]!;
    assert.equal('attrs' in kept ? kept.attrs?.width : null, 'small');
    assert.equal('attrs' in kept ? kept.attrs?.align : null, 'center');
  });
  it('a picture uploaded with the file picker goes in as the person’s suggestion; one pasted in is refused', async () => {
    const page = await open('upload');
    const started = new Set<string>();
    const state = caretIn('A lazy')(EditorState.create({ doc: pmDocOf(page.sync.shadow) }));
    const picture = schema.nodes.media!.create({ blob: 'blob/abc', width: 'medium' });
    const tr = state.tr.insert(state.selection.from, picture);
    assert.equal(intentOf(tr).kind, 'refuse');
    tr.setMeta(UPLOADED, true);
    const intent = intentOf(tr);
    assert.equal(intent.kind, 'insert');
    if (intent.kind !== 'insert') return;
    const plan = planInsert(contextOf(page, started, state), intent.from, intent.to, intent.content);
    assert.equal(plan?.kind, 'write');
    if (plan?.kind === 'write') page.sync.write(plan.ops);
    const line = page.sync.shadow.blocks.at(-1)!;
    const atom = line.inline!.find(item => 'atom' in item && item.atom === 'media');
    assert.equal(atom?.suggest?.op, 'ins');
    assert.equal(sentenceText(describeSuggestion(page.sync.shadow, atom!.suggest!.id)), 'Add an image');
    await doc.settle(page);
  });
});
