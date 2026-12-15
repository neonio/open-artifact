/** An export the host did not save: what the person is told, and the "Export ready" dialog's list. */

import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { ArtifactError, type DownloadsCapability } from '@openartifactsai/runtime';
import {
  canDragOut,
  DELIVERY_WORDS,
  deliveryNote,
  downloadBlocked,
  downloadFailedWords,
  DOWNLOADS_WITHHELD_MESSAGE,
  dragDownloadData,
  saveExport,
  saveRefusal,
  useExportDelivery,
  type DeliveredFile,
} from '../src/export-delivery.ts';
import { useExportNotes } from '../src/export-notes.ts';

const file = (name: string, refusal: DeliveredFile['refusal'], bytes = 3000): DeliveredFile => ({ name, data: new Blob([new Uint8Array(bytes)], { type: 'image/png' }), refusal });

const reset = (): void => useExportDelivery.setState({ files: [], open: false, last: null, hostRefused: false, deferred: false });

describe('saveRefusal', () => {
  it('tells a role the host does not let save from a host without a save, a file too large, and the rest', () => {
    assert.equal(saveRefusal(new ArtifactError('not_writer', 'Only the owner, on the computer that shares it, can do this.')), 'withheld');
    assert.equal(saveRefusal(new ArtifactError('not_granted', 'downloads was not granted to this page.')), 'withheld');
    assert.equal(saveRefusal(Object.assign(new Error('Saving a download is not available on a hosted server.'), { name: 'ArtifactError', code: 'unsupported' })), 'no_host_save');
    assert.equal(saveRefusal(new ArtifactError('invalid', 'Download over 512 MB.')), 'too_large');
    assert.equal(saveRefusal(new ArtifactError('unavailable', 'HTTP 500')), 'not_saved');
    assert.equal(saveRefusal(new Error('socket hang up')), 'not_saved');
  });
});

describe('what the Export ready dialog says', () => {
  it('names one file or counts them, with each size in KB', () => {
    assert.equal(DELIVERY_WORDS.title(1), 'Export ready');
    assert.equal(DELIVERY_WORDS.title(3), '3 exports ready');
    assert.equal(DELIVERY_WORDS.size(100), '1 KB');
    assert.equal(DELIVERY_WORDS.size(5000), '5 KB');
  });

  it('says to save from here after a browser download it cannot see', () => {
    assert.deepEqual(deliveryNote(file('Plan.png', 'no_host_save'), false), { lead: 'If the download didn\u2019t start, save it from here.' });
  });

  it('asks to try Download again, with dragging out as the other way except on a touch screen', () => {
    assert.deepEqual(deliveryNote(file('Plan.png', 'not_saved'), false), {
      lead: 'The save didn\u2019t go through. Try Download again',
      hint: 'Drag the file out of this window onto your desktop or a folder instead (Chrome or Edge; may not work in the desktop app).',
    });
    assert.deepEqual(deliveryNote(file('Plan.png', 'not_saved'), true), { lead: 'The save didn\u2019t go through. Try Download again' });
  });

  it('names the size a host would not save, rounded up to a tenth of a MB', () => {
    const big = file('Plan.png', 'too_large', 1_048_576 * 2 + 1);
    assert.deepEqual(deliveryNote(big, false), {
      lead: 'This host wouldn\u2019t save Plan.png at 2.1 MB.',
      hint: 'Drag the file out of this window onto your desktop or a folder instead (Chrome or Edge; may not work in the desktop app).',
    });
  });

  it('says nothing without a file to speak of', () => {
    assert.equal(deliveryNote(null, false), undefined);
  });

  it("turns Download off for a file the host's save would refuse again, with the same words", () => {
    const big = file('Plan.png', 'too_large', 1_048_576 * 3);
    assert.equal(downloadBlocked(big, true), deliveryNote(big, false)?.lead);
    assert.equal(downloadBlocked(big, false), undefined);
    assert.equal(downloadBlocked(file('Plan.png', 'not_saved'), true), undefined);
    assert.equal(downloadBlocked(file('Plan.png', 'withheld'), true), DOWNLOADS_WITHHELD_MESSAGE);
  });

  it('offers dragging out unless the host refused this person their downloads', () => {
    assert.equal(canDragOut(file('Plan.png', 'not_saved'), false), true);
    assert.equal(canDragOut(file('Plan.png', 'not_saved'), true), false);
    assert.equal(canDragOut(file('Plan.png', 'withheld'), false), false);
  });

  it('says why a Download from the dialog failed', () => {
    assert.equal(downloadFailedWords('too_large'), 'This file is too large to download here');
    assert.equal(downloadFailedWords('not_saved'), 'The save didn\u2019t go through. Try Download again');
    assert.equal(DELIVERY_WORDS.noDownloadStarted, 'If no download started: Drag the file out of this window onto your desktop or a folder instead (Chrome or Edge; may not work in the desktop app).');
  });

  it('drags a file out as type, name and address', () => {
    assert.equal(dragDownloadData('image/png', 'Plan.png', 'blob:x'), 'image/png:Plan.png:blob:x');
    assert.equal(dragDownloadData('', 'Plan', 'blob:x'), 'application/octet-stream:Plan:blob:x');
  });
});

