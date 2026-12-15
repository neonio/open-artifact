import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { MovPart } from '@openartifactsai/wasm-motion';
import { DISK_FRAMES_FOLDER, DISK_LEFT_MS, framesOnDisk, sweepDiskFrames } from '../src/mov/disk.ts';
import type { DiskFile, DiskFolder, DiskLocks, DiskPlace, DiskWritable } from '../src/mov/disk.ts';
import { encodeMov } from '../src/mov/encode.ts';
import type { ExportSurface } from '../src/gif/surface.ts';
import type { MovPlan } from '../src/mov/plan.ts';
import type { ExportFrame } from '../src/types.ts';

/** A disk of `quota` bytes, as the origin private file system works: a file holds what was written once it is closed. */
class Disk {
  used = 0;
  readonly quota: number;
  constructor(quota: number) {
    this.quota = quota;
  }
}

class FakeFile implements DiskFile {
  bytes: Uint8Array = new Uint8Array(0);
  private readonly disk: Disk;
  constructor(disk: Disk) {
    this.disk = disk;
  }
  async createWritable(): Promise<DiskWritable> {
    const disk = this.disk;
    let swap: Uint8Array[] = [];
    let ended = false;
    const dropSwap = (): void => {
      disk.used -= swap.reduce((sum, bytes) => sum + bytes.byteLength, 0);
      swap = [];
    };
    return {
      write: async (bytes) => {
        if (ended) throw new TypeError('the file is closed');
        if (disk.used + bytes.byteLength > disk.quota) {
          ended = true;
          throw new DOMException('no room', 'QuotaExceededError');
        }
        disk.used += bytes.byteLength;
        swap.push(bytes.slice());
      },
      close: async () => {
        if (ended) throw new TypeError('the file is closed');
        ended = true;
        this.bytes = await join(swap as Uint8Array<ArrayBuffer>[]);
      },
      abort: async () => {
        ended = true;
        dropSwap();
      },
    };
  }
  async getFile(): Promise<Blob> {
    return new Blob([this.bytes as Uint8Array<ArrayBuffer>]);
  }
}

class FakeFolder implements DiskFolder {
  readonly entries = new Map<string, FakeFolder | FakeFile>();
  private readonly disk: Disk;
  constructor(disk: Disk) {
    this.disk = disk;
  }
  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<FakeFolder> {
    let entry = this.entries.get(name);
    if (entry === undefined) {
      if (options?.create !== true) throw new DOMException(name, 'NotFoundError');
      entry = new FakeFolder(this.disk);
      this.entries.set(name, entry);
    }
    if (!(entry instanceof FakeFolder)) throw new DOMException(name, 'TypeMismatchError');
    return entry;
  }
  async getFileHandle(name: string, options?: { create?: boolean }): Promise<FakeFile> {
    let entry = this.entries.get(name);
    if (entry === undefined) {
      if (options?.create !== true) throw new DOMException(name, 'NotFoundError');
      entry = new FakeFile(this.disk);
      this.entries.set(name, entry);
    }
    if (!(entry instanceof FakeFile)) throw new DOMException(name, 'TypeMismatchError');
    return entry;
  }
  async removeEntry(name: string, options?: { recursive?: boolean }): Promise<void> {
    const entry = this.entries.get(name);
    if (entry === undefined) throw new DOMException(name, 'NotFoundError');
    if (entry instanceof FakeFolder && entry.entries.size > 0 && options?.recursive !== true) throw new DOMException(name, 'InvalidModificationError');
    this.entries.delete(name);
  }
  async *keys(): AsyncIterable<string> {
    yield* [...this.entries.keys()];
  }
  /** The folder's entries, folders ending in "/". */
  names(): string[] {
    return [...this.entries].map(([name, entry]) => (entry instanceof FakeFolder ? `${name}/` : name)).sort();
  }
}

/** Web Locks of one origin: a lock is held until its holder lets it go. */
function fakeLocks(): DiskLocks & { held: Set<string> } {
  const held = new Set<string>();
  return {
    held,
    request: async (name, holding) => {
      held.add(name);
      await holding();
      held.delete(name);
    },
    query: async () => ({ held: [...held].map((name) => ({ name })) }),
  };
}

function place(quota = Number.POSITIVE_INFINITY, locks: DiskLocks | null = fakeLocks()): Omit<DiskPlace, 'root'> & { root(): Promise<FakeFolder>; disk: Disk } {
  const disk = new Disk(quota);
  const root = new FakeFolder(disk);
  return { disk, root: async () => root, room: async () => disk.quota - disk.used, locks, now: () => 1_000_000 };
}

