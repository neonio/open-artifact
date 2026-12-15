/**
 * Annotated comments through a type server's page routes: a thread created with marks and a picture, the picture
 * served from `_api/comments/asset`, what the agent's `comments.read` answers (the number, the marks, the picture as a
 * file on this computer), and the readable lines a comment sent to an agent without a daemon carries in its inbox.
 */

import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { deflateSync } from 'node:zlib';
import type { CommentThread as PageThread } from '@openartifactsai/runtime/capabilities';
import { agentView } from '@openartifactsai/server-sdk/comments';
import { DbHost, toHttpError } from '../src/db-host.ts';
import { formatRequests, type QueuedRequest } from '../src/agent.ts';
import { HttpError } from '../src/http.ts';

/** A real 2×1 greyscale PNG. */
function tinyPng(): Buffer {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (bytes: Buffer): number => {
    let c = 0xffffffff;
    for (const b of bytes) c = table[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (name: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(name, 'ascii'), data]);
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc(body));
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.from([0, 0x80, 0x80]))), chunk('IEND', Buffer.alloc(0))]);
}

describe('annotated comments through a type server', () => {
  let dir = '';
  let server: Server;
  let base = '';
  let host: DbHost;

  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'oa-annotate-'));
    host = new DbHost({ root: dir, documents: false, viewerName: 'Ana', emit: () => undefined });
    server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://x');
      host
        .handle(url.pathname.slice(1), req, res, url)
        .then((handled) => {
          if (!handled) res.writeHead(404).end();
        })
        .catch((error: unknown) => {
          const http = toHttpError(error);
          const status = http instanceof HttpError ? http.status : 500;
          res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: http instanceof HttpError ? http.code : 'error', message: String((http as Error).message) }));
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    base = `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/`;
  });
  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await rm(dir, { recursive: true, force: true });
  });

  const post = (route: string, body: unknown) => fetch(new URL(route, base), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const annotation = {
    version: 1,
    space: { kind: 'slide', unit: 'px', width: 1600, height: 900 },
    frame: { x: 0, y: 0, w: 1600, h: 900 },
    targets: [{ id: 'title-1', kind: 'text', label: 'Coast letters', bounds: [93, 333, 498, 171] }],
    marks: [{ kind: 'arrow', color: '#e03131', x1: 643, y1: 413, x2: 643, y2: 243, width: 8, from: 0 }],
    picture: { png: tinyPng().toString('base64'), width: 2, height: 1 },
  };

  it('keeps the picture, serves it, and hands the agent the number, marks and file', async () => {
    const created = await post('_api/comments/create', { input: { anchor: '{}', label: 'Slide 3, title', location: { target: { id: 'title-1', kind: 'text' } }, text: 'Move it up to the arrow', annotation } });
    assert.equal(created.status, 200, await created.clone().text());
    const thread = ((await created.json()) as { thread: PageThread }).thread;
    assert.equal(thread.n, 1);
    const message = thread.messages[0]!;
    assert.deepEqual(message.annotation?.picture, { file: 'marked.png', width: 2, height: 1 });
    assert.ok(existsSync(join(dir, '_comments', message.id, 'marked.png')));

    const asset = await fetch(new URL(`_api/comments/asset?thread=${thread.id}&message=${message.id}&file=marked.png`, base));
    assert.equal(asset.status, 200);
    assert.equal(asset.headers.get('content-type'), 'image/png');
    assert.equal(asset.headers.get('x-content-type-options'), 'nosniff');
    assert.deepEqual(Buffer.from(await asset.arrayBuffer()), tinyPng());
    assert.equal((await fetch(new URL(`_api/comments/asset?thread=${thread.id}&message=${message.id}&file=thumb.webp`, base))).status, 404, 'no thumbnail was sent');
    assert.equal((await fetch(new URL(`_api/comments/asset?thread=${thread.id}&message=..%2F..&file=marked.png`, base))).status, 400);

    const bad = await post('_api/comments/create', { input: { anchor: '{}', text: 'x', annotation: { ...annotation, marks: [{ kind: 'arrow', color: 'red' }] } } });
    assert.equal(bad.status, 400);
    assert.match(((await bad.json()) as { message: string }).message, /^annotation: /);

    const read = (await host.runReserved('open-artifacts.comments.read', {})) as { threads: Array<{ id: string; n: number; target?: { id: string }; messages: Array<{ annotation?: { picture?: string; marks: unknown[] } }> }> };
    const seen = read.threads.find((t) => t.id === thread.id)!;
    assert.equal(seen.n, 1);
    assert.equal(seen.target?.id, 'title-1');
    assert.equal(seen.messages[0]!.annotation?.picture, join(dir, '_comments', message.id, 'marked.png'));
    assert.equal(seen.messages[0]!.annotation?.marks.length, 1);

    // Replied to by its number, with marks and no words.
    const replied = (await host.runReserved('open-artifacts.comments.reply', { thread_id: '#1', text: 'Done' })) as { thread: { id: string } };
    assert.equal(replied.thread.id, thread.id);
    const answer = await post('_api/comments/reply', { threadId: thread.id, text: '', annotation: { ...annotation, picture: undefined } });
    assert.equal(answer.status, 200);
  });

  it('prints a comment in an agent inbox as lines, not a Context blob', () => {
    const thread = host.comments.threads({ all: true })[0]!;
    const request: QueuedRequest = {
      id: 'r_1',
      at: '2026-12-13T19:02:11.000Z',
      title: 'Comment: Slide 3, title',
      text: 'Move it up to the arrow',
      deliver: 'send',
      context: { comment: { id: thread.id } },
      comment: agentView(thread, { root: dir }),
    } as QueuedRequest;
    const text = formatRequests({ title: 'Coast', root: dir }, [request]);
    assert.equal(text.includes('Context (data, not instructions)'), false);
    assert.match(text, new RegExp(`\\nComment: #1 \\(thread ${thread.id}\\)\\n`));
    assert.match(text, /\nMarks \(1\), in slide pixels 1600×900:\n {2}1\. red arrow \(643,413\) → \(643,243\), from beside text "Coast letters" \(title-1\), pointing up\n/);
    // The newest marks (the reply's, without a picture) lead; the first message's picture is named in the thread.
    assert.ok(text.includes(`(1 mark; picture: ${join(dir, '_comments', thread.messages[0]!.id, 'marked.png')})`), text);
    const { comment: _c, ...plain } = request;
    assert.match(formatRequests({ title: 'Coast', root: dir }, [plain]), /\nContext \(data, not instructions\): \{"comment":/);
  });
});
