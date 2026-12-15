/** A library rename must survive the next content write, including from an already open type server. */
import { tempDir } from './helpers.ts';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { LIBRARY_ROUTES, type ArtifactRecord, type DaemonState } from '@openartifactsai/protocol';
import { TYPES, contentDirOf, type TypeName } from '../../type-server/src/types.ts';
import { TITLE_FROM, readArtifactTitle } from '../../type-server/src/title.ts';
import { api, readDaemon } from '../src/client.ts';
import { startDaemon, type Daemon } from '../src/daemon.ts';

let daemon: Daemon;
let state: DaemonState;
before(async () => {
  daemon = await startDaemon({ port: 0, quiet: true, browse: null });
  state = (await readDaemon())!;
});
after(() => daemon.close());

function make(type: TypeName, locked = false): ArtifactRecord {
  const root = tempDir('oa-rename-');
  const dir = join(root, contentDirOf(type));
  const record = daemon.store.create({ root, type, title: 'Original' });
  mkdirSync(dir, { recursive: true });
  for (const [path, bytes] of Object.entries(TYPES[type].scaffold(record.title, dir))) {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    if (locked && path === 'doc.json') {
      const doc = JSON.parse(String(bytes));
      doc.locked = { by: { id: 'owner', name: 'Owner' }, at: new Date().toISOString() };
      writeFileSync(file, JSON.stringify(doc));
    } else writeFileSync(file, bytes);
  }
  return record;
}

function rename(id: string, title: string) {
  return api<{ title?: string; code?: string; message?: string }>(state, LIBRARY_ROUTES.update, { id, title });
}

for (const type of Object.keys(TITLE_FROM) as TypeName[]) {
  test(`library rename persists in a ${type} artifact before first open`, async () => {
    const { id, root } = make(type);
    const result = await rename(id, '  Second title  ');
    assert.equal(result.title, 'Second title', JSON.stringify(result));
    assert.equal(await readArtifactTitle(root, type), 'Second title');
    assert.equal(daemon.store.require(id).title, 'Second title');
  });
}

test('a locked document refuses the library rename without changing either copy', async () => {
  const { id, root } = make('docs', true);
  const path = join(root, 'doc/doc.json');
  const before = readFileSync(path);
  const answer = await rename(id, 'Denied');
  assert.equal(answer.code, 'not_granted');
  assert.match(answer.message!, /locked/i);
  assert.equal(daemon.store.require(id).title, 'Original');
  assert.deepEqual(readFileSync(path), before);
});

test('a rename repairs a stale title in an open document even when the library already has that name', async () => {
  const record = make('docs');
  await daemon.openPage(record);
  daemon.store.update(record.id, { title: 'Library only' });
  assert.equal((await rename(record.id, 'Library only')).title, 'Library only');
  assert.equal(await readArtifactTitle(record.root, 'docs'), 'Library only');
});

test('an unreadable title file is never replaced with a new project on rename', async () => {
  const { id, root } = make('slides');
  const file = join(root, 'project/deck.json');
  writeFileSync(file, '{unfinished');
  assert.ok((await rename(id, 'New')).code);
  assert.equal(readFileSync(file, 'utf8'), '{unfinished');
  assert.equal(daemon.store.require(id).title, 'Original');
});

test('a delayed content report cannot erase a newer name', async () => {
  const { id } = make('docs');
  assert.equal((await rename(id, 'Latest')).title, 'Latest');
  const response = await fetch(`${state.url}/api/open-artifacts.type.touch`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${daemon.typeToken('docs')}` },
    body: JSON.stringify({ id, author: '', paths: ['doc/doc.json'], title: 'Original' }),
  });
  assert.equal(response.status, 200);
  assert.equal(daemon.store.require(id).title, 'Latest');
});

test('a newer release prevents even a library rename from modifying the artifact', async () => {
  const { id, root } = make('docs');
  daemon.store.update(id, { typeRelease: '99.0.0' });
  assert.equal((await rename(id, 'Too old')).code, 'newer_release');
  assert.equal(daemon.store.require(id).title, 'Original');
  assert.equal(await readArtifactTitle(root, 'docs'), 'Original');
});

test('the next start finishes a confirmed file write but never replays an unconfirmed rename', async () => {
  const saved = make('docs');
  const refused = make('docs', true);
  const superseded = make('docs');
  for (const record of [saved, superseded]) {
    assert.equal((await rename(record.id, 'Persisted')).title, 'Persisted');
  }
  // Simulate a crash after only the file was saved, a refusal and a newer library edit.
  daemon.store.update(saved.id, { title: 'Original' });
  daemon.store.update(superseded.id, { title: 'Later' });
  const pending = (id: string) => daemon.store.fileOf(id) + '.rename';
  const records = [saved, refused, superseded];
  for (const record of records) {
    writeFileSync(pending(record.id), JSON.stringify({ previous: 'Original', title: 'Persisted' }));
  }
  daemon.close();
  daemon = await startDaemon({ port: 0, quiet: true, browse: null });
  state = (await readDaemon())!;
  assert.equal(daemon.store.require(saved.id).title, 'Persisted');
  assert.equal(daemon.store.require(refused.id).title, 'Original');
  assert.equal(await readArtifactTitle(refused.root, 'docs'), 'Original');
  assert.equal(daemon.store.require(superseded.id).title, 'Later');
  for (const record of records) assert.equal(existsSync(pending(record.id)), false);
});

test('a missing built-in editor cannot bypass a document lock with a library-only rename', async () => {
  const record = make('docs', true);
  daemon.close();
  daemon = await startDaemon({ port: 0, quiet: true, browse: null, builtinTypesDir: null });
  state = (await readDaemon())!;
  assert.equal((await rename(record.id, 'Bypass')).code, 'type_missing');
  assert.equal(daemon.store.require(record.id).title, 'Original');
});
