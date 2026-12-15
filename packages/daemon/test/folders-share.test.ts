/**
 * Library folders shared from this computer (`folder-shares.ts`), through the daemon's `folders.*` routes, against
 * the fake share service with shared folders (`fake-share-folders.ts`) and one without:
 *
 * - the record: description, home page, source, `follow`, and their refusals;
 * - a source's suggestions, dismissing them, a source filing its artifacts at create and by itself (`follow: auto`);
 * - sharing a tree: uploads with no page of their own, reuse, subfolders, an excluded subfolder, a share on a parent
 *   and on a child at once, what changed, the settings, stopping, a site without folders;
 * - moves into and out of a shared folder (previews, `confirm`, `publish`), deleting a shared folder refused, the
 *   trash and restoring;
 * - the agent's rules: sharing and `follow: auto` refused, moves never previewed and never sent;
 * - `ShareTarget.folders`, and `Artifact list` naming each artifact's folder;
 * - an artifact with no page of its own: its view, the delete answers, the log and `share list` give its address inside
 *   the folder, never its own link (which answers 404).
 */

import { tempDir, TEST_HOME, until } from './helpers.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import {
  FOLDER_ERRORS,
  LIBRARY_ROUTES as R,
  SHARES_ROUTES,
  SITES_ROUTES,
  type ArtifactView,
  type DaemonState,
  type FolderMovePreview,
  type FolderShareFacts,
  type FolderShareStatus,
  type FolderSuggestionsResponse,
  type FolderView,
  type FoldersResponse,
  type SharesView,
  type SiteSignInResult,
  type SiteSignInStart,
} from '@openartifactsai/protocol';
import { api, readDaemon } from '../src/client.ts';
import { startDaemon, type Daemon } from '../src/daemon.ts';
import { files } from '../src/paths.ts';
import { WebShareClient } from '../src/web-share-client.ts';
import { startFoldersShareServer, type FoldersShareServer } from './fake-share-folders.ts';

const BIN = fileURLToPath(new URL('../src/bin/open-artifacts.ts', import.meta.url));

/** Runs the command line against this test's daemon; `agent`: as inside a Claude Code session. */
function cli(args: string[], agent = false): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done, reject) => {
    const env: NodeJS.ProcessEnv = { ...process.env, OPEN_ARTIFACTS_HOME: TEST_HOME, OPEN_ARTIFACTS_BROWSER: 'none' };
    for (const key of ['CLAUDECODE', 'CLAUDE_CODE_SESSION_ID', 'CODEX_THREAD_ID']) delete env[key];
    if (agent) Object.assign(env, { CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'cli-agent' });
    const child = spawn(process.execPath, [BIN, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString('utf8')));
    const timer = setTimeout(() => child.kill(), 60_000);
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      done({ code, stdout, stderr });
    });
  });
}

let team: FoldersShareServer;
let plain: FoldersShareServer;
let daemon: Daemon;
let state: DaemonState;

type Answer<T> = T & { code?: string; message?: string; fix?: string; preview?: FolderMovePreview };

const call = <T>(name: string, body?: unknown, query?: Record<string, string>, headers?: Record<string, string>): Promise<Answer<T>> =>
  api<Answer<T>>(state, name, body, { ...(query ? { query } : {}), ...(headers ? { headers } : {}) });

const AGENT = { 'X-Open-Artifacts-Agent': 'claude-code%20session%20s1' };
const log = (): string => readFileSync(join(files.logs(), 'daemon.log'), 'utf8');

function artifact(title: string, options: { project?: string; folderId?: string } = {}): string {
  const root = tempDir('open-artifacts-folder-art-');
  writeFileSync(join(root, 'index.json'), JSON.stringify({ title }));
  const record = daemon.store.create({ root, type: 'slides', title, ...(options.folderId ? { folderId: options.folderId } : {}) });
  return options.project ? daemon.store.update(record.id, { project: options.project, updatedAt: record.updatedAt }).id : record.id;
}

async function addSite(fake: FoldersShareServer, name: string): Promise<void> {
  const started = await call<SiteSignInStart>(SITES_ROUTES.add, { url: fake.origin, name, browse: false });
  assert.equal(started.code, undefined, JSON.stringify(started));
  await until(() => fake.fake.approve());
  let result: Answer<SiteSignInResult>;
  do result = await call<SiteSignInResult>(SITES_ROUTES.addWait, { site: name, ms: 5000 });
  while (result.status === 'pending');
  assert.equal(result.status, 'done', JSON.stringify(result));
}

