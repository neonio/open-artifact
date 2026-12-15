import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps, blocksToMarkdown, parseMarkdown, type DocState, type Session } from '../src/index.ts';

const words = (text: string) => ({ as: 'inline', from: { kind: 'inline', content: [{ type: 'text', text }] } });

function struckSecondLine(): { doc: DocState; struck: string } {
  const session: Session = { sess: 's1', next: 1 };
  const doc: DocState = { rev: 1, blocks: parseMarkdown('First line.\n\nSecond line.\n\nThird line.\n', { take: () => `${session.sess}.${session.next++}` }) };
  const struck = doc.blocks[1]!.id;
  const agent: Session = { sess: 'ag', next: 1 };
  return { doc: applyOps(doc, [{ op: 'delete', target: { kind: 'blocks', ids: [struck] }, suggest: 'sg_x' }], agent).doc, struck };
}

test('a struck line someone wrote in since stays when the deletion is accepted, and the answer says so', () => {
  const { doc, struck } = struckSecondLine();
  const chars = doc.blocks[1]!.inline!.map(item => item.id);
  const typed = applyOps(doc, [{ op: 'insert', target: { kind: 'chars', range: [chars[5], chars[5]] }, side: 'after', with: words(' new') }], { sess: 'pg', next: 1 }).doc;
  assert.equal(typed.blocks[1]!.suggest?.written, true);
  const accepted = applyOps(typed, [{ op: 'decide', suggestId: 'sg_x', verdict: 'accept' }], { sess: 'pg', next: 50 });
  assert.equal(blocksToMarkdown(accepted.doc.blocks), 'First line.\n\nSecond new line.\n\nThird line.');
  assert.equal(accepted.doc.blocks[1]!.suggest, undefined);
  assert.deepEqual(
    accepted.notices.filter(notice => notice.code === 'accept_kept'),
    [{ code: 'accept_kept', suggestId: 'sg_x', ids: [struck], rows: 0 }],
  );
});

test('a struck line no one wrote in goes when the deletion is accepted; writing elsewhere does not count', () => {
  const { doc } = struckSecondLine();
  const chars = doc.blocks[2]!.inline!.map(item => item.id);
  const typed = applyOps(doc, [{ op: 'insert', target: { kind: 'chars', range: [chars[4], chars[4]] }, side: 'after', with: words(' more') }], { sess: 'pg', next: 1 }).doc;
  assert.equal(typed.blocks[1]!.suggest?.written, undefined);
  const accepted = applyOps(typed, [{ op: 'decide', suggestId: 'sg_x', verdict: 'accept' }], { sess: 'pg', next: 50 });
  assert.equal(blocksToMarkdown(accepted.doc.blocks), 'First line.\n\nThird more line.');
  assert.equal(accepted.notices.filter(notice => notice.code === 'accept_kept').length, 0);
});
