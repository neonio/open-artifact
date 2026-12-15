import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { recentFolders, selectFolder, type Folder, type ReadableFile } from '../src/footage/library.ts';
import {
  footageRef,
  restoreLinks,
  followLinks,
  linkFile,
  originalFile,
  forgetHandle,
  playableUrl,
  releaseVideos,
  usingPreview,
  updateCopies,
} from '../src/footage/files.ts';

test('matching is based on file contents, independent of the displayed name', async (t) => {
  t.after(releaseVideos);
  const a = new File(['first video'], 'old.mov');
  const ref = await footageRef(a);
  assert.equal(ref, 'local:v1-11-' + createHash('sha256').update('first video').digest('hex').slice(0, 32));
  const wanted = new Set([ref]);
  assert.equal(await linkFile(new File(['other video'], 'old.mov'), wanted), null);
  const found = new File([a], 'new.mov');
  assert.equal(await linkFile(found, wanted), ref);
  assert.equal(originalFile(ref), found);
  assert.match(playableUrl(ref) ?? '', /^blob:/);
  const preview = { ref: '_blob/' + '1'.repeat(32), at: 0, dur: 3 };
  const asset = { name: 'movie.mp4', ref, mime: 'video/mp4' as const, local: { bytes: 11, preview } };
  updateCopies([asset]);
  assert.equal(usingPreview(ref), undefined);
  await forgetHandle(ref);
  assert.deepEqual(usingPreview(ref), preview);
  updateCopies([{ ...asset, local: { ...asset.local, copies: false } }]);
  assert.equal(playableUrl(ref), null);
});
test('fingerprinting reads only the ends of a large recording and rejects empty files', async () => {
  const m = new Uint8Array(1 << 20);
  const a = new File([m, 'part', m], 'before.mp4');
  const b = new File([m, 'edit', m], 'after.mp4');
  const c = new File([m, 'par', m, 't'], 'again.mp4');
  a.arrayBuffer = () => Promise.reject(new Error('Unexpected full read'));
  assert.equal(await footageRef(a), await footageRef(b));
  assert.notEqual(await footageRef(a), await footageRef(c));
  await assert.rejects(footageRef(new Blob()));
});

function movie(file: File): ReadableFile {
  return {
    name: file.name,
    kind: 'file',
    getFile: async () => file,
  };
}
function directory(...children: (ReadableFile | Folder)[]): Folder {
  return {
    kind: 'directory',
    async *values() {
      yield* children;
    },
  };
}

test('the three most recent distinct folders are available to new clips', async (t) => {
  t.after(releaseVideos);
  const a = directory(),
    b = directory(),
    c = directory(),
    d = directory();
  for (const folder of [a, b, c, a, d]) await selectFolder(folder);
  assert.deepEqual(await recentFolders(), [d, a, c]);
});

