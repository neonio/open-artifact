import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { type DocFile, type FilesListing, addedWords, binState, bulkChoice, deleteToasts, fileKind, fileLine, fileSections, nextSettle, readListing, sizeWords, verdictOf } from '../src/history/doc-files.ts';

const file = (over: Partial<DocFile> = {}): DocFile => ({ id: 'a'.repeat(32), contentType: 'image/png', bytes: 12_000, by: 'me', addedAt: null, use: 'none', settlesAt: 0, ...over });
const listing = (files: DocFile[], over: Partial<FilesListing> = {}): FilesListing => ({ files, viewer: 'me', owner: false, edit: true, ahead: 0, ...over });

describe('the doc’s files panel', () => {
  it('names each kind and size as the list shows them', () => {
    assert.equal(fileKind('image/webp'), 'image');
    assert.equal(fileKind('video/mp4'), 'video');
    assert.equal(fileKind('text/csv; charset=utf-8'), 'spreadsheet');
    assert.equal(fileKind('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), 'spreadsheet');
    assert.equal(fileKind('application/json'), 'data');
    assert.equal(fileKind('application/pdf'), 'document');
    assert.equal(fileKind('application/zip'), 'file');
    assert.equal(sizeWords(20, 'en-US'), '1 KB');
    assert.equal(sizeWords(12_345, 'en-US'), '12 KB');
    assert.equal(sizeWords(999_600, 'en-US'), '1 MB');
    assert.equal(sizeWords(1_440_000, 'en-US'), '1.4 MB');
    assert.equal(sizeWords(12_600_000, 'en-US'), '13 MB');
    assert.equal(fileLine(file({ bytes: null, contentType: 'video/webm' })), 'Video');
    assert.equal(fileLine(file({ bytes: 2_000_000, contentType: 'text/csv' }), 'en-US'), 'Spreadsheet · 2 MB');
  });

  it('says when and by whom a file was added', () => {
    const now = new Date(2026, 4, 20, 15, 0);
    assert.equal(addedWords(null, 'Ada', now), null);
    assert.match(addedWords(new Date(2026, 4, 20, 9, 5).toISOString(), 'Ada', now, 'en-US')!, /^Added 9:05\sAM by Ada$/);
    assert.equal(addedWords(new Date(2026, 4, 19, 9, 5).toISOString(), null, now, 'en-US'), 'Added yesterday');
    assert.equal(addedWords(new Date(2026, 4, 17).toISOString(), 'Ada', now, 'en-US'), 'Added Sunday by Ada');
    assert.equal(addedWords(new Date(2026, 1, 3).toISOString(), null, now, 'en-US'), 'Added Feb 3');
    assert.equal(addedWords(new Date(2025, 1, 3).toISOString(), null, now, 'en-US'), 'Added Feb 3, 2025');
  });

  it('puts what nothing shows first, and offers deleting only one’s own, once the first minutes are up', () => {
    const now = 1_000_000;
    const mine = file({ id: '1'.repeat(32) });
    const theirs = file({ id: '2'.repeat(32), by: 'them' });
    const fresh = file({ id: '3'.repeat(32), settlesAt: now + 5000 });
    const shown = file({ id: '4'.repeat(32), use: 'in' });
    const gone = file({ id: '5'.repeat(32), use: 'deleted-tab' });
    const list = listing([shown, mine, theirs, fresh, gone]);
    assert.deepEqual(fileSections(list.files).notIn.map(f => f.id), [mine.id, theirs.id, fresh.id, gone.id]);
    assert.deepEqual(fileSections(list.files).inDoc.map(f => f.id), [shown.id]);
    assert.equal(binState(mine, list, false, now), 'ready');
    assert.equal(binState(mine, list, true, now), 'busy');
    assert.equal(binState(theirs, list, false, now), undefined);
    assert.equal(binState(theirs, { ...list, owner: true }, false, now), 'ready');
    assert.equal(binState(fresh, list, false, now), 'later');
    assert.equal(binState(fresh, { ...list, ahead: 6000 }, false, now), 'ready');
    assert.equal(binState(shown, { ...list, owner: true }, false, now), undefined);
    assert.equal(binState(gone, list, false, now), 'ready');
    assert.equal(binState(gone, { ...list, edit: false, owner: true }, false, now), undefined);
    assert.equal(nextSettle(list, now), now + 5000);
  });

  it('keeps possible chart sources out of bulk deletes and lets the owner review them individually', () => {
    const image = file();
    const movie = file({ id: 'v', contentType: 'video/mp4' });
    const csv = file({ id: 'c', contentType: 'text/csv; charset=utf-8' });
    const used = file({ id: 'u', contentType: 'text/csv', use: 'in' });
    const withCharts = readListing({ viewer: 'me', edit: true, charts: true, files: [image, movie, csv, used] });
    assert.deepEqual(bulkChoice(withCharts), { ready: [image, movie], skippedData: true });
    assert.deepEqual(bulkChoice({ ...withCharts, charts: false }), { ready: [image, movie, csv], skippedData: false });
    assert.equal(binState(csv, withCharts, false), 'ready');
    assert.equal(binState(used, withCharts, false), undefined);
  });

  it('says how a run of deletes went', () => {
    assert.deepEqual(deleteToasts({ deleted: 1, absent: 0, inUse: 0, notYours: 0, stopped: null, total: 1 }), [{ title: 'File deleted', type: 'success' }]);
    assert.deepEqual(
      deleteToasts({ deleted: 2, absent: 1, inUse: 1, notYours: 1, stopped: 'unsaved', total: 7 }).map(t => t.title),
      [
        '1 file may be in use, so it wasn’t deleted.',
        'Couldn’t delete 1 file. You can only delete files you added.',
        'Your latest changes aren’t saved yet, so 2 files weren’t deleted. Try again in a moment.',
        '2 files deleted',
      ],
    );
    assert.equal(verdictOf('too_new'), 'in_use');
    assert.equal(verdictOf('not_writer'), 'refused');
    assert.equal(verdictOf('boom'), 'failed');
  });

  it('reads the server’s list, with the clocks’ difference', () => {
    const read = readListing({ files: [{ id: 'x'.repeat(32), contentType: 'image/png', bytes: 3, by: 'me', addedAt: null, use: 'deleted-tab', settlesAt: 0 }, { nope: 1 }], viewer: 'me', owner: true, now: 5000 }, 4000);
    assert.equal(read.files.length, 1);
    assert.equal(read.files[0]!.use, 'deleted-tab');
    assert.equal(read.owner, true);
    assert.equal(read.ahead, 1000);
  });
});
