import assert from 'node:assert/strict';
import { it } from 'node:test';
import type { DbCapability, DbChangeEvent, DbListing } from '@openartifactsai/runtime';
import { readCollections } from '../src/state/draft-listing.ts';

const path = 'drafts/a/files/index.html';
const text = (seq: number) => ({ text: String(seq) });

function event(seq: number, epoch = 'day'): DbChangeEvent {
  return { changes: { [path]: text(seq) }, epoch, seq };
}

it('compares buffered edits with their own collection and ignores late events already in the listing', async () => {
  const batches: Record<string, DbListing> = {
    'drafts/a/files': { epoch: 'day', seq: 4, documents: [{ path, data: text(4) }] },
    'drafts/a/dash': { epoch: 'day', seq: 9, documents: [] },
  };
  const store: DbCapability = {
    async listing(key) { return batches[key]!; },
    list: () => assert.fail(),
    get: () => assert.fail(),
    write: () => assert.fail(),
    onChange: () => assert.fail(),
  };
  const reads: string[] = [];
  const listing = readCollections(store, Object.keys(batches), () => batches, (docs) => reads.push(String(docs[0]?.data.text)), [500]);
  assert.ok(listing.buffer(event(3), path));
  await new Promise((finish) => setImmediate(finish));
  assert.deepEqual(reads, ['4']);
  assert.ok(listing.buffer(event(4), path), 'same event arrived after its listing');
  assert.equal(listing.buffer(event(5), path), false);
  listing.refresh();
  assert.ok(listing.buffer(event(6), path));
  await new Promise((finish) => setImmediate(finish));
  assert.deepEqual(reads, ['4', '6']);
  listing.refresh();
  listing.stop();
  await new Promise((finish) => setImmediate(finish));
  assert.deepEqual(reads, ['4', '6']);
});