describe('the Export ready list', () => {
  beforeEach(reset);

  it('opens with a file, and while open takes more in place of one of the same name', () => {
    const first = file('Plan.png', 'not_saved');
    useExportDelivery.getState().handOver(first);
    const other = file('Plan.json', 'not_saved');
    useExportDelivery.getState().handOver(other);
    const again = file('Plan.png', 'no_host_save');
    useExportDelivery.getState().handOver(again);
    const state = useExportDelivery.getState();
    assert.equal(state.open, true);
    assert.deepEqual(state.files, [other, again]);
    assert.equal(state.last, again);
  });

  it('starts over with a file handed over once it closed, and forgets a closed list when it is gone', () => {
    useExportDelivery.getState().handOver(file('Plan.png', 'not_saved'));
    useExportDelivery.getState().setOpen(false);
    const next = file('Plan.json', 'not_saved');
    useExportDelivery.getState().handOver(next);
    assert.deepEqual(useExportDelivery.getState().files, [next]);
    useExportDelivery.getState().settled();
    assert.equal(useExportDelivery.getState().files.length, 1);
    useExportDelivery.getState().setOpen(false);
    useExportDelivery.getState().settled();
    assert.deepEqual(useExportDelivery.getState().files, []);
    assert.equal(useExportDelivery.getState().last, null);
  });

  it('closes once its only file is saved; with more, stops speaking of the saved one', () => {
    const only = file('Plan.png', 'not_saved');
    useExportDelivery.getState().handOver(only);
    useExportDelivery.getState().answered(only, 'saved');
    assert.equal(useExportDelivery.getState().open, false);

    reset();
    const a = file('A.png', 'not_saved');
    const b = file('B.png', 'not_saved');
    useExportDelivery.getState().handOver(a);
    useExportDelivery.getState().handOver(b);
    useExportDelivery.getState().answered(a, 'saved');
    assert.equal(useExportDelivery.getState().last, b);
    useExportDelivery.getState().answered(b, 'saved');
    assert.equal(useExportDelivery.getState().open, true);
    assert.deepEqual(useExportDelivery.getState().files, [a, b]);
    assert.equal(useExportDelivery.getState().last, null);
  });

  it('closes when the host withholds the download, and keeps a new reason on the file otherwise', () => {
    const a = file('A.png', 'not_saved');
    const b = file('B.png', 'not_saved');
    useExportDelivery.getState().handOver(a);
    useExportDelivery.getState().handOver(b);
    useExportDelivery.getState().answered(a, 'too_large');
    const state = useExportDelivery.getState();
    assert.equal(state.files[0]?.refusal, 'too_large');
    assert.equal(state.last, state.files[0]);
    useExportDelivery.getState().answered(b, 'withheld');
    assert.equal(useExportDelivery.getState().open, false);
  });

  it('ignores an answer about a file no longer listed', () => {
    const gone = file('Gone.png', 'not_saved');
    useExportDelivery.getState().handOver(file('Plan.png', 'not_saved'));
    useExportDelivery.getState().answered(gone, 'withheld');
    assert.equal(useExportDelivery.getState().open, true);
  });
});

describe('saveExport', () => {
  beforeEach(reset);

  it('answers with where the host saved the file, and forgets an earlier refusal', async () => {
    useExportDelivery.setState({ hostRefused: true });
    const downloads: DownloadsCapability = { save: async () => ({ savedTo: 'Downloads/Plan.png' }) };
    assert.deepEqual(await saveExport(downloads, 'Plan.png', new Blob(['x'])), { saved: { to: 'host', savedTo: 'Downloads/Plan.png' } });
    assert.equal(useExportDelivery.getState().hostRefused, false);
  });

  it('answers with the kind of refusal instead of rejecting, and remembers a withheld one', async () => {
    const refusing = (error: Error): DownloadsCapability => ({ save: async () => Promise.reject(error) });
    assert.deepEqual(await saveExport(refusing(new ArtifactError('not_writer', 'no')), 'Plan.png', new Blob(['x'])), { refusal: 'withheld' });
    assert.equal(useExportDelivery.getState().hostRefused, true);
    const hosted = Object.assign(new Error('Saving a download is not available on a hosted server.'), { name: 'ArtifactError', code: 'unsupported' });
    assert.deepEqual(await saveExport(refusing(hosted), 'Plan.png', new Blob(['x'])), { refusal: 'no_host_save' });
    assert.equal(useExportDelivery.getState().hostRefused, true, 'a host without a save says nothing about the person');
    assert.deepEqual(await saveExport(refusing(new ArtifactError('unavailable', 'HTTP 502')), 'Plan.png', new Blob(['x'])), { refusal: 'not_saved' });
    assert.equal(useExportDelivery.getState().hostRefused, false);
  });
});

