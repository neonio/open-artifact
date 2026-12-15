import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { blocksToMarkdown, committed, proposalIds, suggestionAsOf } from '@openartifactsai/docs-core';
import { birth, runCall } from '../src/docs/calls.ts';
import { docDirOf, DocStore } from '../src/docs/store.ts';

test('a plain edit of an agent addition keeps its card, owner and guard', t => {
  const root = mkdtempSync(join(tmpdir(), 'docs-revision-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const owner = { id: 'owner', name: 'Editor' };
  const dir = docDirOf(root);
  birth(dir, { name: 'Plan', doc: { markdown: '# Plan\n\nMeet on Monday.' } }, owner);
  const store = DocStore.open(dir);
  const tab = store.tabIds()[0]!;
  const update = (ops: unknown[], suggest = false, user = owner) => runCall(store, {
    tool: 'update', ref: { object: 'node', id: tab }, payload: { ops, suggest },
  }, user);
  const replace = (text: string, word: string) => ({ op: 'replace', target: { kind: 'find', text }, source: { text: word } });
  const proposed = update([replace('Monday', 'Tuesday')], true);
  assert.equal(proposed.status, 200, JSON.stringify(proposed.body));
  const id = String(proposed.body.suggestId);
  const asOf = suggestionAsOf(store.doc(tab).blocks, id);
  const other = { id: 'other', name: 'Guest' };
  const withdraw = { op: 'decide', suggestId: id, verdict: 'withdraw', asOf };
  assert.notEqual(update([withdraw], false, other).status, 200);
  assert.notEqual(update([replace('Tuesday', 'Monday')], false, other).status, 200);
  assert.equal(update([replace('Tuesday', 'Friday')]).status, 200);
  const doc = store.doc(tab);
  assert.deepEqual(proposalIds(doc.blocks), [id]);
  assert.equal(doc.suggestions?.[id]?.by, owner.id);
  assert.match(blocksToMarkdown(doc.blocks), /Friday/);
  assert.equal(blocksToMarkdown(committed(doc).blocks), '# Plan\n\nMeet on Monday.');
  assert.notEqual(update([withdraw]).status, 200);
  assert.equal(update([{ ...withdraw, asOf: suggestionAsOf(doc.blocks, id) }]).status, 200);
  assert.equal(blocksToMarkdown(store.doc(tab).blocks), '# Plan\n\nMeet on Monday.');
});
