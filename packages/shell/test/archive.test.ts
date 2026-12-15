import assert from 'node:assert/strict';
import { it } from 'node:test';
import { archiveName, archiveSummary, readArchive } from '../src/lib/archive.ts';

it('uses only a bounded numeric summary and a plain zip name for downloads', () => {
  const summary = (header: string) => archiveSummary(new Headers({ 'x-open-artifacts-zip': header }));
  assert.deepEqual(summary('81,65121,2'), { files: 81, bound: 65121, omitted: 2 });
  for (const header of ['a,1,2', '-12,34,1', '1,22,path', '65536,88191,2', '1,4294967296,2']) assert.equal(summary(header), null);
  assert.equal(archiveName('books/May.zip'), 'books_May.zip');
  assert.equal(archiveName('book.zip.log'), 'folder.zip');
  assert.equal(archiveName('..\\item.zip'), 'folder.zip');
  assert.equal(archiveName(''), 'folder.zip');
});

it('accepts a complete stream, measures received bytes and detects a missing end record', async () => {
  const data = new Uint8Array(22);
  new DataView(data.buffer).setUint32(0, 0x06054b50, true);
  let total = 0;
  const result = await readArchive(new Response(data), (n) => { total = n; });
  assert.equal(total, 22);
  assert.equal(result?.files, 0);
  assert.equal(result?.blob.type, 'application/zip');
  assert.equal(await readArchive(new Response(data.slice(0, 21)), () => {}), null);
});
