import assert from 'node:assert/strict';
import { test } from 'node:test';
import { beginExport, cancelExport, exportBusy, finishExport, progress, reading, useExportProgress, writing } from '../src/state/export-progress.ts';

test('cancelling a slow read leaves no late file and does not end a retry', async () => {
  const first = beginExport('Preparing');
  assert.ok(first);
  assert.equal(beginExport('Duplicate'), null);
  let resume!: (n: number) => void;
  const slow = new Promise<number>(resolve => { resume = resolve; });
  const saves: number[] = [];
  const work = reading(slow).then(value => writing(async () => saves.push(value)));
  cancelExport();
  await assert.rejects(work, { name: 'AbortError' });
  await assert.rejects(writing(async () => saves.push(9)), { name: 'AbortError' });
  finishExport(first);
  const retry = beginExport('New job');
  assert.ok(retry);
  resume(1);
  finishExport(first);
  assert.equal(exportBusy(), true);
  progress('Exporting', 1, 4);
  assert.equal(useExportProgress.getState().job?.completed, 1);
  await writing(async () => {
    cancelExport();
    assert.equal(retry.signal.aborted, false, 'the handoff to the file picker is final');
    saves.push(2);
  });
  finishExport(retry);
  assert.deepEqual(saves, [2]);
  assert.equal(exportBusy(), false);
});
