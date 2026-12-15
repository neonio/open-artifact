/**
 * The pictures of annotated comments as the agent on this computer opens them (`comment-pictures.ts`): whatever path
 * a type server gave, a wake and `ArtifactComments read` name the file in the artifact folder here, by message id; a
 * path that names no comment picture is dropped.
 */

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import type { WakeThread } from '@openartifactsai/protocol';
import { localPicture, localThreadPictures, localWakePictures } from '../src/comment-pictures.ts';

const root = join('/', 'library', 'coast');
const here = (id: string) => join(root, '_comments', id, 'marked.png');

test('a picture path becomes the artifact folder file of the same message', () => {
  assert.equal(localPicture(root, '_comments/m_41c0/marked.png'), here('m_41c0'));
  assert.equal(localPicture(root, '/srv/hosted/a1/_comments/m_41c0/marked.png'), here('m_41c0'));
  assert.equal(localPicture(root, 'C:\\Users\\me\\coast\\_comments\\m_41c0\\marked.png'), here('m_41c0'));
  for (const bad of ['/etc/passwd', '_comments/m_1/thumb.webp', '_comments/../marked.png', '_comments/CON/marked.png', '_comments/a/b/marked.png.txt', 42, undefined]) {
    assert.equal(localPicture(root, bad), undefined, String(bad));
  }
});

test('a thread and a wake carry local pictures; one that names another file loses it, the rest is kept', () => {
  const marks = { version: 1, marks: [], space: { kind: 'page', unit: 'css px' }, frame: { x: 0, y: 0, w: 1, h: 1 }, capturedAt: '2026-12-13T00:00:00Z' };
  const thread = {
    id: 'c_1',
    anchor: 'a',
    where: 'w',
    messages: [
      { from: 'user', name: 'J', text: 'a', annotation: { ...marks, picture: '/elsewhere/_comments/m_a/marked.png' } },
      { from: 'user', name: 'J', text: 'b', annotation: { ...marks, picture: '/home/me/.ssh/id_rsa' } },
      { from: 'user', name: 'J', text: 'c' },
    ],
  } as unknown as WakeThread;
  const local = localThreadPictures(thread, root);
  const messages = local.messages ?? [];
  assert.equal(messages[0]!.annotation?.picture, here('m_a'));
  assert.equal(messages[1]!.annotation && 'picture' in messages[1]!.annotation, false);
  assert.equal(messages[1]!.annotation?.version, 1);
  assert.deepEqual(messages[2], thread.messages?.[2]);
  const viaThread = localWakePictures({ thread }, root) as { thread: WakeThread };
  assert.equal(viaThread.thread.messages?.[0]?.annotation?.picture, here('m_a'));
  const viaRequest = localWakePictures({ request: { id: 'r', label: 'l', text: 't', comment: thread } }, root) as { request: { comment: WakeThread } };
  assert.equal(viaRequest.request.comment.messages?.[0]?.annotation?.picture, here('m_a'));
  const plain = { request: { id: 'r', label: 'l', text: 't' } };
  assert.equal(localWakePictures(plain, root), plain, 'a request without a comment is left as it is');
  assert.equal(localThreadPictures('not a thread', root), 'not a thread');
});
