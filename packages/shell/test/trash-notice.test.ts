import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { offerUndo, rememberTrash } from '../src/lib/trash-notice.ts';

function tab() {
  let value: string | null = null;
  return {
    getItem: () => value,
    setItem: (_key: string, incoming: string) => { value = incoming; },
    removeItem: () => { value = null; },
  };
}

describe('Undo on the library page after deleting from the Shell', () => {
  it('is shown once in the same tab, with local or site wording and the restore id', () => {
    for (const account of [null, 'ann']) {
      const storage = tab();
      const seen: unknown[] = [];
      rememberTrash('art_one', 'Notes', account, storage);
      for (const page of [tab(), storage, storage]) {
        offerUndo(account, (key, vars) => key + ' ' + vars?.title, (...args) => seen.push(args), page);
      }
      assert.deepEqual(seen, [[account ? 'toast.deleted Notes' : 'toast.removed Notes', 'info', 'art_one']]);
    }
  });

  it('discards the notice on a different account, even when switching back', () => {
    const storage = tab();
    rememberTrash('art_one', 'Personal', 'ann', storage);
    for (const account of ['bob', 'ann']) offerUndo(account, key => key, () => assert.fail('wrong account'), storage);
  });

  it('ignores stale, malformed and inaccessible storage', () => {
    const storage = tab();
    for (const raw of ['{', 'null', '{}', JSON.stringify({ id: 'art_one', title: 'Notes', account: null, at: Date.now() - 60_000 })]) {
      storage.setItem('', raw);
      offerUndo(null, key => key, () => assert.fail('invalid notice'), storage);
      assert.equal(storage.getItem(), null);
    }
    const blocked = () => { throw new Error('blocked'); };
    const unavailable = { getItem: blocked, setItem: blocked, removeItem: blocked };
    rememberTrash('art_one', 'Notes', null, unavailable);
    offerUndo(null, key => key, () => assert.fail('storage unavailable'), unavailable);
  });
});
