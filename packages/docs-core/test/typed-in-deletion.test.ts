import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps, blockText, committed, type DocState, parseMarkdown, Refusal, type Session } from '../src/index.ts';

const person = { author: 'Robin' };
const sid = 'sg_drop';

function example() {
  const session: Session = { sess: 'local', next: 1 };
  const doc: DocState = { rev: 1, blocks: parseMarkdown('Example\n\n```txt\nSample\n```', { take: () => 'local.' + session.next++ }) };
  const target = { kind: 'blocks', ids: [doc.blocks[1]!.id] };
  const struck = applyOps(doc, [{ op: 'delete', target, suggest: sid }], session, person).doc;
  const add = { op: 'insert', side: 'end', target, source: { text: ' revised' } };
  const type = { ...add, suggest: sid };
  const decide = (doc: DocState, verdict: 'accept' | 'reject' | 'withdraw') =>
    applyOps(doc, [{ op: 'decide', suggestId: sid, verdict }], session, person);
  return { session, struck, add, type, decide };
}

test('typed words in a proposed deletion stay on rejection and go with the block on acceptance', () => {
  const { session, struck, type, decide } = example();
  const pending = applyOps(struck, [type], session, person).doc;
  assert.equal(blockText(committed(pending).blocks[1]!), 'Sample');
  assert.equal(pending.blocks[1]!.suggest?.written, undefined);
  assert.deepEqual(pending.blocks[1]!.inline!.at(-1)?.suggest, { op: 'ins', id: sid });
  const rejected = decide(pending, 'reject').doc;
  assert.equal(blockText(rejected.blocks[1]!), 'Sample revised');
  assert.equal(rejected.blocks[1]!.suggest, undefined);
  assert.ok(rejected.blocks[1]!.inline!.every(item => !item.suggest));
  assert.equal(rejected.suggestions, undefined);
  const accepted = decide(pending, 'accept');
  assert.equal(accepted.doc.blocks.length, 1);
  assert.deepEqual(accepted.notices, []);
  assert.equal(blockText(decide(pending, 'withdraw').doc.blocks[1]!), 'Sample');
});

test('an unrelated writer cannot join a proposed removal or add to the struck block', () => {
  const { session, struck, type, add } = example();
  const refused = (err: Refusal) => err instanceof Refusal && ['not_yours', 'in_suggestion'].includes(err.code);
  assert.throws(() => applyOps(struck, [type], session, { author: 'Other' }), refused);
  assert.throws(() => applyOps(struck, [{ ...type, suggest: 'sg_second' }], session, person), refused);
  assert.throws(() => applyOps(struck, [add], session, { guards: true, suggest: { id: sid, info: { by: 'Robin', at: '', via: 'agent' } } }), refused);
});

test('new plain text in the struck block still prevents accepting its deletion', () => {
  const { session, struck, type, add, decide } = example();
  const pending = applyOps(struck, [type], session, person).doc;
  const plain = applyOps(pending, [{ ...add, source: { text: ' actual' } }], session, { author: 'Other' }).doc;
  assert.equal(plain.blocks[1]!.suggest?.written, true);
  const kept = decide(plain, 'accept');
  assert.equal(blockText(kept.doc.blocks[1]!), 'Sample actual');
  assert.equal(kept.notices[0]?.code, 'accept_kept');
});