const create = (body: Record<string, unknown>, headers?: Record<string, string>): Promise<Answer<{ folder: FolderView }>> => call(R.foldersCreate, body, undefined, headers);
const update = (body: Record<string, unknown>, headers?: Record<string, string>): Promise<Answer<{ folder: FolderView }>> => call(R.foldersUpdate, body, undefined, headers);
const move = (body: Record<string, unknown>, headers?: Record<string, string>): Promise<Answer<{ id: string; folderId: string | null }>> => call(R.foldersMove, body, undefined, headers);
const share = (body: Record<string, unknown>, headers?: Record<string, string>): Promise<Answer<FolderShareStatus>> => call(R.foldersShare, body, undefined, headers);
const get = async (id: string): Promise<FolderView> => (await call<FoldersResponse>(R.folders)).folders.find((f) => f.id === id)!;
const status = (id: string, fresh = false): Promise<Answer<FolderShareStatus>> => call(R.foldersShareStatus, undefined, { id, ...(fresh ? { fresh: '1' } : {}) });

before(async () => {
  process.env.OPEN_ARTIFACTS_SHARE_AUTO_MS = '50';
  team = await startFoldersShareServer({ name: 'Team Share' });
  plain = await startFoldersShareServer({ name: 'Plain', folders: false });
  const shellDir = tempDir('open-artifacts-shell-');
  daemon = await startDaemon({ port: 0, quiet: true, shellDir, homeDir: `${shellDir}/no-home`, browse: () => true });
  state = (await readDaemon())!;
  await addSite(team, 'team');
  await addSite(plain, 'plain');
});

after(async () => {
  delete process.env.OPEN_ARTIFACTS_SHARE_AUTO_MS;
  daemon?.close();
  await team?.close();
  await plain?.close();
});

test('the record: a description, a home page, a source and follow, each checked', async () => {
  const project = tempDir('open-artifacts-folder-project-');
  const a = artifact('In the project', { project });
  const made = await create({ name: 'Q3 review', description: 'Line one\nLine two', source: { kind: 'project', project } });
  assert.equal(made.code, undefined, JSON.stringify(made));
  const f = made.folder;
  assert.equal(f.description, 'Line one\nLine two');
  assert.deepEqual(f.source, { kind: 'project', project });
  assert.equal(f.follow, 'suggest');
  assert.equal(f.home, null);
  assert.equal(f.shared, false);
  assert.equal(daemon.store.require(a).folderId, f.id, 'a source and no artifact named: its artifacts in no folder go in');

  assert.equal((await update({ id: f.id, home: a })).folder.home, a);
  const other = artifact('Elsewhere');
  assert.equal((await update({ id: f.id, home: other })).code, FOLDER_ERRORS.homeInvalid);
  assert.equal((await update({ id: f.id, description: 'x'.repeat(5000) })).code, FOLDER_ERRORS.descriptionInvalid);
  assert.equal((await update({ id: f.id, follow: 'sometimes' })).code, 'invalid_argument');
  assert.equal((await update({ id: f.id, description: '' })).folder.description, undefined, 'empty clears it');
  assert.equal((await update({ id: f.id, home: null })).folder.home, null);
  assert.equal((await create({ name: 'Bad source', source: { kind: 'session', session: 's' } })).code, 'invalid_argument');
  assert.equal((await create({ name: 'Nope', artifacts: ['art_nothere'] })).code, 'not_found');
  assert.equal((await call<FoldersResponse>(R.folders)).folders.some((x) => x.name === 'Nope'), false, 'a wrong id makes nothing');

  // `follow: auto` is the person's.
  assert.equal((await create({ name: 'Auto', source: { kind: 'project', project }, follow: 'auto' }, AGENT)).code, 'not_granted');
  assert.equal((await update({ id: f.id, follow: 'auto' }, AGENT)).code, 'not_granted');
  assert.equal((await update({ id: f.id, follow: 'off' }, AGENT)).folder.follow, 'off', 'off and suggest are the agent’s too');
  assert.equal((await update({ id: f.id, follow: 'auto' })).folder.follow, 'auto');

  // `Artifact list` says each artifact's folder.
  const child = (await create({ name: 'Inner', parentId: f.id })).folder;
  await move({ kind: 'artifact', id: a, to: child.id });
  const listed = await daemon.tools.call('Artifact', { action: 'list', scope: 'all' }, { harness: 'claude-code', session: 'lister', workspace: project });
  const row = (listed.artifacts as Array<{ url: string; library_folder?: { id: string; path: string } }>).find((x) => x.url.endsWith(a));
  assert.deepEqual(row?.library_folder, { id: child.id, path: 'Q3 review / Inner' });
});

