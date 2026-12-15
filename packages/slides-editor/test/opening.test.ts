import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { it } from 'node:test';
import { OpeningFiles, smallFiles } from '../src/lib/opening.ts';

const index = 'project/deck.json';
const first = 'project/slides/one.html';
const meta = (text: string) => ({ size: Buffer.byteLength(text), sha256: createHash('sha256').update(text).digest('hex') });
const indexData = '{"order":["one","two"]}';

it('limits speculative reads, allowing only deck files and preferring small pages', () => {
  const files = { [index]: meta(indexData), [first]: meta('\u4e00'), notes: meta('private'), 'project/deck.css': meta('.note{}') };
  assert.deepEqual(smallFiles(files), [index, 'project/deck.css', first]);
  assert.deepEqual(smallFiles({ ...files, [index]: meta('x'.repeat(65536)) }), [index]);
  const pages = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`project/slides/s${i}.html`, meta('s')]));
  assert.equal(smallFiles({ ...files, ...pages }).length, 64);
  assert.deepEqual(smallFiles(pages), []);
});

it('trusts fresh bytes once, falling through on a changed hash, size, owner, or corrupt response', async () => {
  for (const issue of ['none', 'hash', 'size', 'id', 'corruption', 'read', 'timeout', 'closed']) {
    const files = { [index]: meta(indexData), [first]: meta('page') };
    let requests = 0;
    const host = {
      id: 'book',
      list: async () => files,
      title: async () => 'Book',
      async readBytes(path: string) {
        if (path === index) return Buffer.from(indexData);
        if (issue === 'timeout' || issue === 'closed') return new Promise<Uint8Array>(() => {});
        if (issue === 'read') throw new Error('no early read');
        return Buffer.from(issue === 'corruption' ? 'xxxx' : 'page');
      },
      async readText() { requests++; return 'new page'; },
    };
    const opening = new OpeningFiles();
    try {
      await opening.start(host, issue === 'timeout' ? 10 : 3000);
      if (issue === 'hash') files[first] = meta('text');
      if (issue === 'size') files[first].size++;
      if (issue === 'id') host.id = 'other';
      const read = opening.reader(host);
      await read.list();
      const text = read.readText(first);
      if (issue === 'closed') opening.close();
      assert.equal(await text, issue === 'none' ? 'page' : 'new page', issue);
      assert.equal(await read.readText(first), 'new page');
      assert.equal(requests, issue === 'none' ? 1 : 2);
    } finally { opening.close(); }
  }
});
