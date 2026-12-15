/** Tests of the project save engine: debounce, one save at a time, conflicts, remote changes held by a text edit, catching up, and loading. */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ArtifactError, type FilesChangedEvent, type PublishBatch, type PublishResult } from '@openartifactsai/runtime';
import { createProjectSync, readProject, type ProjectSaveState } from '../src/project-sync.ts';

const settle = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
};

/** Timers driven by hand. */
function fakeTimers() {
  let now = 0;
  let next = 0;
  const queue: Array<{ id: number; at: number; run: () => void }> = [];
  return {
    set(run: () => void, ms: number) {
      queue.push({ id: ++next, at: now + ms, run });
      return next;
    },
    clear(handle: unknown) {
      const at = queue.findIndex((t) => t.id === handle);
      if (at >= 0) queue.splice(at, 1);
    },
    /** Moves the clock, running what falls due. */
    advance(ms: number) {
      now += ms;
      for (;;) {
        queue.sort((a, b) => a.at - b.at);
        const due = queue[0];
        if (!due || due.at > now) break;
        queue.shift();
        due.run();
      }
    },
    pending: () => queue.map((t) => t.at - now),
  };
}

/** A host holding files by hash, checking `ifMatch`. `gate` holds publishes until released. */
function fakeHost(initial: Record<string, string>) {
  let version = 0;
  const files = new Map<string, { text: string; hash: string }>();
  const write = (path: string, text: string) => {
    const hash = `h${++version}`;
    files.set(path, { text, hash });
    return hash;
  };
  for (const [path, text] of Object.entries(initial)) write(path, text);
  const listeners = new Set<(event: FilesChangedEvent) => void>();
  const published: PublishBatch[] = [];
  const reads: string[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  let gate: Promise<void> | null = null;
  /** Hold the reply, not the write: the files are on disk, the page has not heard back. */
  let reply: Promise<void> | null = null;
  const unreadable = new Set<string>();
  let refuse: 'not_writer' | 'offline' | null = null;
  const artifact = {
    id: 'a',
    title: async () => 'Title',
    list: async () => Object.fromEntries([...files].map(([path, file]) => [path, { sha256: file.hash, size: file.text.length }])),
    readText: async (path: string) => {
      reads.push(path);
      if (unreadable.has(path)) throw new ArtifactError('unavailable', path);
      const file = files.get(path);
      if (!file) throw new ArtifactError('not_found', path);
      return file.text;
    },
    readBytes: async () => new Uint8Array(),
    async publish(batch: PublishBatch): Promise<PublishResult> {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      published.push(batch);
      try {
        if (gate) await gate;
        if (refuse === 'not_writer') throw new ArtifactError('not_writer', 'no');
        if (refuse === 'offline') throw new ArtifactError('unavailable', 'offline');
        const conflicts = Object.entries(batch)
          .filter(([path, file]) => file?.ifMatch !== undefined && (files.get(path)?.hash ?? null) !== file?.ifMatch)
          .map(([path, file]) => ({ path, expected: file?.ifMatch ?? null, actual: files.get(path)?.hash ?? null }));
        if (conflicts.length) throw new ArtifactError('conflict', 'stale', conflicts);
        const hashes: Record<string, string | null> = {};
        for (const [path, file] of Object.entries(batch)) {
          if (file) hashes[path] = write(path, file.content);
          else {
            files.delete(path);
            hashes[path] = null;
          }
        }
        if (reply) await reply;
        return { hashes };
      } finally {
        inFlight--;
      }
    },
    onChange(listener: (event: FilesChangedEvent) => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
  return {
    artifact,
    files,
    published,
    reads,
    maxInFlight: () => maxInFlight,
    /** Someone else writes `path`; the host tells the page. */
    theirs(path: string, text: string, notify = true) {
      const hash = write(path, text);
      if (notify) for (const listener of listeners) listener({ changes: { [path]: hash } });
      return hash;
    },
    hold() {
      let release!: () => void;
      gate = new Promise((resolve) => (release = resolve));
      return () => {
        gate = null;
        release();
      };
    },
    /** Writes go through, their replies wait until released. */
    holdReply() {
      let release!: () => void;
      reply = new Promise((resolve) => (release = resolve));
      return () => {
        reply = null;
        release();
      };
    },
    /** Someone else deletes `path`, unheard. */
    remove(path: string) {
      files.delete(path);
    },
    unreadable(path: string) {
      unreadable.add(path);
    },
    /** The change stream started again: what was written meanwhile was not heard. */
    resync() {
      for (const listener of listeners) listener({ changes: {}, resync: true });
    },
    refuse(kind: 'not_writer' | 'offline' | null) {
      refuse = kind;
    },
  };
}

/** A toy editor: each file is a text; a remote change to a dirty file merges as `theirs+mine`. */
function toyEditor(host: ReturnType<typeof fakeHost>, options: { maxRetries?: number } = {}) {
  const docs = new Map<string, { text: string; saved: string; hash: string | null }>();
  for (const [path, file] of host.files) docs.set(path, { text: file.text, saved: file.text, hash: file.hash });
  let save: ProjectSaveState = 'saved';
  let readOnly = false;
  let held: string | null = null;
  let changed: () => void = () => undefined;
  let ended: () => void = () => undefined;
  const log: string[] = [];
  const timers = fakeTimers();
  const sync = createProjectSync<Record<string, string>, { applied: string[] }>({
    artifact: () => host.artifact,
    saveDelay: 700,
    ...(options.maxRetries === undefined ? {} : { maxRetries: options.maxRetries }),
    readOnly: () => readOnly,
    isDirty: () => !readOnly && [...docs.values()].some((doc) => doc.text !== doc.saved),
    save: () => save,
    setSave(next) {
      save = next;
      log.push(`save:${next}`);
    },
    collect() {
      const batch: PublishBatch = {};
      const sent: Record<string, string> = {};
      for (const [path, doc] of docs) {
        if (doc.text === doc.saved) continue;
        batch[path] = { content: doc.text, ifMatch: doc.hash };
        sent[path] = doc.text;
      }
      return { batch, sent };
    },
    acknowledge(sent, hashes) {
      for (const [path, text] of Object.entries(sent)) {
        const doc = docs.get(path)!;
        docs.set(path, { ...doc, saved: text, hash: hashes[path] ?? null });
      }
    },
    saved: () => log.push('saved'),
    lostWriteAccess() {
      readOnly = true;
      save = 'readonly';
      log.push('lost');
    },
    remote: {
      begin: () => ({ applied: [] }),
      file(path, _hash, run) {
        const doc = docs.get(path);
        return {
          hash: doc?.hash,
          held: held === path,
          apply(text, hash) {
            const current = docs.get(path);
            const dirty = current && current.text !== current.saved;
            const mine = dirty ? current.text.slice(current.saved.length) : '';
            docs.set(path, { text: (text ?? '') + mine, saved: text ?? '', hash });
            run.applied.push(path);
          },
        };
      },
      end: (run) => void (run.applied.length && log.push(`remote:${run.applied.join(',')}`)),
    },
    known: () => docs.keys(),
    watchChanges: (listener) => void (changed = listener),
    watchTextEdit: (listener) => void (ended = listener),
    timers,
    window: null,
  });
  sync.start();
  return {
    sync,
    docs,
    log,
    timers,
    /** A local edit: appends `more` to the file. */
    edit(path: string, more: string) {
      const doc = docs.get(path)!;
      docs.set(path, { ...doc, text: doc.text + more });
      changed();
    },
    holdEdit(path: string | null) {
      const was = held;
      held = path;
      if (was && !path) ended();
    },
    save: () => save,
  };
}

describe('createProjectSync', () => {
  it('debounces saves: one publish after the last change', async () => {
    const host = fakeHost({ 'project/a.txt': 'a' });
    const editor = toyEditor(host);
    editor.edit('project/a.txt', '1');
    assert.equal(editor.save(), 'dirty');
    editor.timers.advance(500);
    editor.edit('project/a.txt', '2');
    editor.timers.advance(500);
    editor.edit('project/a.txt', '3');
    assert.deepEqual(editor.timers.pending(), [700]);
    editor.timers.advance(699);
    await settle();
    assert.equal(host.published.length, 0);
    editor.timers.advance(1);
    await settle();
    assert.equal(host.published.length, 1);
    assert.equal(host.files.get('project/a.txt')?.text, 'a123');
    assert.deepEqual(editor.log.slice(-3), ['save:saving', 'save:saved', 'saved']);
  });

  it('never overlaps saves; a change during a save saves again after it', async () => {
    const host = fakeHost({ 'project/a.txt': 'a' });
    const editor = toyEditor(host);
    const release = host.hold();
    editor.edit('project/a.txt', '1');
    editor.timers.advance(700);
    await settle();
    assert.equal(host.published.length, 1);
    // A change and an explicit flush while the save is out: no second publish yet.
    editor.edit('project/a.txt', '2');
    await editor.sync.flush();
    editor.timers.advance(700);
    await settle();
    assert.equal(host.published.length, 1);
    release();
    await settle();
    // Still dirty after the save landed: saved again after the delay.
    assert.deepEqual(editor.timers.pending(), [700]);
    editor.timers.advance(700);
    await settle();
    assert.equal(host.published.length, 2);
    assert.equal(host.maxInFlight(), 1);
    assert.equal(host.files.get('project/a.txt')?.text, 'a12');
    assert.equal(editor.save(), 'saved');
  });

  it('re-saves right away when a flush was asked for during a clean save', async () => {
    const host = fakeHost({ 'project/a.txt': 'a' });
    const editor = toyEditor(host);
    const release = host.hold();
    editor.edit('project/a.txt', '1');
    editor.timers.advance(700);
    await settle();
    void editor.sync.flush();
    release();
    await settle();
    assert.deepEqual(editor.timers.pending(), [0]);
  });

  it('settles: waits out a save already running, then writes what changed meanwhile', async () => {
    const host = fakeHost({ 'project/a.txt': 'a' });
    const editor = toyEditor(host);
    const release = host.hold();
    editor.edit('project/a.txt', '1');
    editor.timers.advance(700);
    await settle();
    editor.edit('project/a.txt', '2');
    let settled = false;
    const done = editor.sync.settle().then(() => void (settled = true));
    await settle();
    assert.equal(settled, false, 'still waiting on the first save');
    release();
    await done;
    assert.equal(host.published.length, 2);
    assert.equal(host.files.get('project/a.txt')?.text, 'a12');
    assert.equal(editor.save(), 'saved');
  });

  it('settles at once with nothing unsaved, and gives up while offline', async () => {
    const host = fakeHost({ 'project/a.txt': 'a' });
    const editor = toyEditor(host);
    await editor.sync.settle();
    assert.equal(host.published.length, 0);
    host.refuse('offline');
    editor.edit('project/a.txt', '1');
    await editor.sync.settle();
    assert.equal(host.published.length, 1);
    assert.equal(editor.save(), 'offline');
  });

  it('on a conflict reads theirs, lets the editor merge, and retries', async () => {
    const host = fakeHost({ 'project/a.txt': 'a' });
    const editor = toyEditor(host);
    editor.edit('project/a.txt', '+mine');
    host.theirs('project/a.txt', 'theirs', false);
    editor.timers.advance(700);
    await settle();
    assert.equal(host.published.length, 2);
    assert.equal(host.published[1]!['project/a.txt']?.content, 'theirs+mine');
    assert.equal(host.files.get('project/a.txt')?.text, 'theirs+mine');
    assert.ok(editor.log.includes('remote:project/a.txt'));
    assert.equal(editor.save(), 'saved');
  });

  it('gives up after the retry bound and backs off as offline', async () => {
    const host = fakeHost({ 'project/a.txt': 'a' });
    const editor = toyEditor(host, { maxRetries: 2 });
    // Someone writes again every time we read: every attempt conflicts.
    const readText = host.artifact.readText;
    host.artifact.readText = async (path) => {
      const text = await readText(path);
      host.theirs(path, `${text}!`, false);
      return text;
    };
    editor.edit('project/a.txt', '1');
    host.theirs('project/a.txt', 'b', false);
    editor.timers.advance(700);
    await settle();
    assert.equal(host.published.length, 3);
    assert.equal(editor.save(), 'offline');
    assert.deepEqual(editor.timers.pending(), [4000]);
  });

  it('backs off while offline and resets on retryNow', async () => {
    const host = fakeHost({ 'project/a.txt': 'a' });
    const editor = toyEditor(host);
    host.refuse('offline');
    editor.edit('project/a.txt', '1');
    editor.timers.advance(700);
    await settle();
    assert.deepEqual(editor.timers.pending(), [4000]);
    editor.timers.advance(4000);
    await settle();
    assert.deepEqual(editor.timers.pending(), [8000]);
    // A new change keeps the offline badge.
    editor.edit('project/a.txt', '2');
    assert.equal(editor.save(), 'offline');
    host.refuse(null);
    editor.sync.retryNow();
    editor.timers.advance(0);
    await settle();
    assert.equal(editor.save(), 'saved');
  });

  it('settles on saved at once when a failed save leaves nothing to save', async () => {
    const host = fakeHost({ 'project/a.txt': 'a' });
    const editor = toyEditor(host);
    host.refuse('offline');
    const release = host.hold();
    editor.edit('project/a.txt', '1');
    editor.timers.advance(700);
    await settle();
    assert.equal(editor.save(), 'saving');
    // The edit is undone while its save is on the way, and the save then fails.
    const doc = editor.docs.get('project/a.txt')!;
    editor.docs.set('project/a.txt', { ...doc, text: doc.saved });
    release();
    await settle();
    assert.equal(editor.save(), 'saved');
    assert.deepEqual(editor.timers.pending(), []);
    assert.equal(editor.log.at(-1), 'saved');
  });

  it('goes read-only when write access is lost and stops saving', async () => {
    const host = fakeHost({ 'project/a.txt': 'a' });
    const editor = toyEditor(host);
    host.refuse('not_writer');
    editor.edit('project/a.txt', '1');
    editor.timers.advance(700);
    await settle();
    assert.ok(editor.log.includes('lost'));
    assert.deepEqual(editor.timers.pending(), []);
    editor.edit('project/a.txt', '2');
    assert.deepEqual(editor.timers.pending(), []);
  });

  it('applies remote changes, skipping known hashes', async () => {
    const host = fakeHost({ 'project/a.txt': 'a' });
    const editor = toyEditor(host);
    host.theirs('project/a.txt', 'theirs');
    await settle();
    assert.equal(editor.docs.get('project/a.txt')?.text, 'theirs');
    const reads = host.reads.length;
    await editor.sync.applyRemote({ 'project/a.txt': editor.docs.get('project/a.txt')!.hash });
    assert.equal(host.reads.length, reads);
  });

  it('keeps the last good file after a failed pushed read and accepts an explicit deletion', async () => {
    const host = fakeHost({ 'project/a.txt': 'working copy' });
    const editor = toyEditor(host);
    host.unreadable('project/a.txt');
    host.theirs('project/a.txt', 'not readable');
    await settle();
    assert.equal(editor.docs.get('project/a.txt')?.text, 'working copy');
    await editor.sync.applyRemote({ 'project/a.txt': null });
    assert.deepEqual(editor.docs.get('project/a.txt'), { text: '', saved: '', hash: null });
  });

  it('ignores an older response even when it arrives after a multi-file update', async () => {
    const host = fakeHost({ 'project/a.txt': 'A', 'project/b.txt': 'B' });
    const editor = toyEditor(host);
    const read = host.artifact.readText;
    let release = () => {};
    const delayed = new Promise<void>(resolve => { release = resolve; });
    host.artifact.readText = async path => {
      const value = read(path);
      if (path === 'project/a.txt') await delayed;
      return value;
    };
    const older = editor.sync.applyRemote({
      'project/a.txt': host.theirs('project/a.txt', 'old A', false),
      'project/b.txt': host.theirs('project/b.txt', 'old B', false),
    });
    const hash = host.theirs('project/b.txt', 'new B', false);
    await editor.sync.applyRemote({ 'project/a.txt': null, 'project/b.txt': hash });
    release();
    await older;
    assert.deepEqual(editor.docs.get('project/a.txt'), { text: '', saved: '', hash: null });
    assert.deepEqual(editor.docs.get('project/b.txt'), { text: 'new B', saved: 'new B', hash });
  });

  it('defers a remote change to a file held by a text edit until the edit ends', async () => {
    const host = fakeHost({ 'project/a.txt': 'a', 'project/b.txt': 'b' });
    const editor = toyEditor(host);
    editor.holdEdit('project/a.txt');
    host.theirs('project/a.txt', 'A');
    host.theirs('project/b.txt', 'B');
    await settle();
    assert.equal(editor.docs.get('project/a.txt')?.text, 'a');
    assert.equal(editor.docs.get('project/b.txt')?.text, 'B');
    assert.deepEqual(host.reads, ['project/b.txt']);
    editor.holdEdit(null);
    await settle();
    assert.equal(editor.docs.get('project/a.txt')?.text, 'A');
  });

  it('does not defer while resolving a conflict (forced)', async () => {
    const host = fakeHost({ 'project/a.txt': 'a' });
    const editor = toyEditor(host);
    editor.edit('project/a.txt', '+mine');
    editor.holdEdit('project/a.txt');
    host.theirs('project/a.txt', 'theirs', false);
    editor.timers.advance(700);
    await settle();
    assert.equal(host.files.get('project/a.txt')?.text, 'theirs+mine');
  });
});

describe('catching up after the change stream was down', () => {
  it('merges what was written meanwhile, new and deleted files included, and skips what it holds', async () => {
    const host = fakeHost({ 'project/a.txt': 'a', 'project/b.txt': 'b', 'project/c.txt': 'c' });
    const editor = toyEditor(host);
    host.theirs('project/a.txt', 'A', false);
    host.theirs('project/d.txt', 'D', false);
    host.remove('project/b.txt');
    host.resync();
    await settle();
    assert.equal(editor.docs.get('project/a.txt')?.text, 'A');
    assert.equal(editor.docs.get('project/d.txt')?.text, 'D');
    assert.equal(editor.docs.get('project/b.txt')?.hash, null);
    assert.equal(editor.docs.get('project/c.txt')?.text, 'c');
    assert.deepEqual(host.reads.sort(), ['project/a.txt', 'project/d.txt']);
  });

  it('keeps unsaved edits, merged on top of theirs', async () => {
    const host = fakeHost({ 'project/a.txt': 'a' });
    const editor = toyEditor(host);
    editor.edit('project/a.txt', '+mine');
    host.theirs('project/a.txt', 'theirs', false);
    host.resync();
    await settle();
    assert.equal(editor.docs.get('project/a.txt')?.text, 'theirs+mine');
    editor.timers.advance(700);
    await settle();
    assert.equal(host.files.get('project/a.txt')?.text, 'theirs+mine');
  });

  // 2026-11-27: a catch-up while a save had written but not returned took the save for someone else's change and
  // merged the unsaved edit on top of it again, so the next save wrote it twice.
  it('keeps a new edit pushed after our write but before its acknowledgement', async () => {
    const host = fakeHost({ 'project/a.txt': 'a' });
    const editor = toyEditor(host);
    const release = host.holdReply();
    editor.edit('project/a.txt', '+1');
    editor.timers.advance(700);
    await settle();
    const hash = host.theirs('project/a.txt', 'a+1+elsewhere');
    await settle();
    release();
    await settle();
    editor.timers.advance(700);
    await settle();
    assert.deepEqual(editor.docs.get('project/a.txt'), { text: 'a+1+elsewhere', saved: 'a+1+elsewhere', hash });
    assert.equal(host.published.length, 1);
  });

  it('waits out a save that has written but not returned, instead of taking it for theirs', async () => {
    const host = fakeHost({ 'project/a.txt': 'a' });
    const editor = toyEditor(host);
    const release = host.holdReply();
    editor.edit('project/a.txt', '+1');
    editor.timers.advance(700);
    await settle();
    assert.equal(host.files.get('project/a.txt')?.text, 'a+1');
    host.resync();
    await settle();
    // An edit meanwhile waits for the catch-up, then saves.
    editor.edit('project/a.txt', '+2');
    editor.timers.advance(700);
    await settle();
    assert.equal(host.published.length, 1);
    release();
    await settle();
    editor.timers.advance(700);
    await settle();
    assert.equal(host.files.get('project/a.txt')?.text, 'a+1+2');
    assert.equal(editor.docs.get('project/a.txt')?.text, 'a+1+2');
    assert.equal(host.reads.length, 0);
    assert.equal(editor.save(), 'saved');
  });

  it('leaves the project as it is when a read fails', async () => {
    const host = fakeHost({ 'project/a.txt': 'a', 'project/b.txt': 'b' });
    const editor = toyEditor(host);
    host.theirs('project/a.txt', 'A', false);
    host.theirs('project/b.txt', 'B', false);
    host.unreadable('project/b.txt');
    host.resync();
    await settle();
    assert.equal(editor.docs.get('project/a.txt')?.text, 'a');
    assert.equal(editor.docs.get('project/b.txt')?.text, 'b');
    assert.deepEqual(editor.log.filter((entry) => entry.startsWith('remote:')), []);
  });

  it('settle waits for a catch-up before saving', async () => {
    const host = fakeHost({ 'project/a.txt': 'a' });
    const editor = toyEditor(host);
    host.theirs('project/a.txt', 'theirs', false);
    editor.edit('project/a.txt', '+mine');
    const caught = editor.sync.catchUp();
    await editor.sync.settle();
    await caught;
    assert.equal(host.files.get('project/a.txt')?.text, 'theirs+mine');
    assert.equal(host.published.length, 1);
  });
});

describe('readProject', () => {
  it('reads the named files and every item file', async () => {
    const host = fakeHost({ 'project/index.json': '{}', 'project/items/x.html': 'X', 'project/items/y.html': 'Y', 'project/other.png': '' });
    const read = await readProject(host.artifact, {
      files: ['project/index.json', 'project/missing.css'],
      item: (path) => /^project\/items\/(\w+)\.html$/.exec(path)?.[1],
    });
    assert.equal(read.title, 'Title');
    assert.deepEqual(read.files, { 'project/index.json': { text: '{}', hash: 'h1' }, 'project/missing.css': null });
    assert.deepEqual(read.items, { x: { text: 'X', hash: 'h2' }, y: { text: 'Y', hash: 'h3' } });
    // Item files are read first, then the named ones.
    assert.deepEqual(host.reads, ['project/items/x.html', 'project/items/y.html', 'project/index.json']);
  });

  it('rejects when a read fails for good', async () => {
    const host = fakeHost({ 'project/items/x.html': 'X' });
    host.artifact.readText = async () => {
      throw new ArtifactError('not_found', 'gone');
    };
    await assert.rejects(readProject(host.artifact, { files: [], item: () => 'x' }), /gone/);
  });

  /** Waits that pass at once, noted. */
  const quickClock = () => {
    const waits: number[] = [];
    return { waits, clock: { wait: async (ms: number) => void waits.push(ms), random: () => 0.5 } };
  };
  const items = (path: string) => /^project\/items\/(\w+)\.html$/.exec(path)?.[1];

  it('reads again after server failures and gets the files', async () => {
    const host = fakeHost({ 'project/items/x.html': 'X', 'project/items/y.html': 'Y' });
    const read = host.artifact.readText;
    let failures = 3;
    host.artifact.readText = async (path) => {
      if (path.endsWith('x.html') && failures-- > 0) throw new ArtifactError('unavailable', 'HTTP 503');
      return read(path);
    };
    const { waits, clock } = quickClock();
    const loaded = await readProject(host.artifact, { files: [], item: items }, { clock });
    assert.deepEqual(loaded.items, { x: { text: 'X', hash: 'h1' }, y: { text: 'Y', hash: 'h2' } });
    assert.deepEqual(waits, [187.5, 375, 750]);
  });

  it('stops after five retries of a read', async () => {
    const host = fakeHost({ 'project/items/x.html': 'X' });
    let tries = 0;
    host.artifact.readText = async () => {
      tries++;
      throw new TypeError('Failed to fetch');
    };
    const { waits, clock } = quickClock();
    await assert.rejects(readProject(host.artifact, { files: [], item: items }, { clock }), /Failed to fetch/);
    assert.equal(tries, 6);
    assert.equal(waits.length, 5);
  });

  it('keeps no more than 64 reads in flight', async () => {
    const files: Record<string, string> = {};
    for (let n = 0; n < 150; n++) files[`project/items/s${n}.html`] = `S${n}`;
    const host = fakeHost(files);
    const read = host.artifact.readText;
    let now = 0;
    let most = 0;
    host.artifact.readText = async (path) => {
      most = Math.max(most, ++now);
      await new Promise((resolve) => setImmediate(resolve));
      now--;
      return read(path);
    };
    const loaded = await readProject(host.artifact, { files: [], item: items });
    assert.equal(Object.keys(loaded.items).length, 150);
    assert.equal(most, 64);
  });

  it('gives up when more files wait to be retried than read at once, and most reads fail', async () => {
    const files: Record<string, string> = {};
    for (let n = 0; n < 100; n++) files[`project/items/s${n}.html`] = `S${n}`;
    const host = fakeHost(files);
    let tries = 0;
    host.artifact.readText = async () => {
      tries++;
      throw new ArtifactError('unavailable', 'HTTP 502');
    };
    const { waits, clock } = quickClock();
    await assert.rejects(readProject(host.artifact, { files: [], item: items }, { clock }), /HTTP 502/);
    // The 65th file to fail ends the load, long before the files' retries are spent.
    assert.ok(tries < 2 * 100, `${tries} reads`);
    assert.ok(waits.length < 2 * 64, `${waits.length} waits`);
  });

  it('waits out failures of up to 64 files at once', async () => {
    const files: Record<string, string> = {};
    for (let n = 0; n < 64; n++) files[`project/items/s${n}.html`] = `S${n}`;
    const host = fakeHost(files);
    let tries = 0;
    host.artifact.readText = async () => {
      tries++;
      throw new ArtifactError('unavailable', 'HTTP 502');
    };
    const { clock } = quickClock();
    await assert.rejects(readProject(host.artifact, { files: [], item: items }, { clock }), /HTTP 502/);
    assert.ok(tries > 64 * 2, `${tries} reads`);
  });

  it('reports a server failure, not the refusal that followed it', async () => {
    const host = fakeHost({ 'project/items/x.html': 'X' });
    let tries = 0;
    host.artifact.readText = async () => {
      if (tries++ === 0) throw new ArtifactError('unavailable', 'HTTP 500');
      throw new ArtifactError('not_writer', 'access revoked');
    };
    const { clock } = quickClock();
    await assert.rejects(readProject(host.artifact, { files: [], item: items }, { clock }), /HTTP 500/);
  });

  it('a second try keeps the files it read at the same hash, and forgets them once loaded', async () => {
    const host = fakeHost({ 'project/items/x.html': 'X', 'project/items/y.html': 'Y' });
    const read = host.artifact.readText;
    let yReadable = false;
    host.artifact.readText = async (path) => {
      if (path.endsWith('y.html') && !yReadable) throw new ArtifactError('not_found', 'y missing');
      return read(path);
    };
    const kept = new Map<string, { text: string; hash: string }>();
    await assert.rejects(readProject(host.artifact, { files: [], item: items }, { kept }));
    assert.deepEqual([...kept.keys()], ['project/items/x.html']);
    yReadable = true;
    host.reads.length = 0;
    const loaded = await readProject(host.artifact, { files: [], item: items }, { kept });
    assert.deepEqual(host.reads, ['project/items/y.html']);
    assert.equal(loaded.items.x?.text, 'X');
    assert.equal(kept.size, 0);
  });

  it('reads a kept file again when its hash moved', async () => {
    const host = fakeHost({ 'project/items/x.html': 'X' });
    const kept = new Map([['project/items/x.html', { text: 'old', hash: 'h0' }]]);
    const loaded = await readProject(host.artifact, { files: [], item: items }, { kept });
    assert.equal(loaded.items.x?.text, 'X');
    assert.deepEqual(host.reads, ['project/items/x.html']);
  });

  it('forgets the kept files and reads once more when refused access', async () => {
    const host = fakeHost({ 'project/items/x.html': 'X', 'project/items/y.html': 'Y' });
    const read = host.artifact.readText;
    let refusals = 1;
    host.artifact.readText = async (path) => {
      if (refusals-- > 0) throw new ArtifactError('not_writer', 'access revoked');
      return read(path);
    };
    const kept = new Map([['project/items/x.html', { text: 'X', hash: 'h1' }]]);
    const loaded = await readProject(host.artifact, { files: [], item: items }, { kept });
    assert.equal(loaded.items.y?.text, 'Y');
    assert.deepEqual(host.reads, ['project/items/x.html', 'project/items/y.html']);
  });
});