test('a folder grant finds later clips in one walk, never prompts on load and respects a disconnect', async (t) => {
  t.after(releaseVideos);
  const before = new File(['abc'], 'renamed.mov');
  const later = new File(['xyz'], 'next.mov');
  const a = await footageRef(before),
    b = await footageRef(later);
  let prompts = 0,
    passes = 0;
  const root: Folder = {
    kind: 'directory',
    queryPermission: async () => (prompts ? 'granted' : 'prompt'),
    requestPermission: async () => {
      prompts++;
      return 'granted';
    },
    async *values() {
      passes++;
      yield movie(new File(['123'], 'next.mov'));
      yield {
        kind: 'directory',
        async *values() {
          throw new Error('inaccessible');
        },
      };
      yield directory(directory(directory(movie(before), movie(later))));
    },
  };
  await selectFolder(root);
  assert.equal((await restoreLinks([a])).get(a), 'ask');
  assert.equal(prompts, 0);
  assert.equal(passes, 0);
  const results = await restoreLinks([a, b], true);
  assert.equal(prompts, 1);
  assert.equal(passes, 1);
  assert.equal(results.get(a), 'ready');
  assert.equal(results.get(b), 'ready');
  assert.equal(originalFile(a), before);
  assert.equal(originalFile(b), later);
  await forgetHandle(a);
  assert.equal((await restoreLinks([a])).get(a), 'absent');
  assert.equal(originalFile(a), undefined);
  assert.equal(passes, 1);
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test('a file arriving just after its reference is found once, without requesting new permission', async (t) => {
  t.after(releaseVideos);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const file = new File(['late'], 'renamed.mp4');
  const ref = await footageRef(file);
  const absent = await footageRef(new File(['stay missing'], 'unused.mov'));
  const first = deferred<void>();
  const calls: string[][] = [];
  let reads = 0;
  await selectFolder({
    kind: 'directory',
    async *values() {
      if (reads++ > 0) yield movie(file);
    },
  });
  const job = followLinks(
    [ref, absent],
    () => true,
    (result) => {
      calls.push([...result.values()]);
      first.resolve();
    },
    new AbortController().signal,
  );
  await first.promise;
  await Promise.resolve();
  assert.deepEqual(calls, [['absent', 'absent']]);
  t.mock.timers.tick(4999);
  assert.equal(reads, 1);
  t.mock.timers.tick(1);
  await job;
  assert.equal(originalFile(ref), file);
  assert.deepEqual(calls, [
    ['absent', 'absent'],
    ['ready', 'absent'],
  ]);
  t.mock.timers.tick(30000);
  assert.equal(reads, 2);
});

test('closing the film cancels pending searches and a permission prompt needs a gesture', async (t) => {
  t.after(releaseVideos);
  const ref = await footageRef(new File(['only in the folder'], 'one.mp4'));
  let reads = 0,
    prompts = 0;
  const root: Folder = {
    kind: 'directory',
    queryPermission: async () => 'prompt',
    requestPermission: async () => {
      prompts++;
      return 'granted';
    },
    async *values() {
      reads++;
      yield movie(new File(['only in the folder'], 'one.mp4'));
    },
  };
  await selectFolder(root);
  const stop = new AbortController();
  await followLinks(
    [ref],
    () => true,
    (states) => {
      assert.equal(states.get(ref), 'ask');
    },
    stop.signal,
  );
  assert.equal(prompts, 0);
  assert.equal(reads, 0);
  root.queryPermission = async () => 'granted';
  const missing = await footageRef(new File(['not here'], 'gone.mov'));
  const checked = deferred<void>();
  const active = followLinks(
    [missing],
    () => true,
    () => checked.resolve(),
    stop.signal,
  );
  await checked.promise;
  await Promise.resolve();
  stop.abort();
  await active;
  assert.equal(reads, 1);
});

test('disconnecting while a folder search is reading a file keeps it disconnected', async (t) => {
  t.after(releaseVideos);
  const file = new File(['stop tracking'], 'one.mp4');
  const ref = await footageRef(file);
  const start = deferred<void>();
  const complete = deferred<File>();
  await selectFolder(
    directory({
      ...movie(file),
      getFile: () => {
        start.resolve();
        return complete.promise;
      },
    }),
  );
  const search = restoreLinks([ref]);
  await start.promise;
  await forgetHandle(ref);
  complete.resolve(file);
  await search;
  assert.equal(originalFile(ref), undefined);
  assert.equal((await restoreLinks([ref])).get(ref), 'absent');
  assert.equal(await linkFile(file), ref);
  assert.equal(originalFile(ref), file);
});

test('search stays within three subfolders of the chosen location', async (t) => {
  t.after(releaseVideos);
  const file = new File(['abcd'], 'deep.mp4');
  await selectFolder(directory(directory(directory(directory(directory(movie(file)))))));
  const ref = await footageRef(file);
  assert.equal((await restoreLinks([ref])).get(ref), 'absent');
  assert.equal(originalFile(ref), undefined);
});

test('local-video produces the same reference as the picker without revealing a path', async (t) => {
  const script = fileURLToPath(new URL('../../../artifact-types/motion/tools/local-video.mjs', import.meta.url));
  const root = mkdtempSync(join(tmpdir(), 'film sources '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, 'personal video.mp4');
  const run = () => spawnSync(process.execPath, [script, file], { encoding: 'utf8' });
  const m = 1 << 20;
  for (const size of [4, m + 1, 2 * m, 2 * m + 1, 5 * m]) {
    const data = new Uint8Array(size);
    data.set([1, 2, 3, 4], size - 4);
    data[Math.floor(size / 2)] = 8;
    writeFileSync(file, data);
    const result = run();
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { ref: await footageRef(new Blob([data])), local: { bytes: size } });
  }
  writeFileSync(file, '');
  assert.equal(run().status, 1);
  rmSync(file);
  const missing = run();
  assert.equal(missing.status, 1);
  assert.ok(!missing.stderr.includes(root));
});
