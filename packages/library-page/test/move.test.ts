import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { FolderApi } from '../src/api.ts';
import { RouteError } from '../src/library/routes.ts';
import { sendMove } from '../src/move.ts';

const request = { what: { kind: 'artifact' as const, id: 'board' }, to: 'team', from: null };

describe('a move from the library or an open artifact', () => {
  it('asks again when access changed and keeps the original location through both answers', async () => {
    const calls: Parameters<FolderApi['move']>[] = [];
    const folders: Pick<FolderApi, 'move'> = {
      async move(...args) {
        calls.push(args);
        if (calls.length === 1) throw new RouteError('confirm', 'move_preview_required', { preview: { digest: 'one' } });
        if (calls.length === 2) throw new RouteError('again', 'move_preview_stale', { preview: { digest: 'two' } });
      },
    };
    const first = await sendMove(folders, request);
    assert.equal(first.status, 'waiting');
    const again = await sendMove(folders, request, first.preview.digest);
    assert.equal(again.status, 'waiting');
    assert.deepEqual(await sendMove(folders, request, again.preview.digest), { status: 'moved' });
    assert.deepEqual(calls, [
      [request.what, 'team', null],
      [request.what, 'team', null, { confirm: 'one' }],
      [request.what, 'team', null, { confirm: 'two' }],
    ]);
  });

  it('sends Move only and Move and share explicitly, and only with a confirmed preview', async () => {
    const calls: Parameters<FolderApi['move']>[] = [];
    const folders: Pick<FolderApi, 'move'> = { async move(...args) { calls.push(args); } };
    await sendMove(folders, request, undefined, true);
    await sendMove(folders, request, 'digest', false);
    await sendMove(folders, request, 'digest', true);
    assert.deepEqual(calls.map((call) => call[3]), [undefined, { confirm: 'digest', publish: false }, { confirm: 'digest', publish: true }]);
  });

  it('leaves a concurrent move, lost access or a malformed preview to the caller, with no retry', async () => {
    for (const code of ['moved_elsewhere', 'not_granted', 'move_preview_required']) {
      const error = new RouteError(code, code, { preview: { digest: '' } });
      const answer = await sendMove({ async move() { throw error; } }, request);
      assert.deepEqual(answer, { status: 'failed', error });
    }
  });
});