test('a source: suggestions, dismissing them, and follow auto filing a new artifact by itself', async () => {
  const project = tempDir('open-artifacts-folder-suggest-');
  const f = (await create({ name: 'Suggests', source: { kind: 'project', project }, artifacts: [] })).folder;
  const s1 = artifact('Suggested one', { project });
  const s2 = artifact('Suggested two', { project });
  let got = await call<FolderSuggestionsResponse>(R.foldersSuggestions, undefined, { id: f.id });
  assert.deepEqual(got.suggestions.map((s) => s.id).sort(), [s1, s2].sort());
  assert.equal((await get(f.id)).suggested, 2);
  got = await call<FolderSuggestionsResponse>(R.foldersSuggestionsDismiss, { id: f.id, artifacts: [s1] });
  assert.deepEqual(got.suggestions.map((s) => s.id), [s2]);
  // Moving one in takes it off the list.
  await move({ kind: 'artifact', id: s2, to: f.id });
  assert.deepEqual((await call<FolderSuggestionsResponse>(R.foldersSuggestions, undefined, { id: f.id })).suggestions, []);

  // follow auto: a new artifact of the source is filed by itself.
  await update({ id: f.id, follow: 'auto' });
  const s3 = artifact('Filed by itself', { project });
  daemon.folderShares.created(daemon.store.require(s3));
  assert.equal(daemon.store.require(s3).folderId, f.id);
  assert.match(log(), new RegExp(`audit: filed ${s3} in the folder ${f.id} by itself`));
});

