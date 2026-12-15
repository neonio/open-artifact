import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRuntime, type CapabilityMap, type CapabilityName } from '@openartifactsai/runtime';
import { createRestoreGuard, filmHistorySource, readSavedFilm } from '../src/history/history.ts';
import { startSession } from '../src/host/session.ts';
import { viewOnlyProvider } from '../src/host/view-only.ts';

test('Motion connects to version history when the host keeps it', async (t) => {
  const history = {};
  const runtime = createRuntime({
    get<K extends CapabilityName>(name: K) {
      return (name === 'history' ? history : name === 'db' ? {} : null) as CapabilityMap[K] | null;
    },
  });
  const location = new URL('https://example.invalid/film/');
  Object.assign(globalThis, { window: { openartifacts: runtime, location }, location });
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'location');
  });
  assert.equal((await startSession()).history, history);
  const dbOnly = createRuntime({
    get<K extends CapabilityName>(name: K) {
      return (name === 'db' ? {} : null) as CapabilityMap[K] | null;
    },
  });
  Object.assign(globalThis, { window: { openartifacts: dbOnly, location } });
  assert.equal((await startSession()).history, null);
  assert.equal(await viewOnlyProvider({ get: (name) => runtime.use(name) }).get('history'), null);
});

test('a historical cut reads its own documents without unrelated project or page data', async () => {
  const expected = ['film/meta', 'film/script', 'assets/clip', 'modules/title.js', 'versions/v2', 'version-modules/v2.scenes.json', 'version-edits/v2.recut.json'];
  const paths = [...expected.map((key) => 'db/' + key), 'project/notes.txt', 'db/look/ask', 'db/film/meta/child', 'db/pieces/1'];
  const files = async () => Object.fromEntries(paths.map((path) => [path, { sha256: 'a', size: 1 }]));
  const read = async (n: number, path: string) => JSON.stringify({ n, path });
  const documents = await readSavedFilm({ files, read }, 5);
  assert.deepEqual([...documents.keys()].sort(), expected.sort());
  assert.deepEqual(documents.get('film/meta'), { n: 5, path: 'db/film/meta' });
  await assert.rejects(readSavedFilm({ files, read: async () => { throw new Error(); } }, 5), /Cannot read db\/film\/meta in version 5/);
  await assert.rejects(readSavedFilm({ files, read: async () => '[]' }, 5), /invalid document/);
});

test('a restore requires both the role and a fresh host grant after saving, including single-file restores', async () => {
  let role = false;
  let granted = true;
  let saved = false;
  const calls: unknown[] = [];
  const source = filmHistorySource({
    list: async () => ({ versions: [], notices: [], canRestore: granted }),
    restore: async (n, paths) => {
      calls.push([n, paths, saved]);
      return { version: 6, changed: paths ?? [] };
    },
    diff: async () => { throw new Error(); },
    onChange: () => () => undefined,
    dismissNotice: async () => undefined,
  }, () => role, async (restore) => {
    await Promise.resolve();
    saved = true;
    return restore();
  });
  assert.equal((await source.list()).canRestore, false);
  await assert.rejects(source.restore(4), /permission/);
  assert.equal(saved, false);
  role = true;
  const denied = source.restore(4);
  granted = false;
  await assert.rejects(denied, /permission/);
  assert.equal((await source.list()).canRestore, false);
  granted = true;
  const downgraded = source.restore(4, ['db/film/meta']);
  role = false;
  await assert.rejects(downgraded, /permission/);
  assert.deepEqual(calls, []);
  role = true;
  saved = false;
  await source.restore(4, ['db/film/meta']);
  assert.deepEqual(calls, [[4, ['db/film/meta'], true]]);
});

test('a failed or incomplete save blocks restore and releases the write lock', async () => {
  let pending = 1;
  let failed = true;
  const store = {
    flush: async () => { if (failed) throw new Error('offline'); },
    getSnapshot: () => ({ pending, status: 'ready' as const, loadState: 'live' as const }),
  };
  const guard = createRestoreGuard(() => store);
  const forbidden = async () => assert.fail('restore ran without a clean save');
  await assert.rejects(guard.withSavedFilm(forbidden), /offline/);
  assert.equal(guard.restoring(), false);
  failed = false;
  await assert.rejects(guard.withSavedFilm(forbidden), /Save the current film/);
  pending = 0;
  await assert.rejects(guard.withSavedFilm(async () => {
    assert.equal(guard.restoring(), true);
    await assert.rejects(guard.withSavedFilm(forbidden), /finish loading or restoring/);
    throw new Error('host refused');
  }), /host refused/);
  assert.equal(guard.restoring(), false);
  assert.equal(await guard.withSavedFilm(async () => 1), 1);
});
