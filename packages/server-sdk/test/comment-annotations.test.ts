/**
 * Annotated comments in `CommentStore`: the picture kept under `_comments/<message id>/` and read back, removed with
 * its message or thread, never left behind by a failed write, never written or read through a link out of the
 * artifact folder; stable thread numbers (`n`, the file's `next`); and what the agent reads (`agentView`).
 */

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { deflateSync } from 'node:zlib';
import { ANNOTATION_LIMITS } from '@openartifactsai/protocol';
import { CommentStore, agentView } from '../src/frame/comments.ts';
import { FrameError } from '../src/frame/files.ts';

/** A real PNG of `width`×`height` grey pixels. */
export function tinyPng(width = 2, height = 1): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer): number => {
    let c = 0xffffffff;
    for (const b of bytes) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (name: string, data: Buffer): Buffer => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(name, 'ascii'), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([length, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 0; // greyscale
  const rows = Buffer.concat(Array.from({ length: height }, () => Buffer.concat([Buffer.from([0]), Buffer.alloc(width, 0x80)])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

const webp = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.alloc(8)]);

const annotation = (picture = true) => ({
  version: 1,
  space: { kind: 'slide', unit: 'px', width: 1600, height: 900 },
  frame: { x: 10, y: 10, w: 100, h: 50 },
  targets: [{ id: 'title-1', kind: 'text', label: 'Title' }],
  marks: [{ kind: 'rect', color: '#e03131', x1: 0, y1: 0, x2: 120, y2: 70, width: 4, covers: [0] }],
  ...(picture ? { picture: { png: tinyPng().toString('base64'), thumb: webp.toString('base64'), width: 2, height: 1 } } : {}),
});

function folder(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'open-artifacts-annotate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const refused = (code: string, match?: RegExp) => (error: unknown) => error instanceof FrameError && error.code === code && (!match || match.test(error.message));

test('a picture is kept beside comments.json, named in the message, read back and removed with its message', (t) => {
  const root = folder(t);
  const store = new CommentStore(root);
  const thread = store.create({ anchor: 'a', label: 'Slide 1', text: '', annotation: annotation() });
  const message = thread.messages[0]!;
  assert.equal(message.text, '', 'marks may stand without words');
  assert.deepEqual(message.annotation?.picture, { file: 'marked.png', thumb: 'thumb.webp', width: 2, height: 1 });
  assert.match(message.annotation!.capturedAt, /^\d{4}-\d{2}-\d{2}T/);
  const dir = join(root, '_comments', message.id);
  assert.deepEqual(readdirSync(dir).sort(), ['marked.png', 'thumb.webp'], 'no temp file is left');
  assert.deepEqual(readFileSync(join(dir, 'marked.png')), tinyPng());
  assert.equal(JSON.stringify(JSON.parse(readFileSync(join(root, 'comments.json'), 'utf8'))).includes('base64'), false);

  const png = store.readPicture(thread.id, message.id, 'marked.png');
  assert.equal(png.contentType, 'image/png');
  assert.deepEqual(png.bytes, tinyPng());
  assert.equal(store.readPicture(`#${thread.n}`, message.id, 'thumb.webp').contentType, 'image/webp');
  assert.throws(() => store.readPicture(thread.id, message.id, '../comments.json'), refused('invalid_argument'));
  assert.throws(() => store.readPicture(thread.id, '../x', 'marked.png'), refused('invalid_argument'));
  assert.throws(() => store.readPicture(thread.id, 'm_none', 'marked.png'), refused('not_found'));

  const { message: reply } = store.addMessage(thread.id, { kind: 'user', name: 'Jim' }, 'And here', { annotation: annotation() });
  assert.ok(existsSync(join(root, '_comments', reply.id, 'marked.png')));
  store.remove(thread.id, reply.id);
  assert.equal(existsSync(join(root, '_comments', reply.id)), false, 'a deleted message takes its picture');
  store.remove(thread.id);
  assert.equal(existsSync(dir), false, 'a deleted thread takes its pictures');
});

test('an annotation without a picture keeps its marks; a bad one is refused and nothing is written', (t) => {
  const root = folder(t);
  const store = new CommentStore(root);
  const thread = store.create({ anchor: 'a', label: 'x', text: 'Look', annotation: annotation(false) });
  assert.equal(thread.messages[0]!.annotation?.picture, undefined);
  assert.equal(existsSync(join(root, '_comments')), false);
  assert.throws(() => store.create({ text: 'x', annotation: { ...annotation(false), marks: [{ kind: 'rect', color: 'red' }] } }), refused('invalid_argument', /^annotation: /));
  assert.throws(() => store.create({ text: 'x', annotation: { ...annotation(), picture: { png: webp.toString('base64'), width: 2, height: 1 } } }), refused('invalid_argument', /not a PNG/));
  assert.throws(() => store.create({ text: 'x', annotation: { ...annotation(), picture: { png: tinyPng().toString('base64'), width: 3, height: 1 } } }), refused('invalid_argument', /2×1, not 3×1/));
  assert.throws(() => store.create({ text: 'x', annotation: { ...annotation(), picture: { png: tinyPng().toString('base64'), thumb: Buffer.from('GIF89a').toString('base64'), width: 2, height: 1 } } }), refused('invalid_argument', /thumbnail/));
  assert.throws(() => store.create({ text: '  ', annotation: { ...annotation(false), marks: [] } }), refused('invalid_argument', /needs text/), 'no marks, no words');
  assert.equal(store.threads().length, 1);
});

test('a write that fails leaves no picture folder behind', (t) => {
  const root = folder(t);
  const store = new CommentStore(root);
  store.create({ text: 'first' });
  assert.throws(() => store.addMessage('c_nope', { kind: 'user', name: 'Jim' }, 'x', { annotation: annotation() }), refused('not_found'));
  // The thread was looked up before the picture was written: nothing was made.
  assert.equal(existsSync(join(root, '_comments')) ? readdirSync(join(root, '_comments')).length : 0, 0);
  // A write of comments.json that throws after the picture is written takes the folder back.
  const failing = new (class extends CommentStore {
    override mutate<T>(fn: Parameters<CommentStore['mutate']>[0]): T {
      return super.mutate((doc) => {
        fn(doc);
        throw new Error('disk full');
      }) as T;
    }
  })(root);
  assert.throws(() => failing.create({ text: 'x', annotation: annotation() }), /disk full/);
  assert.equal(readdirSync(join(root, '_comments')).length, 0);
});

test('an artifact keeps at most ANNOTATION_LIMITS.pictures pictures', (t) => {
  const root = folder(t);
  const store = new CommentStore(root);
  const thread = store.create({ text: 'x' });
  const doc = JSON.parse(readFileSync(join(root, 'comments.json'), 'utf8')) as { threads: { messages: unknown[] }[] };
  const picture = { file: 'marked.png', width: 1, height: 1 };
  doc.threads[0]!.messages = Array.from({ length: ANNOTATION_LIMITS.pictures }, (_, i) => ({ id: `m_${i}`, author: { kind: 'user', name: 'J' }, text: 'x', at: thread.createdAt, annotation: { picture } }));
  writeFileSync(join(root, 'comments.json'), JSON.stringify(doc));
  assert.throws(() => store.addMessage(thread.id, { kind: 'user', name: 'J' }, 'one more', { annotation: annotation() }), refused('too_large', /at most 500 annotation pictures/));
  assert.equal(existsSync(join(root, '_comments')) ? readdirSync(join(root, '_comments')).length : 0, 0);
  // Without its picture it is taken.
  store.addMessage(thread.id, { kind: 'user', name: 'J' }, 'one more', { annotation: annotation(false) });
});

test('a link at _comments that leads out of the artifact folder is never written or read through', (t) => {
  const root = folder(t);
  const outside = folder(t);
  try {
    symlinkSync(outside, join(root, '_comments'), 'junction');
  } catch {
    t.skip('this computer cannot make links');
    return;
  }
  const store = new CommentStore(root);
  assert.throws(() => store.create({ text: 'x', annotation: annotation() }), refused('read_only_path'));
  assert.deepEqual(readdirSync(outside), []);
  // A message that names a picture behind the link is not read through it.
  const thread = store.create({ text: 'x' });
  const doc = JSON.parse(readFileSync(join(root, 'comments.json'), 'utf8')) as { threads: { messages: Record<string, unknown>[] }[] };
  const id = doc.threads[0]!.messages[0]!.id as string;
  mkdirSync(join(outside, id));
  writeFileSync(join(outside, id, 'marked.png'), tinyPng());
  doc.threads[0]!.messages[0]!.annotation = { picture: { file: 'marked.png', width: 2, height: 1 } };
  writeFileSync(join(root, 'comments.json'), JSON.stringify(doc));
  assert.throws(() => store.readPicture(thread.id, id, 'marked.png'), refused('read_only_path'));
  // Removing the thread leaves what is outside alone.
  store.remove(thread.id);
  assert.ok(existsSync(join(outside, id, 'marked.png')));
});

test('threads keep stable numbers: old files are numbered in the order they were made, the same on every read', (t) => {
  const root = folder(t);
  const at = (minute: number) => `2026-12-01T10:${String(minute).padStart(2, '0')}:00.000Z`;
  const old = (id: string, minute: number) => ({ id, anchor: '', label: id, location: {}, status: 'open', createdAt: at(minute), updatedAt: at(minute), messages: [{ id: `m_${id}`, author: { kind: 'user', name: 'J' }, text: id, at: at(minute) }] });
  writeFileSync(join(root, 'comments.json'), JSON.stringify({ version: 1, threads: [old('c_b', 2), old('c_a', 1), old('c_c', 3)] }));
  const store = new CommentStore(root);
  const numbers = () => Object.fromEntries(store.threads({ all: true }).map((thread) => [thread.id, thread.n]));
  assert.deepEqual(numbers(), { c_a: 1, c_b: 2, c_c: 3 });
  assert.deepEqual(numbers(), { c_a: 1, c_b: 2, c_c: 3 }, 'a read does not write, and reads the same');
  assert.equal(JSON.parse(readFileSync(join(root, 'comments.json'), 'utf8')).next, undefined);
  // The first write keeps what reads showed; a new thread takes the next number.
  store.remove('c_c');
  const made = store.create({ text: 'new' });
  assert.equal(made.n, 4, 'the number of a deleted thread is not given again');
  const file = JSON.parse(readFileSync(join(root, 'comments.json'), 'utf8')) as { next: number; threads: { id: string; n: number }[] };
  assert.equal(file.next, 5);
  assert.deepEqual(file.threads.map((thread) => [thread.id, thread.n]), [['c_b', 2], ['c_a', 1], [made.id, 4]]);
  store.setResolved('c_a', true);
  assert.deepEqual(numbers(), { c_a: 1, c_b: 2, [made.id]: 4 });
  assert.equal(store.find(store.load(), '#2').id, 'c_b');
  // A number two threads share (a merge of two copies) stays with the first; the other takes a new one.
  const merged = JSON.parse(readFileSync(join(root, 'comments.json'), 'utf8')) as { threads: Record<string, unknown>[] };
  merged.threads.push({ ...merged.threads[0], id: 'c_twin', n: 2 });
  writeFileSync(join(root, 'comments.json'), JSON.stringify(merged));
  assert.deepEqual(numbers(), { c_a: 1, c_b: 2, [made.id]: 4, c_twin: 5 });
});

test('agentView: the stable number, the place, and each picture as a file to open', (t) => {
  const root = folder(t);
  const store = new CommentStore(root);
  store.create({ text: 'first' });
  const thread = store.create({
    anchor: 'a',
    label: 'Slide 1, title',
    location: { slideId: 's1', target: { id: 'title-1', kind: 'text', bounds: [1, 2, 3, 4] }, space: { kind: 'slide', unit: 'px', width: 1600, height: 900 } },
    text: 'Bigger',
    annotation: annotation(),
  });
  const id = thread.messages[0]!.id;
  const local = agentView(thread, { root });
  assert.equal(local.n, 2);
  assert.equal(local.anchor, 'Slide 1, title', 'anchor stays the label it always was');
  assert.deepEqual(local.target, { id: 'title-1', kind: 'text', bounds: [1, 2, 3, 4] });
  assert.deepEqual(local.space, { kind: 'slide', unit: 'px', width: 1600, height: 900 });
  const message = local.messages[0]!;
  assert.equal(message.annotation?.picture, join(root, '_comments', id, 'marked.png'));
  assert.equal(message.annotation?.marks.length, 1);
  assert.equal(agentView(thread).messages[0]!.annotation?.picture, `_comments/${id}/marked.png`, 'without a local root: the path in the folder');
  // A broken annotation in a hand-edited file is left out, not shown.
  const broken = { ...thread, messages: [{ ...thread.messages[0]!, annotation: { version: 9 } as never }] };
  assert.equal('annotation' in agentView(broken).messages[0]!, false);
  // A thread with nothing new reads as before.
  const plain = agentView(store.threads()[0]!);
  assert.deepEqual(Object.keys(plain), ['id', 'n', 'status', 'where', 'location', 'anchor', 'messages']);
});
