import assert from 'node:assert/strict';
import { it } from 'node:test';
import { Revisions } from '../src/lib/revisions.ts';

it('ignores a slow read after another revision and after leaving the live view', async () => {
  const finishes: (() => void)[] = [];
  const seen: (string | null)[] = [];
  const changes = new Revisions(async (_path, hash, current) => {
    await new Promise<void>((resolve) => finishes.push(resolve));
    if (current()) seen.push(hash);
  }, () => {});
  const first = changes.update({ file: 'A' });
  const second = changes.update({ file: 'B' });
  finishes[1]!();
  await second;
  finishes[0]!();
  await first;
  assert.deepEqual(seen, ['B']);
  const last = changes.update({ file: 'A' });
  assert.deepEqual(changes.take(), { file: 'A' });
  finishes[2]!();
  await last;
  assert.deepEqual(seen, ['B']);
  assert.equal(changes.has('file'), false);
});

it('retries only failures, clearing the pending state after success', async () => {
  const seen: string[] = [];
  const status: string[] = [];
  let ready = false;
  const changes = new Revisions(async (path) => {
    seen.push(path);
    if (path === 'a' && !ready) throw new Error('busy');
  }, (state) => status.push(state));
  await changes.update({ a: 'x', b: 'y' });
  assert.equal(status.at(-1), 'failed');
  assert.ok(changes.has('a'));
  assert.equal(changes.has('b'), false);
  ready = true;
  await changes.retry();
  assert.deepEqual(seen, ['a', 'b', 'a']);
  assert.equal(status.at(-1), 'idle');
});
