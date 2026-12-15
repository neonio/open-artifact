/** A site's lists, detail, sharing panels and a linked computer agree on who else can open an artifact. */
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { LINK_API_PREFIX, type ArtifactView, type FolderShareView, type FolderView, type ShareView } from '@openartifactsai/protocol';
import { folderGuestCookie, guestCookie } from '../src/core/auth/session.ts';
import { makeApp } from './app-fixture.ts';
import { makeLinkHost } from './link-fixture.ts';

async function setup(t: TestContext, env: Record<string, string> = {}) {
  const app = await makeApp({ env });
  t.after(() => app.close());
  const c = app.catalog;
  const ada = await app.person('Ada');
  const bob = await app.person('Bob');
  const cam = await app.person('Cam');
  const art = await app.artifact(ada.user);
  const team = await c.createFolder({ name: 'Project', createdBy: ada.user.id });
  const work = await c.createFolder({ name: 'Drafts', parentId: team.id, createdBy: ada.user.id });
  await c.moveArtifactToFolder(art.id, work.id);
  const read = async <T>(route: string, cookie = ada.cookie, body?: unknown): Promise<T> => {
    const response = await app.fetch('/api/open-artifacts.' + route, { cookie, body });
    assert.equal(response.status, 200, await response.clone().text());
    return (await response.json()) as T;
  };
  const panel = (cookie?: string) => read<ShareView>('artifact.share?id=' + art.id, cookie);
  const folder = (cookie?: string, id = work.id) => read<FolderShareView>('folder.share?id=' + id, cookie);
  const grant = { subjectKind: 'user' as const, subject: bob.user.id, role: 'editor' as const, createdBy: ada.user.id };
  const check = async (shared: boolean) => {
    const { artifacts } = await read<{ artifacts: ArtifactView[] }>('artifacts');
    assert.equal(artifacts.find((a) => a.id === art.id)?.shared, shared, 'list');
    assert.equal((await read<ArtifactView>('artifact?id=' + art.id)).shared, shared, 'detail');
    assert.equal((await panel()).cloud?.shared, shared, 'panel');
  };
  return { app, c, ada, bob, cam, art, team, work, grant, read, panel, folder, check };
}

test('an artifact inherits people and links from every level, separately from its own settings', async (t) => {
  const { c, bob, art, team, work, grant, read, panel, check } = await setup(t);
  await c.upsertFolderGrant({ ...grant, folderId: team.id });
  const { token } = await c.createFolderLink(work.id, 'viewer');
  await c.setFolderGeneralAccess(work.id, 'link');
  assert.equal((await read<ArtifactView>('artifact?id=' + art.id, bob.cookie)).role, 'editor');
  const { artifacts } = await read<{ artifacts: ArtifactView[] }>('artifacts');
  assert.equal(artifacts[0]!.shared, true);
  assert.ok(!JSON.stringify(artifacts).includes(token));
  assert.deepEqual(await c.listLinks(art.id), [], 'a list never makes invitation links');
  await check(true);
  const { cloud } = await panel();
  assert.equal(cloud!.access, 'restricted');
  assert.deepEqual(cloud!.members, []);
  assert.deepEqual(cloud!.inherited?.map((s) => [s.name, !!s.link, s.members.map((m) => m.label), s.canManage]), [
    ['Drafts', true, [], true], ['Project', false, ['Bob'], true],
  ]);
  assert.ok(!JSON.stringify(cloud).includes(token));
  await c.setFolderGeneralAccess(work.id, 'restricted');
  await check(true);
  await c.removeFolderGrant(team.id, 'user', bob.user.id);
  await check(false);
  await c.setFolderGeneralAccess(work.id, 'link');
  await check(true);
  await c.moveArtifactToFolder(art.id, null);
  await check(false);
});

test('having the artifact does not show hidden folders; their owner can edit even after the artifact owner loses folder access', async (t) => {
  const { c, bob, cam, art, team, work, grant, read, panel, check } = await setup(t);
  await c.upsertFolderGrant({ ...grant, folderId: team.id });
  await c.upsertFolderGrant({ ...grant, folderId: work.id });
  await c.upsertGrant({ ...grant, artifactId: art.id, subject: cam.user.id, role: 'viewer' });
  assert.deepEqual((await panel(cam.cookie)).cloud?.inherited, [{ members: [] }]);
  assert.equal((await read<ArtifactView>('artifact?id=' + art.id, cam.cookie)).folderId, null);
  const outside = await c.createFolder({ name: 'Confidential', createdBy: bob.user.id });
  await c.moveArtifactToFolder(art.id, outside.id);
  await c.removeGrant(art.id, 'user', cam.user.id);
  await check(true);
  assert.equal((await read<ArtifactView>('artifact?id=' + art.id, bob.cookie)).role, 'editor');
  assert.deepEqual((await panel()).cloud?.inherited, [{ members: [] }]);
  const asBob = (await panel(bob.cookie)).cloud!;
  assert.equal(asBob.canManage, false);
  assert.equal(asBob.inherited?.[0]?.name, 'Confidential');
  assert.deepEqual(asBob.inherited?.[0]?.members.map((m) => [m.label, m.role]), [['Bob', 'editor']]);
});

