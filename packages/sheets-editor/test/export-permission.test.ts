import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFileExport } from '../src/export/file-export.ts';
import type { ExportHandler } from '../src/shell/frame-chrome.ts';

for (const at of ['check', 'save', 'cancel'] as const) {
  test(`Sheets reports a refused export separately from cancellation (${at})`, async () => {
    const calls: string[] = [];
    const record = async (step: 'check' | 'save') => {
      calls.push(step);
      if (at === step) throw Object.assign(new Error('Export is disabled.'), { code: 'not_writer' });
      return {};
    };
    let run: ExportHandler | undefined;
    let resolve!: (status: string) => void;
    let reject!: (error: unknown) => void;
    const result = new Promise<string>((yes, no) => { resolve = yes; reject = no; });
    const file = createFileExport('xlsx', {
      downloads: () => ({ browser: true, check: async () => { await record('check'); }, save: () => record('save') }),
      report: (e) => reject(e),
      shell: {
        offerExport: (_, handler) => { run = handler ?? undefined; },
        declineExport: () => resolve('cancelled'),
        exportFailed: (_, reason) => resolve(reason),
        exportIsDone: () => resolve('saved'),
      },
    });
    file.offer(async () => {
      calls.push('make');
      return at === 'cancel' ? null : { filename: 'test.xlsx', data: new ArrayBuffer(1) };
    });
    assert.ok(run);
    run('request', null);
    assert.equal(await result, at === 'cancel' ? 'cancelled' : 'Export is disabled.');
    assert.deepEqual(calls, at === 'check' ? ['check'] : at === 'cancel' ? ['check', 'make'] : ['check', 'make', 'save']);
    assert.equal(file.isFileOnItsWay(), false);
  });
}