async function join(parts: MovPart[]): Promise<Uint8Array> {
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

/** A frame of `size` bytes, each frame's its own. */
const frameBytes = (size: number, seed: number): Uint8Array<ArrayBuffer> => new Uint8Array(size).map((_, index) => (index * 31 + seed * 7) & 0xff);

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

test('frames on disk go into a file a chunk at a time, and the movie is made of slices of the chunks', async () => {
  const where = place();
  const frames = await framesOnDisk(where, 15_000);
  assert.ok(frames !== null);
  const locks = where.locks as DiskLocks & { held: Set<string> };
  assert.deepEqual([...locks.held], [`${DISK_FRAMES_FOLDER}/${frames.folder}`], 'the page holds its frames while it has them');
  const kept = [0, 1, 2, 3, 4, 5, 6, 7].map((seed) => frameBytes(seed === 2 ? 7 : 5000, seed));
  for (const bytes of kept) await frames.keep(bytes);
  const mine = await (await (await where.root()).getDirectoryHandle(DISK_FRAMES_FOLDER)).getDirectoryHandle(frames.folder);
  assert.deepEqual(mine.names(), ['0.bin', '1.bin', '2.bin'], 'a chunk closed at each 15 000 bytes, the third still being written');
  assert.equal((mine.entries.get('0.bin') as FakeFile).bytes.byteLength, 15_000);

  const parts = await frames.parts();
  assert.deepEqual(
    parts.map((part) => (part instanceof Blob ? 'disk' : 'page')),
    ['disk', 'disk', 'page', 'disk', 'disk', 'disk', 'disk', 'disk'],
    'a frame of a few bytes stays in the page',
  );
  assert.deepEqual(await join(parts), await join(kept));
  assert.equal((mine.entries.get('2.bin') as FakeFile).bytes.byteLength, 5000, 'the last chunk is closed when the movie is made');

  frames.release();
  await settle();
  assert.deepEqual((await (await where.root()).getDirectoryHandle(DISK_FRAMES_FOLDER)).names(), [], 'let go, the frames are removed');
  assert.deepEqual([...locks.held], [], 'and the lock is freed');
});

test('frames the disk has no room for stay in the page, with those not yet sure to be kept there: none is lost', async () => {
  // Room for seven frames: two chunks of three are closed, the seventh is written into a third, and the eighth fails.
  const where = place(37_000);
  const frames = await framesOnDisk(where, 15_000);
  assert.ok(frames !== null);
  const kept = Array.from({ length: 9 }, (_, index) => frameBytes(5000, index));
  for (const bytes of kept) await frames.keep(bytes);
  const parts = await frames.parts();
  assert.deepEqual(
    parts.map((part) => (part instanceof Blob ? 'disk' : 'page')),
    ['disk', 'disk', 'disk', 'disk', 'disk', 'disk', 'page', 'page', 'page'],
    'the seventh frame was written but its chunk never closed: it is in the page too',
  );
  assert.deepEqual(await join(parts), await join(kept));
  const mine = await (await (await where.root()).getDirectoryHandle(DISK_FRAMES_FOLDER)).getDirectoryHandle(frames.folder);
  assert.deepEqual(mine.names(), ['0.bin', '1.bin'], 'the chunk that failed is removed');
  assert.equal(where.disk.used, 30_000, 'what it took is given back');
  frames.release();
});

test('frames stay in the page where the browser has no room, or no file system of the page’s own', async () => {
  assert.equal(await framesOnDisk(null), null);
  assert.equal(await framesOnDisk(place(20_000), 15_000), null, 'room for less than two chunks');
  const locks = fakeLocks();
  const opaque: DiskPlace = { ...place(), locks, root: () => Promise.reject(new DOMException('opaque origin', 'SecurityError')) };
  assert.equal(await framesOnDisk(opaque, 15_000), null);
  await settle();
  assert.deepEqual([...locks.held], [], 'the lock taken is freed');
});

test('a sweep removes the frames of pages gone, and only those', async () => {
  const where = place();
  const locks = where.locks as DiskLocks & { held: Set<string> };
  const all = await (await where.root()).getDirectoryHandle(DISK_FRAMES_FOLDER, { create: true });
  for (const name of ['1-gone', '2-open']) await (await all.getDirectoryHandle(name, { create: true })).getFileHandle('0.bin', { create: true });
  locks.held.add(`${DISK_FRAMES_FOLDER}/2-open`);
  await sweepDiskFrames(where);
  assert.deepEqual(all.names(), ['2-open/'], 'frames a page still holds stay');

  // Without Web Locks, frames left longer than a long export takes are taken for left behind.
  const lockless = place(Number.POSITIVE_INFINITY, null);
  const old = await (await lockless.root()).getDirectoryHandle(DISK_FRAMES_FOLDER, { create: true });
  const now = lockless.now();
  for (const name of [`${now - DISK_LEFT_MS - 1}-old`, `${now - 60_000}-new`, 'other']) await old.getDirectoryHandle(name, { create: true });
  await sweepDiskFrames(lockless);
  assert.deepEqual(old.names(), [`${now - 60_000}-new/`, 'other/']);

  await sweepDiskFrames(place());
  await sweepDiskFrames(null);
});

test('a sweep leaves the frames of a MOV being written in another page', async () => {
  const where = place();
  const writing = await framesOnDisk(where, 15_000);
  assert.ok(writing !== null);
  await writing.keep(frameBytes(5000, 0));
  const other = await framesOnDisk(where, 15_000);
  assert.ok(other !== null, 'which sweeps first');
  await sweepDiskFrames(where);
  const all = await (await where.root()).getDirectoryHandle(DISK_FRAMES_FOLDER);
  assert.deepEqual(all.names(), [`${other.folder}/`, `${writing.folder}/`].sort());
  writing.release();
  other.release();
});

const shown: Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'> = { hidden: false, addEventListener: () => undefined, removeEventListener: () => undefined };
const page = shown as Document;
const plan: MovPlan = { width: 32, height: 32, fps: 10, frames: 6 };
/** Each frame painted is noise of its own, so it keeps about four bytes a pixel. */
function noisy(): ExportSurface {
  let painted = 0;
  return {
    paint: () => void painted++,
    pixels: () => new Uint8ClampedArray(32 * 32 * 4).map((_, index) => (index * 97 + painted * 13 + ((index * index) >> 3)) & 0xff),
  };
}
const frame: ExportFrame = () => Promise.resolve({ close: () => undefined } as ImageBitmap);

test('a MOV whose frames waited on disk is the same file, and its frames go once nothing reads it', async () => {
  const inPage = await encodeMov({ plan, frame, audio: null, supersample: false, surface: noisy, page, frames: async () => null });
  const where = place();
  let unread: (() => void) | null = null;
  let madeOf: Blob | null = null;
  const made = await encodeMov({
    plan,
    frame,
    audio: null,
    supersample: false,
    surface: noisy,
    page,
    frames: () => framesOnDisk(where, 15_000),
    releaseWhenUnread: (movie, release) => {
      madeOf = movie;
      unread = release;
    },
  });
  assert.equal(madeOf, made.blob);
  assert.deepEqual(new Uint8Array(await made.blob.arrayBuffer()), new Uint8Array(await inPage.blob.arrayBuffer()));
  const all = await (await where.root()).getDirectoryHandle(DISK_FRAMES_FOLDER);
  assert.equal(all.names().length, 1, 'the frames stay while the movie may be read');
  const chunks = [...(all.entries.values().next().value as FakeFolder).entries.values()] as FakeFile[];
  assert.ok(chunks.reduce((sum, chunk) => sum + chunk.bytes.byteLength, 0) >= plan.frames * 4096, 'every frame waited on disk');
  assert.ok(unread !== null);
  (unread as () => void)();
  await settle();
  assert.deepEqual(all.names(), []);
});

test('a MOV that stops lets its frames on disk go at once', async () => {
  const where = place();
  const broken = new Error('a frame could not be drawn');
  let asked = 0;
  const failing: ExportFrame = () => (++asked === 4 ? Promise.reject(broken) : frame(0 as never, 0, 0));
  await assert.rejects(
    encodeMov({ plan, frame: failing, audio: null, supersample: false, surface: noisy, page, frames: () => framesOnDisk(where, 15_000), releaseWhenUnread: () => assert.fail('nothing to read') }),
    (error: unknown) => error === broken,
  );
  await settle();
  assert.deepEqual((await (await where.root()).getDirectoryHandle(DISK_FRAMES_FOLDER)).names(), []);
});