test('a folder grant to the artifact owner does not give anyone else access to it', async (t) => {
  const { c, ada, bob, art, grant, panel, check } = await setup(t);
  const team = await c.createFolder({ name: 'Team', createdBy: bob.user.id });
  const child = await c.createFolder({ name: 'Current', parentId: team.id, createdBy: bob.user.id });
  await c.upsertFolderGrant({ ...grant, folderId: team.id, subject: ada.user.id, createdBy: bob.user.id });
  await c.moveArtifactToFolder(art.id, child.id);
  await check(true);
  assert.deepEqual((await panel()).cloud!.inherited?.map((source) => source.name), ['Current']);
  await c.disableUser(bob.user.id);
  await check(false);
});

test('expired, disabled or disallowed grants remain removable, but give no shared mark', async (t) => {
  const { c, bob, art, team, work, grant, read, panel, folder, check } = await setup(t, { OA_SHARE_PEOPLE: 'email' });
  const expiresAt = '2000-01-01T00:00:00.000Z';
  await c.upsertGrant({ ...grant, artifactId: art.id, expiresAt });
  await c.upsertFolderGrant({ ...grant, folderId: team.id, expiresAt });
  await c.upsertFolderGrant({ ...grant, folderId: work.id, subjectKind: 'domain', subject: 'example.org' });
  await check(false);
  assert.equal((await panel()).cloud!.members[0]?.inactive, true);
  assert.equal((await folder()).cloud.members[0]?.inactive, true);
  assert.deepEqual((await folder()).inherited, []);
  assert.ok((await read<{ folders: FolderView[] }>('folders')).folders.every((f) => !f.shared));
  await c.upsertGrant({ ...grant, artifactId: art.id });
  await check(true);
  await c.disableUser(bob.user.id);
  await check(false);
});

test('all links off is private, and raising the site limit never enables a missing role on a configured share', async (t) => {
  const { app, c, art, team, panel, folder, check } = await setup(t, { OA_LINK_MAX_ROLE: 'viewer', OA_GUESTS: 'false' });
  await c.setGeneralAccess(art.id, 'link');
  await c.setFolderGeneralAccess(team.id, 'link');
  const original = await panel();
  assert.ok(original.links.viewer?.url);
  assert.equal(original.cloud?.signIn, true);
  const first = await folder(undefined, team.id);
  app.config.linkMaxRole = 'editor';
  const next = await panel();
  assert.deepEqual(next.links.viewer, original.links.viewer);
  assert.equal(next.links.editor?.on, false);
  const changed = await folder(undefined, team.id);
  assert.deepEqual(changed.links.viewer, first.links.viewer);
  assert.equal(changed.links.commenter?.on, false);
  await c.setLinkEnabled((await c.listLinks(art.id)).find((l) => l.role === 'viewer')!.id, false);
  await c.setFolderLinkEnabled((await c.listFolderLinks(team.id)).find((l) => l.role === 'viewer')!.id, false);
  await check(false);
});

test('an above-limit invitation cannot be used, but someone who joined before can still view', async (t) => {
  const { c, art, team, bob, check, read } = await setup(t, { OA_LINK_MAX_ROLE: 'viewer' });
  const { link } = await c.createFolderLink(team.id, 'editor');
  await c.setFolderGeneralAccess(team.id, 'link');
  await check(false);
  await c.joinFolderGuest(link.id, bob.user.id);
  await check(true);
  assert.equal((await read<ArtifactView>('artifact?id=' + art.id, bob.cookie)).role, 'viewer');
  await c.setFolderLinkEnabled(link.id, false);
  await check(false);
});

test('public access depends on the current site policy, independently of link settings', async (t) => {
  const { app, art, read, check } = await setup(t, { OA_PUBLIC_ACCESS: 'true' });
  await read('artifact.share', undefined, { id: art.id, access: 'public', links: { viewer: false, commenter: false, editor: false } });
  await check(true);
  app.config.publicAccess = false;
  await check(false);
});

