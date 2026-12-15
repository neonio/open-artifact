/** A video in a doc outside the page: written as markdown it stays a video, and files that can't play one name it. */

import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { type Block, isAtom, mediaType, videoType, walk } from '@openartifactsai/docs-core';
import { putDocBlob } from '../src/docs/blobs.ts';
import { birth, type DocPerson, runCall } from '../src/docs/calls.ts';
import { DocStore, docDirOf } from '../src/docs/store.ts';
import { exportDocFile } from '../src/docs/transfer.ts';

const person: DocPerson = { id: 'owner', name: 'Owner' };
const clip = readFileSync(new URL('../../../e2e/fixtures/docs/clip.mp4', import.meta.url));
const ascii = (text: string) => Uint8Array.from(text, ch => ch.charCodeAt(0));

const mediaOf = (blocks: Block[]) => {
  for (const { block } of walk(blocks)) for (const item of block.inline ?? []) if (isAtom(item) && item.atom === 'media') return item.attrs ?? {};
  return null;
};

describe('videos outside the page', () => {
  const roots: string[] = [];
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('knows an MP4 or WebM by its header, and not a picture or sound in the same box layout', () => {
    assert.equal(videoType(clip), 'video/mp4');
    assert.equal(videoType(Uint8Array.from([0x1a, 0x45, 0xdf, 0xa3, 0, 0])), 'video/webm');
    assert.equal(videoType(ascii('\0\0\0\x18ftypheic\0\0\0\0')), null);
    assert.equal(videoType(ascii('\0\0\0\x18ftypM4A \0\0\0\0')), null);
    assert.equal(mediaType(ascii('GIF89a\x01\0\x01\0')), 'image/gif');
  });

  it('keeps an uploaded MP4 as a video when markdown places it, and exports it by name', async () => {
    const root = mkdtempSync(join(tmpdir(), 'open-artifacts-docs-video-'));
    roots.push(root);
    assert.equal(birth(docDirOf(root), { name: 'Clips', doc: { markdown: '# Clips\n\nBefore the clip.\n' } }, person).status, 200);
    const store = DocStore.open(docDirOf(root));
    const ref = putDocBlob(root, clip);
    assert.ok(readdirSync(join(root, '_blobs')).includes(`${ref.slice(5)}.mp4`), 'the stored file is not named as an MP4');

    const write = (markdown: string) => runCall(store, { tool: 'update', ref: { object: 'node', id: '' }, payload: { ops: [{ op: 'insert', target: { kind: 'root' }, side: 'end', source: { markdown } }] } }, person);
    write(`![Launch clip](${ref})`);
    const tab = store.tabIds()[0]!;
    assert.equal(mediaOf(store.doc(tab).blocks)?.mime, 'video/mp4');

    // A markdown read writes it as a picture would be; written back, the doc's own video stays one.
    const read = (kind: string) => JSON.stringify(runCall(store, { tool: 'read', ref: { object: 'node', id: '' }, payload: { kind } }, person).body);
    assert.ok(read('outline').includes("mime='video/mp4'"), 'the outline does not say it is a video');
    const markdown = (JSON.parse(read('markdown')) as { markdown: string }).markdown;
    assert.ok(markdown.includes(`![Launch clip](${ref})`), markdown);
    write(`![Launch clip, again](${ref})`);
    const videos = [];
    for (const { block } of walk(store.doc(tab).blocks)) for (const item of block.inline ?? []) if (isAtom(item) && item.atom === 'media') videos.push(item.attrs?.mime);
    assert.deepEqual(videos, ['video/mp4', 'video/mp4']);

    const text = (await exportDocFile(store, person, new URLSearchParams({ format: 'text' }))).bytes.toString('utf8');
    assert.match(text, /^\[video\]$/m);
    const page = (await exportDocFile(store, person, new URLSearchParams({ format: 'html' }))).bytes.toString('utf8');
    assert.ok(page.includes('[video]') && !/<img/.test(page), 'the print page does not say a video stood there');
  });
});