describe('the Export notes dialog', () => {
  it('lists each note once, and keeps them while it shuts', () => {
    useExportNotes.getState().show(['A.', 'B.', 'A.']);
    assert.equal(useExportNotes.getState().open, true);
    assert.deepEqual(useExportNotes.getState().notes, ['A.', 'B.']);
    useExportNotes.getState().close();
    assert.equal(useExportNotes.getState().open, false);
    assert.deepEqual(useExportNotes.getState().notes, ['A.', 'B.']);
  });
});

describe('files left for the person', () => {
  beforeEach(reset);

  it('keeps a replacement while typing, then forgets files saved elsewhere or dismissed', () => {
    const state = useExportDelivery.getState;
    state().handOver(file('A.csv', 'not_saved'), true);
    state().handOver(file('B.csv', 'not_saved'), true);
    const updated = file('A.csv', 'not_saved', 32);
    state().handOver(updated, true);
    assert.equal(state().open, false);
    assert.equal(state().deferred, true);
    assert.deepEqual(state().files.map((x) => [x.name, x.data.size]), [['B.csv', 3000], ['A.csv', 32]]);
    state().heardHost(null, 'A.csv');
    assert.deepEqual(state().files.map((x) => x.name), ['B.csv']);
    assert.equal(state().last, state().files[0]);
    state().setOpen(true);
    assert.equal(state().deferred, false);
    state().handOver({ ...file('C.csv', 'not_saved'), removeOnSave: true }, true);
    assert.equal(state().open, true);
    state().answered(state().files[1]!, 'saved');
    assert.deepEqual(state().files.map((x) => x.name), ['B.csv']);
    state().answered(state().files[0]!, 'saved');
    assert.equal(state().open, false);
    state().settled();
    assert.deepEqual(state().files, []);
  });

  it('skips a cancelled download and drops all offers as soon as exports are withheld', async () => {
    const state = useExportDelivery.getState;
    const current = file('A.csv', 'not_saved');
    state().handOver(current);
    for (const reason of [new DOMException('Cancelled', 'AbortError'), { code: 'declined' }, { code: 'aborted' }]) {
      const answer = await saveExport({ save: async () => { throw reason; } }, current.name, current.data);
      assert.deepEqual(answer, { refusal: 'cancelled' });
      assert.deepEqual(state().files, [current]);
    }
    const refused = await saveExport({ allowed: false, save: async () => { throw new Error('must not start'); } }, current.name, current.data);
    assert.deepEqual(refused, { refusal: 'withheld' });
    assert.equal(state().open, false);
    assert.equal(state().files.length, 0);
    assert.equal(state().hostRefused, true);
    assert.equal(downloadBlocked(file('A.csv', 'withheld'), false), DOWNLOADS_WITHHELD_MESSAGE);
  });

  it('does not turn a managed browser into an unguarded fallback', async () => {
    let calls = 0;
    const downloads: DownloadsCapability = {
      browser: true,
      check: async () => { calls++; throw new ArtifactError('not_writer', 'Export turned off'); },
      save: async () => { throw new Error('must not start'); },
    };
    assert.deepEqual(await saveExport(downloads, 'B.csv', new Blob()), { refusal: 'withheld' });
    assert.equal(calls, 1);
    downloads.check = async () => { calls++; };
    downloads.save = async () => { throw Object.assign(new Error('No save'), { name: 'ArtifactError', code: 'unsupported' }); };
    assert.deepEqual(await saveExport(downloads, 'B.csv', new Blob()), { refusal: 'host_unavailable' });
    assert.equal(calls, 2);
  });

  it('explains permanent refusals with no advice to drag on touch screens', () => {
    for (const code of ['rejected_extension', 'extension_not_enabled', 'host_unavailable', 'too_large'] as const) {
      const entry = file('a.b.csv', code);
      assert.equal(saveRefusal({ code }), code);
      assert.ok(downloadBlocked(entry, true));
      assert.doesNotMatch(deliveryNote(entry, true)?.lead ?? '', /drag/i);
      assert.equal(deliveryNote(entry, true)?.hint, undefined);
      assert.equal(canDragOut(entry, false), code !== 'host_unavailable');
      if (code.endsWith('extension') || code === 'extension_not_enabled') assert.match(deliveryNote(entry, false)?.lead ?? '', /\.csv files/);
    }
  });
});