test('sharing a tree: uploads with no page of their own, reuse, subfolders, what changed', async (t) => {
  const top = (await create({ name: 'Shared tree', description: 'For the team' })).folder;
  const sub = (await create({ name: 'Drafts', parentId: top.id })).folder;
  const own = artifact('Own link', { folderId: top.id });
  const m1 = artifact('Member one', { folderId: top.id });
  const m2 = artifact('Member two', { folderId: sub.id });
  // Shared on its own first: reused as it is.
  const started = await call(SHARES_ROUTES.start, { id: own, site: "team" });
  assert.equal(started.code, undefined, JSON.stringify(started));
  const ownShare = daemon.store.require(own).share!.id;
  await update({ id: top.id, home: own });

  const facts = await call<FolderShareFacts>(R.foldersShareFacts, undefined, { id: top.id, site: 'team' });
  assert.equal(facts.can_share, true, JSON.stringify(facts));
  assert.equal(facts.sync, 'snapshot');
  assert.deepEqual(facts.reused, [own]);
  assert.deepEqual(facts.uploads.map((u) => u.artifact).sort(), [m1, m2].sort());
  assert.equal(facts.folders, 1);

  // The agent may read, not share.
  assert.equal((await share({ id: top.id, site: 'team' }, AGENT)).code, 'not_granted');
  assert.equal((await status(top.id)).code, undefined);

  let view = await share({ id: top.id, site: 'team' });
  assert.equal(view.code, undefined, JSON.stringify(view));
  assert.equal(view.progress.team?.phase, 'done');
  const kept = view.folder.shares!.team!;
  const remote = team.folders.get(kept.id)!;
  const s1 = daemon.store.require(m1).share!;
  const s2 = daemon.store.require(m2).share!;
  assert.equal(remote.title, 'Shared tree');
  assert.equal(remote.description, 'For the team');
  assert.equal(remote.home, ownShare);
  assert.deepEqual(remote.folders, [{ key: sub.id, name: 'Drafts', parent: null }]);
  assert.deepEqual(new Set(remote.items.map((i) => `${i.share}:${i.folder}`)), new Set([`${ownShare}:null`, `${s1.id}:null`, `${s2.id}:${sub.id}`]));
  assert.equal(s1.visibility, 'folder');
  assert.equal(team.visibility.get(s1.id), 'folder');
  assert.equal(await team.page(s1.id), 404, 'no page of its own');
  assert.equal(await team.page(ownShare), 200);
  assert.equal(await team.folderPage(kept.id), 200);
  assert.deepEqual(kept.members, { [own]: ownShare, [m1]: s1.id, [m2]: s2.id });
  assert.equal((await get(sub.id)).shared, true, 'a subfolder is shared with it');
  assert.deepEqual((await get(sub.id)).sharedBy?.map((s) => s.id), [top.id]);
  assert.match(log(), new RegExp(`audit: shared the folder ${top.id} on team`));

  // The Share panel: the folders it is in, and its address inside the first.
  const shares = await call<SharesView>(SHARES_ROUTES.get, undefined, { id: m1 });
  const target = shares.sites.find((s) => s.site.id === 'team')!.target!;
  assert.deepEqual(target.folders, [{ id: top.id, name: 'Shared tree' }]);
  assert.equal(target.visibility, 'folder');
  assert.match(target.url ?? '', new RegExp(`/f/${kept.id}/${s1.id}$`));

  // A folder that is shared is not deleted.
  assert.equal((await call(R.foldersDelete, { id: top.id, contents: 'up' })).code, FOLDER_ERRORS.shared);
  assert.equal((await call(R.foldersDelete, { id: sub.id, contents: 'up' })).code, undefined, 'a subfolder is: its artifacts move up, still shared');

  // A rename makes the share behind; sending again updates it, the same folder there.
  await update({ id: top.id, name: 'Shared tree, renamed' });
  assert.equal((await get(top.id)).shares!.team!.behind, true);
  view = await share({ id: top.id, site: 'team', update: true });
  assert.equal(view.code, undefined, JSON.stringify(view));
  assert.equal(view.folder.shares!.team!.id, kept.id);
  assert.equal(remote.title, 'Shared tree, renamed');
  assert.deepEqual(remote.folders, []);
  assert.equal(view.folder.shares!.team!.behind ?? false, false);

  // The settings of every member.
  view = await call<FolderShareStatus>(R.foldersShareSettings, { id: top.id, site: 'team', allow_copy: false, auto: true });
  assert.equal(view.code, undefined, JSON.stringify(view));
  assert.equal(team.fake.shares.get(s1.id)!.allow_copy, false);
  assert.equal(view.folder.shares!.team!.auto, true);

  // Trash an artifact after the automatic update computed the tree it is about to send.
  const putFolderItems = WebShareClient.prototype.putFolderItems;
  const put = t.mock.method(WebShareClient.prototype, 'putFolderItems', function (
    this: WebShareClient,
    ...args: Parameters<typeof putFolderItems>
  ) {
    put.mock.restore();
    assert.equal(args[0], kept.id);
    assert.ok(args[1].items.some((item) => item.share === s1.id));
    daemon.store.remove(m1);
    return putFolderItems.apply(this, args);
  });
  await update({ id: top.id, description: 'Changed by the person' });
  await until(() => remote.description === 'Changed by the person', 10_000);

  // The next send must remove it even though the previous send was still in flight.
  await until(() => team.fake.shares.get(s1.id)!.status === 'revoked', 10_000);
  await until(async () => (await status(top.id)).progress.team?.phase === 'done');
  await call(R.restore, { id: m1 });
  await until(() => remote.items.length === 3, 10_000);
  await until(async () => (await status(top.id)).progress.team?.phase === 'done');

  // Stopping: its link goes; members with no page of their own end; one with its own link stays.
  view = await call<FolderShareStatus>(R.foldersShareStop, { id: top.id, site: 'team' });
  assert.equal(view.code, undefined, JSON.stringify(view));
  assert.equal(view.folder.shares?.team, undefined);
  assert.equal(remote.status, 'revoked');
  assert.equal(await team.folderPage(kept.id), 410);
  assert.equal(team.fake.shares.get(ownShare)!.status, 'live');
  assert.equal(team.fake.shares.get(s2.id)!.status, 'revoked');
  assert.match(log(), new RegExp(`audit: stopped sharing the folder ${top.id} on team`));
  assert.equal((await call(R.foldersDelete, { id: top.id, contents: 'up' })).code, undefined, 'shared nowhere: deleted');
});