test('an invitation over the cap counts only while someone it admitted can still get in', async (t) => {
  const { app, c, art, team, bob, panel, folder, check } = await setup(t, { OA_LINK_MAX_ROLE: 'viewer' });
  const { link } = await c.createLink(art.id, 'editor');
  await c.setGeneralAccess(art.id, 'link');
  await check(false);
  await c.joinGuest(link.id, 'Visitor');
  await check(true);
  app.config.guests = false;
  await check(false);
  await c.joinUserGuest(link.id, bob.user.id, bob.user.name);
  const { link: group } = await c.createFolderLink(team.id, 'editor');
  await c.setFolderGeneralAccess(team.id, 'link');
  await c.joinFolderGuest(group.id, bob.user.id);
  await check(true);
  assert.equal((await folder()).inherited[0]?.link, false, 'no new invitation');
  await c.disableUser(bob.user.id);
  await check(false);
  assert.ok((await panel()).guests?.every((g) => !g.active));
  assert.ok((await folder(undefined, team.id)).guests?.every((g) => !g.active));
});

test('a first request for a particular invitation never creates broader working links', async (t) => {
  const { art, team, panel, folder, read } = await setup(t);
  for (const [route, id] of [['artifact.share', art.id], ['folder.share', team.id]] as const) {
    await read(route, undefined, { id, access: 'link', links: { viewer: true } });
  }
  for (const { links } of [await panel(), await folder(undefined, team.id)]) {
    assert.ok(links.viewer?.on);
    assert.equal(links.editor?.on, false);
    assert.equal(links.commenter?.on, false);
  }
});

test('a collaborator sees active named people without their emails, pending addresses, group names or guests', async (t) => {
  const { c, bob, art, team, grant, panel, folder } = await setup(t);
  for (const g of [grant, { ...grant, subjectKind: 'email' as const, subject: 'pending@example.org' }, { ...grant, subjectKind: 'group' as const, subject: 'provider:hidden' }]) {
    await c.upsertGrant({ ...g, artifactId: art.id });
    await c.upsertFolderGrant({ ...g, folderId: team.id });
  }
  await c.setGeneralAccess(art.id, 'link');
  await panel();
  await c.joinGuest((await c.listLinks(art.id))[0]!.id, 'Visitor');
  for (const response of [await panel(bob.cookie), await folder(bob.cookie, team.id)]) {
    assert.deepEqual(response.cloud!.members.map((m) => m.label), ['Bob']);
    assert.doesNotMatch(JSON.stringify(response), /@example|provider:hidden|Visitor/);
    assert.deepEqual(response.guests, []);
  }
});

test('guests see no roster and only the folders they can visit, without a folder invitation', async (t) => {
  const { app, c, art, team, work, grant, panel } = await setup(t);
  await c.upsertGrant({ ...grant, artifactId: art.id });
  await c.upsertFolderGrant({ ...grant, folderId: team.id });
  await c.upsertFolderGrant({ ...grant, folderId: work.id });
  const { link: group, token } = await c.createFolderLink(work.id, 'viewer');
  await c.setFolderGeneralAccess(work.id, 'link');
  const visitor = await c.joinFolderLinkGuest(group.id, 'Sue');
  const fromFolder = await panel(folderGuestCookie(app.config, work.id).name + '=' + visitor.secret);
  assert.deepEqual(fromFolder.cloud?.inherited?.map((s) => s.name), [work.name, undefined]);
  const { link } = await c.createLink(art.id, 'viewer');
  await c.setGeneralAccess(art.id, 'link');
  const direct = await c.joinGuest(link.id, 'Vic');
  const fromLink = await panel(guestCookie(app.config, art.id).name + '=' + direct.secret);
  assert.deepEqual(fromLink.cloud?.inherited, [{ members: [] }]);
  for (const response of [fromFolder, fromLink]) {
    const text = JSON.stringify(response);
    assert.doesNotMatch(text, /@example|"(?:Bob|Vic|Sue|Project)"/);
    assert.ok(!text.includes(team.id) && !text.includes(token));
  }
});

test('a linked computer sees the same inherited access as the owner and no hidden parent details', async (t) => {
  const host = await makeLinkHost({ share: { connected: () => [] } });
  t.after(() => host.close());
  const { user } = await host.person('Ada');
  const { user: other } = await host.person('Bob');
  const token = await host.token(user, ['link', 'share']);
  const board = await host.artifact(user);
  const folder = await host.catalog.createFolder({ name: 'Private', createdBy: other.id });
  await host.catalog.moveArtifactToFolder(board.id, folder.id);
  const response = await host.fetch(`${LINK_API_PREFIX}share?id=${board.id}`, { token: token.access });
  assert.equal(response.status, 200);
  const view = (await response.json()) as ShareView;
  assert.equal(view.cloud?.shared, true);
  assert.deepEqual(view.cloud?.inherited, [{ members: [] }]);
});
