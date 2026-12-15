import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type DocState, applyOps, walk } from '@openartifactsai/docs-core';
import { ownRuns, putBackOps, quoteOf, takenRuns } from '../src/sync/kept-text.ts';

const agent = { sess: 'agent', next: 1 };
const page = { sess: 'page', next: 1 };
const mine = (id: string) => id.startsWith('page.');

/** A paragraph the agent wrote, then words the page typed at its end. */
function typed(): { doc: DocState; block: string } {
  let doc: DocState = { rev: 0, blocks: [{ id: 'agent.0', type: 'paragraph', inline: [] }] };
  doc = applyOps(doc, [{ op: 'replace', target: { kind: 'blocks', ids: ['agent.0'] }, with: { as: 'markdown', from: { kind: 'inline', content: 'The plan is set.' } } }], agent).doc;
  const block = [...walk(doc.blocks)][0]!.block;
  const last = block.inline!.at(-1)!.id;
  doc = applyOps(doc, [{ op: 'insert', target: { kind: 'chars', range: [last, last] }, side: 'after', with: { as: 'inline', from: { kind: 'inline', content: [{ type: 'text', text: ' We start Monday.' }] } } }], page).doc;
  return { doc, block: block.id };
}

describe('words an agent’s write took out', () => {
  it('finds the person’s own words in the blocks a write names', () => {
    const { doc, block } = typed();
    const runs = ownRuns(doc, [block], mine);
    assert.equal(runs.length, 1);
    assert.equal(runs[0]!.text, ' We start Monday.');
    assert.ok(runs[0]!.after, 'the run follows the agent’s words');
    assert.deepEqual(ownRuns(doc, ['elsewhere'], mine), []);
  });

  it('says the words are taken only when the doc no longer holds them anywhere', () => {
    const { doc, block } = typed();
    const runs = ownRuns(doc, [block], mine);
    const rewritten = applyOps(doc, [{ op: 'replace', target: { kind: 'blocks', ids: [block] }, with: { as: 'markdown', from: { kind: 'inline', content: 'The plan changed.' } } }], agent).doc;
    assert.deepEqual(takenRuns(runs, rewritten).map(run => run.text), [' We start Monday.']);
    const kept = applyOps(doc, [{ op: 'replace', target: { kind: 'blocks', ids: [block] }, with: { as: 'markdown', from: { kind: 'inline', content: 'The plan changed. We start Monday.' } } }], agent).doc;
    assert.deepEqual(takenRuns(runs, kept), []);
    assert.equal(quoteOf(runs), 'We start Monday.');
  });

  it('puts the words back after the characters they followed, or says why it can’t', () => {
    const { doc, block } = typed();
    const runs = ownRuns(doc, [block], mine);
    const last = runs[0]!.after!;
    const cut = applyOps(doc, [{ op: 'delete', target: { kind: 'chars', range: [runs[0]!.before ?? last, last] } }], agent).doc;
    const trimmed = applyOps(doc, [{ op: 'replace', target: { kind: 'blocks', ids: [block] }, with: { as: 'markdown', from: { kind: 'inline', content: 'The plan is set.' } } }], agent).doc;
    const plan = putBackOps(runs, trimmed);
    assert.ok('ops' in plan);
    const back = applyOps(trimmed, plan.ops, page).doc;
    assert.deepEqual(takenRuns(runs, back), [], 'the words are in the doc again');
    assert.deepEqual(putBackOps(runs, doc), { outcome: 'back' }, 'words still there need nothing');
    // A rewrite of the whole block gives it new ids: the words before the run find its place.
    assert.match(JSON.stringify(back.blocks), /"ch":"y"/);
    const gone = applyOps(doc, [{ op: 'replace', target: { kind: 'blocks', ids: [block] }, with: { as: 'markdown', from: { kind: 'inline', content: 'Something else entirely.' } } }], agent).doc;
    assert.deepEqual(putBackOps(runs, gone), { outcome: 'failed' }, 'nowhere left to put them');
    assert.ok(cut);
  });
});
