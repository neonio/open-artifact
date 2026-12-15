import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { JsonRecord } from '@openartifactsai/runtime';
import { PICTURE_TAG } from '@openartifactsai/motion-core';
import { ArtifactStore } from '../src/store.ts';
import { keepMotionPicture, MotionPictures } from '../src/motion-pictures.ts';

test('look sheets expire across a restart without deleting adopted, ordinary or still-used assets', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'motion-inspect-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = new ArtifactStore(root);
  const db = new Map<string, JsonRecord>();
  const host = {
    get: (path: string) => db.get(path) ?? null,
    write: (writes: unknown) => {
      assert.ok(Array.isArray(writes));
      const [first] = writes;
      db.set(first.path, first.data);
      return [first.path];
    },
  };
  const session = new MotionPictures(store, host);
  const ids: string[] = [];
  for (let i = 0; i < 5; i++) {
    const text = Buffer.from(PICTURE_TAG + String(i).repeat(32));
    const bytes = Buffer.concat([Buffer.from([255, 216, 255, 254, 0, text.length + 2]), text, Buffer.from([255, 217])]);
    const blob = await store.putBlob(bytes, 'image/jpeg');
    ids.push(blob.id);
    await session.uploaded(blob.id, bytes);
  }
  const [first, second, kept, saved, used] = ids;
  const permanent = Buffer.from([255, 216, 255, 217]);
  const image = await store.putBlob(permanent, 'image/jpeg');
  await session.uploaded(image.id, permanent);
  db.set('look/seen', { picture: first!, pictures: [first!, second!] });
  assert.equal(await session.expire(first!), false);
  session.stop();
  const resumed = new MotionPictures(store, host);
  resumed.start();
  t.after(() => resumed.stop());
  db.set('assets/photo.jpg', { ref: '/_blob/' + kept });
  resumed.changed(['assets/photo.jpg']);
  db.delete('assets/photo.jpg');
  keepMotionPicture(store, saved!);
  await mkdir(join(root, 'db', 'modules'), { recursive: true });
  await writeFile(join(root, 'db', 'modules', 'slide.json'), JSON.stringify({ ref: '/_blob/' + used }));
  const later = Date.now() + 700000;
  assert.equal(await resumed.expire(first!, later), true);
  assert.equal(host.get('look/seen')?.picture, second);
  assert.equal(await resumed.expire(second!, later), true);
  assert.equal(host.get('look/seen')?.picture, null);
  assert.equal(await store.findBlob(first!), null);
  assert.equal(await store.findBlob(second!), null);
  for (const id of [kept!, saved!, image.id]) assert.equal(await resumed.expire(id, later), false);
  await assert.rejects(resumed.expire(used!, later), /still named/);
  for (const id of [kept!, saved!, image.id, used!]) assert.ok(await store.findBlob(id));
});