test('an excluded subfolder, and a share on a parent and on a child at once', async () => {
  const parent = (await create({ name: 'Parent' })).folder;
  const child = (await create({ name: 'Child', parentId: parent.id })).folder;
  const secret = (await create({ name: 'Secret', parentId: parent.id })).folder;
  const p1 = artifact('Parent one', { folderId: parent.id });
  const c1 = artifact('Child one', { folderId: child.id });
  const x1 = artifact('Secret one', { folderId: secret.id });
  assert.equal((await share({ id: parent.id, site: 'team' })).code, undefined);
  let view = await call<FolderShareStatus>(R.foldersShareExclude, { id: parent.id, site: 'team', exclude: [secret.id] });
  assert.equal(view.code, undefined, JSON.stringify(view));
  assert.deepEqual(view.folder.shares!.team!.excluded, [secret.id]);
  assert.equal((await call(R.foldersShareExclude, { id: parent.id, site: 'team', exclude: ['fld_nothere'] })).code, 'not_found');
  view = await share({ id: parent.id, site: 'team', update: true });
  const remote = team.folders.get(view.folder.shares!.team!.id)!;
  assert.deepEqual(remote.folders.map((f) => f.key), [child.id]);
  const xShare = daemon.store.require(x1).share;
  assert.ok(!xShare || !remote.items.some((i) => i.share === xShare.id), 'what is excluded is not in the tree');

  // The child shared too, on its own link.
  view = await share({ id: child.id, site: 'team' });
  assert.equal(view.code, undefined, JSON.stringify(view));
  const childRemote = team.folders.get(view.folder.shares!.team!.id)!;
  const c1Share = daemon.store.require(c1).share!.id;
  assert.deepEqual(childRemote.items.map((i) => i.share), [c1Share]);
  assert.ok(remote.items.some((i) => i.share === c1Share), 'the same share is in both');
  assert.deepEqual((await get(child.id)).sharedBy?.map((s) => s.id), [parent.id], 'the nearest share above, its own not among them');
  assert.ok((await get(child.id)).shares?.team);

  // Stopping the parent leaves the child's share and its artifact.
  const p1Share = daemon.store.require(p1).share!.id;
  await call(R.foldersShareStop, { id: parent.id, site: 'team' });
  assert.equal(team.fake.shares.get(c1Share)!.status, 'live', 'still in a live folder');
  assert.equal(team.fake.shares.get(p1Share)!.status, 'revoked');
  await until(() => !daemon.store.require(p1).share, 5000);
  await call(R.foldersShareStop, { id: child.id, site: 'team' });
  assert.equal(team.fake.shares.get(c1Share)!.status, 'revoked');
});

test('moves into and out of a shared folder: previewed, confirmed, sent or not; an agent only moves', async () => {
  const shared = (await create({ name: 'Moves shared' })).folder;
  const outside = (await create({ name: 'Moves outside' })).folder;
  const inside = artifact('Inside', { folderId: shared.id });
  assert.equal((await share({ id: shared.id, site: 'team' })).code, undefined);
  const remote = team.folders.get((await get(shared.id)).shares!.team!.id)!;

  // Into it: a preview, refused without its digest.
  const a = artifact('Moving in', { folderId: outside.id });
  const refused = await move({ kind: 'artifact', id: a, to: shared.id });
  assert.equal(refused.code, FOLDER_ERRORS.movePreviewRequired, JSON.stringify(refused));
  const preview = refused.preview!;
  assert.equal(preview.from, 'Moves outside');
  assert.equal(preview.to, 'Moves shared');
  assert.equal(preview.gains.link, true);
  assert.deepEqual(preview.sites?.map((s) => [s.site, s.leaves ?? false]), [['team', false]]);
  assert.equal(daemon.store.require(a).folderId, outside.id, 'not moved');
  assert.equal((await move({ kind: 'artifact', id: a, to: shared.id, confirm: 'stale' })).code, FOLDER_ERRORS.movePreviewStale);
  // Confirmed without publish: moved, waiting there, not sent.
  let done = await move({ kind: 'artifact', id: a, to: shared.id, confirm: preview.digest });
  assert.equal(done.code, undefined, JSON.stringify(done));
  assert.equal(daemon.store.require(a).share ?? null, null);
  assert.equal((await get(shared.id)).shares!.team!.unsent, 1);

  // With publish: sent now.
  const b = artifact('Published in', { folderId: outside.id });
  const pb = (await move({ kind: 'artifact', id: b, to: shared.id })).preview!;
  done = await move({ kind: 'artifact', id: b, to: shared.id, confirm: pb.digest, publish: true });
  assert.equal(done.code, undefined, JSON.stringify(done));
  await until(() => !!daemon.store.require(b).share && remote.items.some((i) => i.share === daemon.store.require(b).share!.id), 10_000);

  // Out of it: taken off the site at once.
  const insideShare = daemon.store.require(inside).share!.id;
  const out = (await move({ kind: 'artifact', id: inside, to: outside.id })).preview!;
  assert.equal(out.sites?.[0]?.leaves, true);
  assert.equal((await move({ kind: 'artifact', id: inside, to: outside.id, confirm: out.digest })).code, undefined);
  await until(() => team.fake.shares.get(insideShare)!.status === 'revoked', 10_000);
  assert.match(log(), new RegExp(`audit: moved the artifact ${inside} into the folder ${outside.id}`));

  // An agent's move is never previewed and never sent.
  const c = artifact('Agent moves in', { folderId: outside.id });
  const before = team.fake.uploads.length;
  done = await move({ kind: 'artifact', id: c, to: shared.id }, AGENT);
  assert.equal(done.code, undefined, JSON.stringify(done));
  assert.equal(daemon.store.require(c).folderId, shared.id);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(team.fake.uploads.length, before);
  assert.equal(daemon.store.require(c).share ?? null, null);
  // So is the Artifact tool's move: it waits there, not sent.
  const d = artifact('Agent tool moves in', { folderId: outside.id });
  const viaTool = (await daemon.tools.call('Artifact', { action: 'move', url: `open-artifacts://artifact/${d}`, library_folder: shared.id }, { harness: 'claude-code', session: 's1', workspace: tempDir('open-artifacts-move-ws-') })) as Record<string, unknown>;
  assert.equal(viaTool.error, undefined, JSON.stringify(viaTool));
  assert.equal(daemon.store.require(d).folderId, shared.id);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(team.fake.uploads.length, before);
  assert.equal(daemon.store.require(d).share ?? null, null);
  assert.equal((await get(shared.id)).shares!.team!.unsent, 3);
  // A folder moved in is previewed as well, and an agent's is not.
  const sub = (await create({ name: 'Moving folder' })).folder;
  const pf = await move({ kind: 'folder', id: sub.id, to: shared.id });
  assert.equal(pf.code, FOLDER_ERRORS.movePreviewRequired);
  assert.equal(pf.preview?.to, 'Moves shared');
  assert.equal((await move({ kind: 'folder', id: sub.id, to: shared.id }, AGENT)).code, undefined);
  await call(R.foldersShareStop, { id: shared.id, site: 'team' });
});

