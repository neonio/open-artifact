import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { exportFile } from '../src/docs/export.ts';
import { DocStore, docDirOf } from '../src/docs/store.ts';
import { readZip } from '../src/unzip.ts';

const owner = { id: 'owner', name: 'Owner' };
const tab = '01cf13d2-7791';
const id = 'a25700b1-c49a-451a-a37a-62f9fd2f351a';
const diagram = { svg: '<svg viewBox="0 0 400 100" aria-label="North &amp; South"><text x="10" y="50" data-text-id="a">South</text></svg>' };

function example(t: TestContext): DocStore {
  const root = mkdtempSync(join(tmpdir(), 'open-artifacts-docs-drawing-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  DocStore.create(docDirOf(root), 'Map', store => {
    store.manifest.visuals = {
      [id]: { id, tab, pub: 1, code: JSON.stringify(diagram), visual: diagram, draft: { basePub: 1, code: 'unfinished', errors: [] } },
    };
    return [{
      id: tab, name: 'Map',
      blocks: [
        { id: 'm.1', type: 'embed', attrs: { ref: `node/${id}`, caption: 'Source <A>', align: 'right', width: 'medium' } },
        { id: 'm.2', type: 'embed', attrs: { ref: `node/${id}`, caption: 'Detail', width: 148 } },
      ],
    }];
  });
  return DocStore.open(docDirOf(root));
}

test('the print page contains self-contained pictures from the publication and keeps their separate captions', async t => {
  const result = await exportFile(example(t), owner, { format: 'html' });
  const html = result.bytes.toString();
  const images = [...html.matchAll(/<img src="data:image\/svg\+xml;base64,([^"]+)" alt="North &amp; South">/g)];
  assert.equal(images.length, 2);
  assert.equal(images[0]![1], images[1]![1]);
  assert.match(Buffer.from(images[0]![1]!, 'base64').toString(), /data-text-id="a">South<\/text>/);
  assert.match(html, /text-align:right.*width:50%.*<figcaption>Source &lt;A&gt;<\/figcaption>.*width:148px.*<figcaption>Detail<\/figcaption>/);
  assert.doesNotMatch(html, /unfinished|<svg/);
  assert.deepEqual(result.notes, []);
});

test('Word holds a shared SVG even without a local browser, with the size and alignment of each placement', async t => {
  const store = example(t);
  const before = process.env.OPEN_ARTIFACTS_CHROME;
  process.env.OPEN_ARTIFACTS_CHROME = join(store.root, 'no-browser');
  t.after(() => {
    if (before === undefined) delete process.env.OPEN_ARTIFACTS_CHROME;
    else process.env.OPEN_ARTIFACTS_CHROME = before;
  });
  const result = await exportFile(store, owner, { format: 'docx', paper: 'letter' });
  const zip = readZip(result.bytes, 4 * 1024 * 1024);
  const xml = zip.get('word/document.xml')!().toString();
  assert.match(zip.get('[Content_Types].xml')!().toString(), /Extension="svg" ContentType="image\/svg\+xml"/);
  assert.match(zip.get('word/media/image1.svg')!().toString(), /data-text-id="a">South/);
  assert.match(zip.get('word/_rels/document.xml.rels')!().toString(), /Target="media\/image1.svg"/);
  assert.equal((xml.match(/<asvg:svgBlip/g) ?? []).length, 2);
  assert.equal([...zip.keys()].filter(name => name.startsWith('word/media/')).length, 1);
  assert.match(xml, /<w:jc w:val="right".*cx="2971800".*descr="North &amp; South".*Source &lt;A&gt;.*cx="1409700".*Detail/);
  assert.deepEqual(result.notes, []);
});

test('a hosted Word export keeps the SVG without starting a browser to make a bitmap', async t => {
  const file = await exportFile(example(t), owner, { format: 'docx' }, false);
  const zip = readZip(file.bytes, 4 * 1024 * 1024);
  assert.deepEqual([...zip.keys()].filter(name => name.startsWith('word/media/')), ['word/media/image1.svg']);
});

test('plain text and Markdown keep the drawing’s name and each caption, without data or code', async t => {
  const store = example(t);
  assert.equal((await exportFile(store, owner, { format: 'text' })).bytes.toString(), 'North & South — Source <A>\n\nNorth & South — Detail\n');
  assert.equal((await exportFile(store, owner, { format: 'markdown' })).bytes.toString(), '_North & South — Source \\<A\\>_\n\n_North & South — Detail_\n');
});

test('unpublished and invalid drawings keep only their captions and are counted in the export notes', async t => {
  const store = example(t);
  const entry = store.manifest.visuals![id]!;
  for (const pub of [0, 1]) {
    entry.pub = pub;
    if (pub) entry.visual = { svg: '<svg viewBox="0 0 200 100" aria-label="Secret"><script>alert(1)</script></svg>' };
    const result = await exportFile(store, owner, { format: 'html' });
    const html = result.bytes.toString();
    assert.doesNotMatch(html, /<img|<script|North|Secret|unfinished/);
    assert.match(html, /Source &lt;A&gt;/);
    assert.equal(result.notes[0]?.count, 2);
    assert.match(result.notes[0]?.what ?? '', /^embed /);
  }
});

test('a suggested figure is absent from the exported document while a proposed removal stays', async t => {
  const store = example(t);
  const [first, second] = store.doc(tab).blocks;
  first!.suggest = { id: 'sg_change', op: 'del' };
  second!.suggest = { id: 'sg_change', op: 'ins' };
  for (const format of ['text', 'markdown', 'html'] as const) {
    const result = await exportFile(store, owner, { format });
    assert.match(result.bytes.toString(), /Source/);
    assert.doesNotMatch(result.bytes.toString(), /Detail/);
    assert.deepEqual(result.notes, []);
  }
});
