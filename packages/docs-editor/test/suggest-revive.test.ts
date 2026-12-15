import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { proposalIds } from '@openartifactsai/docs-core';
import { EditorState } from 'prosemirror-state';
import { pmDocOf } from '../src/editor/binding.ts';
import { takenOut } from '../src/suggest/plugin.ts';
import { erasedIn, forgetErased, rememberErased } from '../src/sync/erased.ts';
import type { PageNode } from '../src/sync/page.ts';
import { type DocServer, type Page, startDocServer } from './harness.ts';

// An edit of the person's own that takes a suggestion out whole, then its undo: the words come back with their marks,
// and the suggestion with them, same id and record; without the record on the server they come back plain.

describe('an undo bringing back a suggestion an edit took out', () => {
  let doc: DocServer;
  let pages: Page[] = [];
  beforeEach(async () => {
    doc = await startDocServer('We meet on Monday.');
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

  const suggest = async (page: Page) => {
    const block = page.sync.shadow.blocks[0]!;
    const monday = block.inline!.filter(item => 'ch' in item).slice(11, 17);
    page.sync.write([{ op: 'replace', target: { kind: 'chars', range: [monday[0]!.id, monday.at(-1)!.id] }, with: { as: 'inline', from: { kind: 'inline', content: [{ type: 'text', text: 'Tuesday' }] } }, suggest: 'sg_tue' }]);
    await doc.settle(page);
  };

  it('names the suggestion the edit took out, and the undo writes it back', async () => {
    const pat = await open('pat');
    await suggest(pat);
    const me = await open('me');
    await doc.settle(me);
    const info = me.sync.shadow.suggestions?.sg_tue;
    assert.ok(info, 'the suggestion reached the second page');
    const before = pmDocOf(me.sync.shadow);
    // Select the whole line and type over it.
    const state = EditorState.create({ doc: before });
    const line = before.firstChild!;
    const typed = state.tr.insertText('Later.', 1, 1 + line.content.size);
    assert.deepEqual(takenOut(before, typed.doc), ['sg_tue']);
    me.sync.editPage(typed.doc.toJSON() as PageNode);
    await doc.settle(me);
    assert.deepEqual(proposalIds(me.sync.shadow.blocks), []);
    // The plugin keeps the record for the undo; the undo shows the line as it was, marks and all.
    rememberErased(me.sync.tab, 'sg_tue', info);
    me.sync.editPage(before.toJSON() as PageNode);
    await doc.settle(me);
    assert.deepEqual(proposalIds(me.sync.shadow.blocks), ['sg_tue']);
    assert.deepEqual(me.sync.shadow.suggestions?.sg_tue, info);
    await doc.settle(pat);
    assert.deepEqual(proposalIds(pat.sync.shadow.blocks), ['sg_tue'], 'the server has it back too');
    forgetErased(me.sync.tab, 'sg_tue');
  });

  it('without a record on the server, the words a suggestion added stay out and the page reads the tab again', async () => {
    const me = await open('me');
    await doc.settle(me);
    const before = pmDocOf(me.sync.shadow);
    const line = before.firstChild!;
    // Words marked as a suggestion the server never saw taken out (as after it restarted).
    rememberErased(me.sync.tab, 'sg_gone', { by: 'pat', at: '2026-12-01T00:00:00.000Z' });
    const state = EditorState.create({ doc: before });
    const marked = state.tr.insertText(' Soon', 1 + line.content.size - 1).addMark(1 + line.content.size - 1, 1 + line.content.size + 4, before.type.schema.marks.suggestIns!.create({ suggestId: 'sg_gone' }));
    me.sync.editPage(marked.doc.toJSON() as PageNode);
    await doc.settle(me);
    await doc.settle(me);
    assert.deepEqual(proposalIds(me.sync.shadow.blocks), []);
    assert.deepEqual(await doc.textsOf(me.sync.tab), ['We meet on Monday.']);
    assert.equal(erasedIn(me.sync.tab)('sg_gone'), undefined, 'the page lets the record go');
  });
});