test('a site that does not take folders, and the agent’s other refusals', async () => {
  const f = (await create({ name: 'Plain only' })).folder;
  const a = artifact('Plain A', { folderId: f.id });
  assert.equal((await share({ id: f.id, site: 'plain' })).code, FOLDER_ERRORS.unsupported);
  assert.equal(daemon.store.require(a).share ?? null, null, 'nothing uploaded');
  assert.equal((await call(R.foldersShareStop, { id: f.id, site: 'team' }, undefined, AGENT)).code, 'not_granted');
  assert.equal((await call(R.foldersShareSettings, { id: f.id, site: 'team', auto: true }, undefined, AGENT)).code, 'not_granted');
  assert.equal((await call(R.foldersShareExclude, { id: f.id, site: 'team', exclude: [a] }, undefined, AGENT)).code, 'not_granted');
});

test('an artifact of a shared folder: a link of its own given and taken, stopped altogether', async () => {
  const f = (await create({ name: 'Own links' })).folder;
  const m = artifact('Member', { folderId: f.id });
  const other = artifact('Other', { folderId: f.id });
  assert.equal((await share({ id: f.id, site: 'team' })).code, undefined);
  const s = daemon.store.require(m).share!;
  assert.equal(await team.page(s.id), 404);
  let view = await call<SharesView>(SHARES_ROUTES.settings, { id: m, site: 'team', visibility: 'link' });
  assert.equal(view.code, undefined, JSON.stringify(view));
  assert.equal(await team.page(s.id), 200);
  assert.equal(view.sites.find((c) => c.site.id === 'team')!.target!.visibility, undefined);
  view = await call<SharesView>(SHARES_ROUTES.stop, { id: m, site: 'team', keepInFolders: true });
  assert.equal(view.code, undefined, JSON.stringify(view));
  assert.equal(await team.page(s.id), 404);
  assert.equal(daemon.store.require(m).share?.visibility, 'folder');
  assert.equal(team.fake.shares.get(s.id)!.status, 'live', 'still in the folder');
  // Stopped altogether: the folder leaves it out from then on.
  const o = daemon.store.require(other).share!;
  view = await call<SharesView>(SHARES_ROUTES.stop, { id: other, site: 'team' });
  assert.equal(view.code, undefined, JSON.stringify(view));
  assert.equal(team.fake.shares.get(o.id)!.status, 'revoked');
  assert.ok((await get(f.id)).shares!.team!.excluded?.includes(other));
  await share({ id: f.id, site: 'team', update: true });
  assert.equal(daemon.store.require(other).share ?? null, null, 'not uploaded again');
  await call(R.foldersShareStop, { id: f.id, site: 'team' });
});

