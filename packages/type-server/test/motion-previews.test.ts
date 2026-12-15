import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { tagPreview } from '@openartifactsai/motion-core';
import { ArtifactStore } from '../src/store.ts';
import { removePreview } from '../src/motion-previews.ts';

test('preview cleanup protects original uploads and copies referenced by any document', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'motion-copies-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const store = new ArtifactStore(dir);
  const bytes = new Uint8Array(128);
  const original = await store.putBlob(Buffer.from(bytes), 'video/mp4');
  const copy = await store.putBlob(Buffer.from(tagPreview(bytes)), 'video/mp4');
  await mkdir(join(dir, 'db', 'assets'), { recursive: true });
  const data = join(dir, 'db', 'assets', 'clip.mp4.json');
  await writeFile(data, JSON.stringify({ local: { preview: { ref: '/_blob/' + copy.id, at: 0, dur: 2 } } }));
  await assert.rejects(removePreview(store, copy.id), /still named/);
  assert.ok(await store.findBlob(copy.id));
  await rm(data);
  assert.equal(await removePreview(store, copy.id), true);
  assert.equal(await store.findBlob(copy.id), null);
  assert.equal(await removePreview(store, original.id), false);
  assert.ok(await store.findBlob(original.id));
});
