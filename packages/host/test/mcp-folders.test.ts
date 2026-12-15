/**
 * Library folders through the site's MCP tools: `list` says where each artifact is filed (as far as the person can
 * see), `list {scope: "folders"}` lists the person's folders, `move` files one of the person's own artifacts in a
 * folder or at the top level, and a create may name a folder. A move that would change who can open the artifact is
 * the person's, on the site: refused here.
 */

import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { UserRecord } from '../src/core/types.ts';
import { REMOTE_NOTE } from '../src/core/mcp/tools.ts';
import { makeMcpHost, type McpHost } from './mcp-fixture.ts';

const idOf = (url: unknown): string => String(url).replace('open-artifacts://artifact/', '');
const urlOf = (id: string): string => `open-artifacts://artifact/${id}`;
type Err = { code: string; message: string; fix?: string; current?: unknown } | undefined;

describe('MCP tools and library folders', () => {
  let host: McpHost;
  let ada: UserRecord;
  let bo: UserRecord;
  let adaToken: string;

  before(async () => {
    host = await makeMcpHost();
    const a = await host.person('Ada');
    const b = await host.person('Bo');
    ada = a.user;
    bo = b.user;
    adaToken = (await host.connect(a.cookie)).access_token;
  });
  after(() => host.close());

  const call = (args: Record<string, unknown>): Promise<Record<string, unknown>> => host.tool(adaToken, 'Artifact', args);

  it('list gives library_folder as the person sees the path, and lists their folders', async () => {
    const projects = await host.catalog.createFolder({ name: 'Projects', createdBy: ada.id });
    const test = await host.catalog.createFolder({ name: 'TEST', parentId: projects.id, createdBy: ada.id });
    const filed = await host.artifact(ada, undefined, { title: 'Filed board' });
    await host.catalog.moveArtifactToFolder(filed.id, test.id);
    const loose = await host.artifact(ada, undefined, { title: 'Loose board' });
    // Bo's artifact, shared with Ada by itself, in a folder of Bo's she cannot see: its folder is not hers to know.
    const secret = await host.catalog.createFolder({ name: 'Bo secret plans', createdBy: bo.id });
    const bos = await host.artifact(bo, undefined, { title: 'Bo shared board' });
    await host.catalog.moveArtifactToFolder(bos.id, secret.id);
    await host.catalog.upsertGrant({ artifactId: bos.id, subjectKind: 'user', subject: ada.id, role: 'viewer', createdBy: bo.id });

    const listed = await call({ action: 'list', scope: 'all' });
    const rows = listed.artifacts as Array<{ url: string; library_folder?: { id: string; path: string } }>;
    assert.deepEqual(rows.find((r) => r.url.endsWith(filed.id))?.library_folder, { id: test.id, path: 'Projects / TEST' });
    assert.equal(rows.find((r) => r.url.endsWith(loose.id))?.library_folder, undefined);
    const shared = rows.find((r) => r.url.endsWith(bos.id));
    assert.ok(shared);
    assert.equal(shared.library_folder, undefined);
    assert.doesNotMatch(JSON.stringify(listed), /Bo secret plans/);

    const folders = await call({ action: 'list', scope: 'folders' });
    assert.equal(folders.error, undefined, JSON.stringify(folders));
    const list = folders.folders as Array<{ id: string; name: string; path: string; parent: string | null; shared: boolean }>;
    assert.deepEqual(list.find((f) => f.id === test.id), { id: test.id, name: 'TEST', path: 'Projects / TEST', parent: projects.id, shared: false });
    assert.deepEqual(list.find((f) => f.id === projects.id), { id: projects.id, name: 'Projects', path: 'Projects', parent: null, shared: false });
    assert.ok(!list.some((f) => f.id === secret.id));
  });

  it("move files the person's own artifact in a folder or at the top level; from must match where it is", async () => {
    const test = (await host.catalog.listFoldersOf(ada.id)).find((f) => f.name === 'TEST')!;
    const board = await host.artifact(ada, undefined, { title: 'To move' });
    const into = await call({ action: 'move', url: urlOf(board.id), library_folder: test.id });
    assert.equal(into.error, undefined, JSON.stringify(into));
    assert.deepEqual(into.library_folder, { id: test.id, path: 'Projects / TEST' });
    assert.equal(into.moved, true);
    assert.equal(await host.catalog.artifactFolderId(board.id), test.id);

    // from: only when it is there now; otherwise where it is.
    const stale = await call({ action: 'move', url: urlOf(board.id), library_folder: 'top', from: 'top' });
    assert.equal((stale.error as Err)?.code, 'moved_elsewhere', JSON.stringify(stale));
    assert.match((stale.error as Err)!.message, /TEST/);
    assert.equal(await host.catalog.artifactFolderId(board.id), test.id);
    const top = await call({ action: 'move', url: urlOf(board.id), library_folder: 'top', from: test.id });
    assert.equal(top.error, undefined, JSON.stringify(top));
    assert.equal(top.library_folder, null);
    assert.equal(await host.catalog.artifactFolderId(board.id), null);
    const again = await call({ action: 'move', url: urlOf(board.id), library_folder: 'top' });
    assert.equal(again.moved, false);

    // A folder that is not there, or not one the person can see, before anything moves.
    for (const wrong of ['fld_doesnotexist000', (await host.catalog.listFoldersOf(bo.id))[0]!.id]) {
      const out = await call({ action: 'move', url: urlOf(board.id), library_folder: wrong });
      assert.equal((out.error as Err)?.code, 'not_found', JSON.stringify(out));
    }
    for (const wrong of ['TEST', '', 42]) {
      const out = await call({ action: 'move', url: urlOf(board.id), library_folder: wrong });
      assert.equal((out.error as Err)?.code, 'invalid_argument', JSON.stringify(out));
    }
    assert.equal(await host.catalog.artifactFolderId(board.id), null);

    // Someone else's artifact, even one Ada edits, is its owner's to file.
    const bos = await host.artifact(bo, undefined, { title: 'Bo editable' });
    await host.catalog.upsertGrant({ artifactId: bos.id, subjectKind: 'user', subject: ada.id, role: 'editor', createdBy: bo.id });
    const notMine = await call({ action: 'move', url: urlOf(bos.id), library_folder: test.id });
    assert.equal((notMine.error as Err)?.code, 'not_granted', JSON.stringify(notMine));
    assert.equal(await host.catalog.artifactFolderId(bos.id), null);
  });

  it('a move that changes who can open it is refused, and the person is sent to Move to', async () => {
    const team = await host.catalog.createFolder({ name: 'Team', createdBy: ada.id });
    await host.catalog.upsertFolderGrant({ folderId: team.id, subjectKind: 'user', subject: bo.id, role: 'viewer', createdBy: ada.id });
    const board = await host.artifact(ada, undefined, { title: 'Private board' });
    const into = await call({ action: 'move', url: urlOf(board.id), library_folder: team.id });
    const error = into.error as Err;
    assert.equal(error?.code, 'not_granted', JSON.stringify(into));
    assert.match(error!.message, /who can open/);
    assert.match(String(error!.fix), /Move to/);
    assert.match(String(error!.fix), new RegExp(`/a/${board.id}`));
    assert.equal(await host.catalog.artifactFolderId(board.id), null);
    // Out of it too.
    const inside = await host.artifact(ada, undefined, { title: 'In the team folder' });
    await host.catalog.moveArtifactToFolder(inside.id, team.id);
    const out = await call({ action: 'move', url: urlOf(inside.id), library_folder: 'top' });
    assert.equal((out.error as Err)?.code, 'not_granted', JSON.stringify(out));
    assert.equal(await host.catalog.artifactFolderId(inside.id), team.id);

    const listed = (await call({ action: 'list', scope: 'folders' })).folders as Array<{ id: string; shared: boolean }>;
    assert.equal(listed.find((f) => f.id === team.id)?.shared, true);
  });

  it('a create files the new artifact in a folder by the same rules, checked before anything is made', async () => {
    const test = (await host.catalog.listFoldersOf(ada.id)).find((f) => f.name === 'TEST')!;
    const made = await call({ action: 'publish', type_url: 'open-artifacts://type/whiteboard', title: 'Into TEST', library_folder: test.id });
    assert.equal(made.error, undefined, JSON.stringify(made));
    assert.equal(await host.catalog.artifactFolderId(idOf(made.url)), test.id);

    const team = (await host.catalog.listFoldersOf(ada.id)).find((f) => f.name === 'Team')!;
    const before = (await call({ action: 'list', scope: 'mine' })).total;
    for (const [folder, code] of [['fld_doesnotexist000', 'not_found'], [team.id, 'not_granted'], ['TEST', 'invalid_argument']] as const) {
      const out = await call({ action: 'publish', type_url: 'open-artifacts://type/whiteboard', title: 'Refused', library_folder: folder });
      assert.equal((out.error as Err)?.code, code, JSON.stringify(out));
      assert.equal(out.url, undefined);
    }
    assert.equal((await call({ action: 'list', scope: 'mine' })).total, before, 'nothing made');
  });

  it('a write with library_folder is refused and points to move', async () => {
    const board = await host.artifact(ada, undefined, { title: 'Written' });
    const out = await call({ action: 'publish', url: urlOf(board.id), files: { 'x.txt': 'x' }, library_folder: 'top' });
    const error = out.error as Err;
    assert.equal(error?.code, 'invalid_argument', JSON.stringify(out));
    assert.match(String(error!.fix), /action: "move"/);
    assert.match(REMOTE_NOTE, /action: "move"/);
  });
});