test('an artifact with no page of its own: its view, the delete answers, the log and share list never give its own link', async () => {
  const f = (await create({ name: 'Inside only' })).folder;
  const m = artifact('Inside', { folderId: f.id });
  const n = artifact('Inside too', { folderId: f.id });
  const shared = await share({ id: f.id, site: 'team' });
  assert.equal(shared.code, undefined, JSON.stringify(shared));
  const folderShare = shared.folder.shares!.team!;
  const s = daemon.store.require(m).share!;
  const inside = (id: string): RegExp => new RegExp(`^${team.origin}/f/${folderShare.id}/${id}$`);
  assert.equal(s.visibility, 'folder');
  assert.equal(await team.page(s.id), 404, 'its own link answers 404');

  // The library's view: webShare and the site's summary name its address inside the folder.
  let view = await call<ArtifactView>(R.artifact, undefined, { id: m });
  assert.match(view.webShare?.url ?? '', inside(s.id));
  assert.match(view.shares?.find((t) => t.site === 'team')?.url ?? '', inside(s.id));
  // The log names it by its id: its own link answers 404.
  assert.match(log(), new RegExp(`share: shared ${m} as ${s.id}, in shared folders only`));
  assert.doesNotMatch(log(), new RegExp(`share: shared ${m} at `));
  // `share list` at the service prints no link for it.
  const listed = await cli(['share', 'list', '--endpoint', team.origin]);
  assert.equal(listed.code, 0, listed.stderr);
  const line = listed.stdout.split('\n').find((l) => l.endsWith(`\t${m}`));
  assert.ok(line?.startsWith('(in shared folders only)\t'), listed.stdout);
  assert.ok(!listed.stdout.includes(s.url), listed.stdout);

  // With a link of its own, its own link.
  assert.equal((await call(SHARES_ROUTES.settings, { id: m, site: 'team', visibility: 'link' })).code, undefined);
  view = await call<ArtifactView>(R.artifact, undefined, { id: m });
  assert.equal(view.webShare?.url, s.url);
  assert.equal((await call(SHARES_ROUTES.settings, { id: m, site: 'team', visibility: 'folder' })).code, undefined);

  // Deleted here: the answer and the log give the address inside the folder, which keeps working.
  const deleted = await call<{ webShare?: { url: string } }>(R.delete, { id: m });
  assert.match(deleted.webShare?.url ?? '', inside(s.id));
  assert.equal((await fetch(deleted.webShare!.url)).status, 200);
  assert.ok(log().includes(`share: ${m} was deleted here; its share ${deleted.webShare!.url} stays live`), 'the log gives the address inside the folder');
  daemon.store.restore(m);
  // An agent's delete: its note and web_share too.
  const t = daemon.store.require(n).share!;
  const byAgent = await api<{ result?: { web_share?: string; note?: string }; error?: unknown } & { web_share?: string; note?: string }>(state, 'tools.call', { name: 'Artifact', arguments: { action: 'delete', url: `open-artifacts://artifact/${n}` } });
  assert.equal(byAgent.error, undefined, JSON.stringify(byAgent));
  const told = byAgent.result ?? byAgent;
  assert.match(String(told.web_share), inside(t.id));
  assert.ok(String(told.note).includes(`still shared to the web at ${told.web_share}:`), told.note);
  daemon.store.restore(n);
  await call(R.foldersShareStop, { id: f.id, site: 'team' });
});

