import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { folderList } from '@openartifactsai/library-page/library';
import { hasTitleFolders, stillInFolder, titleFolder } from '../src/shell/title-folder.ts';

const cloud = { user: { id: 'u1', name: 'Ada' }, role: 'owner' as const, appOrigin: 'https://oa.example', signInUrl: '/in', signOutUrl: '/out' };
const { folders } = folderList({ folders: [{ id: 'team', name: 'Team' }, { id: 'missing', name: '' }] });

describe('the folder shown on the open artifact', () => {
  it('reads a library only for standalone local or signed-in site shells', () => {
    assert.equal(hasTitleFolders({}, false), true);
    assert.equal(hasTitleFolders({ cloud }, false), true);
    assert.equal(hasTitleFolders({ cloud: { ...cloud, user: null } }, false), false);
    assert.equal(hasTitleFolders({ cloud }, true), false);
    assert.equal(hasTitleFolders({}, true), false);
    assert.equal(hasTitleFolders({ snapshot: {} }, false), false);
    assert.equal(hasTitleFolders({ typeServer: { role: 'owner' } }, false), false);
  });

  it('only names a matching folder that is still visible', () => {
    const viewer = { cloud: { ...cloud, role: 'viewer' as const } };
    for (const folderId of [undefined, null, 'private', 'missing']) {
      assert.deepEqual(titleFolder(viewer, { role: 'viewer', folderId }, folders), { folder: undefined, canMove: false });
    }
    assert.deepEqual(titleFolder(viewer, { role: 'viewer', folderId: 'team' }, folders), { folder: folders[0], canMove: false });
  });

  it('allows moving from the top level but checks site ownership against the latest record', () => {
    assert.equal(titleFolder({}, {}, []).canMove, true);
    assert.equal(titleFolder({ cloud }, { role: 'owner', folderId: null }, []).canMove, true);
    for (const role of ['editor', 'commenter', 'viewer', undefined] as const) {
      assert.equal(titleFolder({ cloud }, { role }, folders).canMove, false);
    }
    assert.equal(titleFolder({ cloud: { ...cloud, role: 'editor' } }, { role: 'owner' }, folders).canMove, false);
  });

  it('keeps a reading address only when the destination is in the same tree', () => {
    const child = { ...folders[0]!, id: 'notes', path: [{ id: 'team', name: 'Team' }] };
    assert.equal(stillInFolder('team', folders[0]), true);
    assert.equal(stillInFolder('team', child), true);
    assert.equal(stillInFolder('elsewhere', child), false);
    assert.equal(stillInFolder('team', undefined), false);
  });
});