test('an artifact of a shared folder taken down: the folder leaves it out, and takes it again at the same share once the service restores it live', async () => {
  const f = (await create({ name: 'Reported' })).folder;
  const m = artifact('Taken down, then back', { folderId: f.id });
  const n = artifact('Stays', { folderId: f.id });
  assert.equal((await share({ id: f.id, site: 'team' })).code, undefined);
  const kept = (await get(f.id)).shares!.team!;
  const remote = team.folders.get(kept.id)!;
  const sm = daemon.store.require(m).share!;
  const sn = daemon.store.require(n).share!;
  assert.equal(sm.visibility, 'folder');
  const items = (): string[] => remote.items.map((i) => i.share).sort();
  const takeDown = async (): Promise<void> => {
    assert.ok(team.fake.takeDown(sm.id, 'Reported.'));
    const view = await call<SharesView>(SHARES_ROUTES.refresh, { id: m, site: 'team' });
    assert.equal(view.ended?.team?.status, 'removed', JSON.stringify(view));
    const now = (await get(f.id)).shares!.team!;
    assert.deepEqual(now.excluded, [m], 'left out while it is taken down');
    assert.deepEqual(Object.keys(now.members), [n]);
    const endings = JSON.parse(readFileSync(files.shareEnded(), 'utf8')) as Record<string, { folders?: unknown }>;
    assert.deepEqual(endings[m]?.folders, [{ folder: f.id, site: 'team' }], 'the ending names the folder that left it out');
  };

  // Restored live, and read again (`share --status`, the sites' refresh): taken back, and the folder takes it again.
  await takeDown();
  assert.ok(team.fake.restore(sm.id, { kept: true }));
  const back = await call<SharesView>(SHARES_ROUTES.refresh, { id: m });
  assert.equal(back.code, undefined, JSON.stringify(back));
  assert.equal(daemon.store.require(m).share?.id, sm.id);
  await until(async () => (await get(f.id)).shares!.team!.members[m] === sm.id, 10_000);
  await until(async () => (await status(f.id)).progress.team?.phase === 'done', 10_000);
  const again = (await get(f.id)).shares!.team!;
  assert.equal(again.excluded, undefined);
  assert.deepEqual(items(), [sm.id, sn.id].sort(), 'in the tree at the service');
  assert.equal(team.fake.shares.get(sm.id)!.status, 'live');
  assert.equal(await team.page(sm.id), 404, 'still no page of its own');
  assert.match(log(), new RegExp(`folders: ${f.id} on team takes ${m} again: the share service restored it`));

  // Taken down again, then a send of the folder after the service restored it, before anything here asked: the send
  // asks first, so the share goes in the tree (a tree without it would end it at the service).
  await takeDown();
  // The service's tree loses it, as after any send while it was taken down.
  assert.equal((await share({ id: f.id, site: 'team', update: true })).code, undefined);
  assert.deepEqual(items(), [sn.id]);
  assert.ok(team.fake.restore(sm.id, { kept: true }));
  await update({ id: f.id, description: 'Sent by the person after the restore' });
  const sent = await share({ id: f.id, site: 'team', update: true });
  assert.equal(sent.code, undefined, JSON.stringify(sent));
  assert.equal(team.fake.shares.get(sm.id)!.status, 'live', 'not ended by the send');
  assert.deepEqual(items(), [sm.id, sn.id].sort());
  assert.equal(remote.description, 'Sent by the person after the restore');
  assert.equal(daemon.store.require(m).share?.id, sm.id);
  assert.equal((await get(f.id)).shares!.team!.excluded, undefined);
  assert.equal((await get(f.id)).shares!.team!.members[m], sm.id);

  // A share the person stops altogether stays left out: nothing to take back.
  await call(SHARES_ROUTES.stop, { id: m, site: 'team' });
  assert.ok((await get(f.id)).shares!.team!.excluded?.includes(m));
  const endings = existsSync(files.shareEnded()) ? (JSON.parse(readFileSync(files.shareEnded(), 'utf8')) as Record<string, unknown>) : {};
  assert.equal(endings[m], undefined);
  await call(R.foldersShareStop, { id: f.id, site: 'team' });
});

test('the command line: folder create, show, list, move with its preview, share and the agent’s refusals', async () => {
  const a = artifact('From the command line');
  let run = await cli(['folder', 'create', 'CLI folder', '--description', 'Made here', a]);
  assert.equal(run.code, 0, run.stderr);
  const id = /\((fld_[^)]+)\)/.exec(run.stdout)?.[1];
  assert.ok(id, run.stdout);
  assert.equal(daemon.store.require(a).folderId, id);
  run = await cli(['folder', 'show', id!]);
  assert.match(run.stdout, /CLI folder/);
  assert.match(run.stdout, /From the command line/);
  run = await cli(['folder', 'list']);
  assert.match(run.stdout, new RegExp(`CLI folder \\(${id}\\)`));

  // Inside an agent session: sharing and follow auto are refused before anything is asked.
  run = await cli(['folder', 'share', id!, '--site', 'team', '--yes'], true);
  assert.notEqual(run.code, 0);
  assert.match(run.stderr, /open-artifacts folder share/);
  run = await cli(['folder', 'follow', id!, 'auto'], true);
  assert.notEqual(run.code, 0);

  // The person's: shared, then a move into it asks first (no terminal here: nothing moved, the command to run).
  run = await cli(['folder', 'share', id!, '--site', 'team', '--yes']);
  assert.equal(run.code, 0, run.stderr);
  assert.match(run.stdout, /Shared on team:/);
  const b = artifact('Moved by the command line');
  run = await cli(['folder', 'move', b, id!]);
  assert.notEqual(run.code, 0);
  assert.match(run.stderr, /Nothing was moved/);
  assert.match(run.stderr, /--yes/);
  assert.equal(daemon.store.require(b).folderId ?? null, null);
  run = await cli(['folder', 'move', b, id!, '--yes']);
  assert.equal(run.code, 0, run.stderr);
  assert.equal(daemon.store.require(b).folderId, id);
  // The agent's move: not previewed, not sent.
  const c = artifact('Moved by an agent');
  run = await cli(['folder', 'move', c, id!], true);
  assert.equal(run.code, 0, run.stderr);
  assert.equal(daemon.store.require(c).share ?? null, null);
  run = await cli(['folder', 'delete', id!]);
  assert.notEqual(run.code, 0);
  assert.match(run.stderr, /folder share .* --stop --site team/);
  run = await cli(['folder', 'share', id!, '--stop', '--site', 'team']);
  assert.equal(run.code, 0, run.stderr);
});
