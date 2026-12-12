/**
 * The owner state of a session that no adapter attaches, from what its app's hooks say (`HarnessHub.statusOf`,
 * `ArtifactView.owner`, `TypeApiPresence.presence`; issue #144: WorkBuddy's sessions always read offline):
 * - a session of an app that runs hooks and has no `nudge` (WorkBuddy, Cursor, Claude Code…) is idle once a hook saw
 *   it, until `ownerGoneMs` passes with no hook; offline before;
 * - any session runs while a turn its hooks started runs (`UserPromptSubmit` until `Stop`), and is working on the
 *   artifacts that turn touches;
 * - an app with a `nudge` (Codex) is there between turns only when its nudge can run (`wakes`), as before;
 * - a session an adapter attached and that went away is offline, whatever its hooks said before; a harness without
 *   hooks is offline when no adapter attaches it;
 * - each change is a `changed` of the hub (`harness/changed` for the pages).
 */

import { tempDir } from './helpers.ts';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, afterEach, before, test } from 'node:test';
import { artifactUrl, type DaemonState, type SessionRef, type TypeApiPresence } from '@openartifactsai/protocol';
import { readDaemon } from '../src/client.ts';
import { startDaemon, type Daemon } from '../src/daemon.ts';

let daemon: Daemon;
let state: DaemonState;
let changes = 0;
const workspace = tempDir('oa-hook-presence-ws-');

before(async () => {
  daemon = await startDaemon({ port: 0, quiet: true, shellDir: tempDir('oa-shell-'), homeDir: tempDir('oa-home-') });
  state = (await readDaemon())!;
  daemon.harnesses.on('changed', () => changes++);
});

after(() => daemon.close());

afterEach(() => {
  delete process.env.OPEN_ARTIFACTS_OWNER_GONE_MS;
});

/** Runs a hook of `ref`'s session through the daemon, as `open-artifacts hook <event>` does. */
async function hook(event: string, ref: SessionRef, extra: Record<string, unknown> = {}): Promise<string[]> {
  const res = await fetch(`${state.url}/api/open-artifacts.hook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${state.token}` },
    body: JSON.stringify({ event, harness: ref.harness, session: ref.session, workspace: ref.workspace, pids: [], ...extra }),
  });
  assert.equal(res.status, 200);
  return ((await res.json()) as { messages: string[] }).messages;
}

/** The type API's word on the artifact's agent, as its page's server reads it. */
async function presence(id: string): Promise<TypeApiPresence> {
  const res = await fetch(`${state.url}/api/open-artifacts.type.presence?id=${id}`, { headers: { Authorization: `Bearer ${daemon.typeToken('page')}` } });
  return (await res.json()) as TypeApiPresence;
}

/** An artifact `ref` owns. */
function owned(ref: SessionRef, title: string) {
  return daemon.store.create({ root: join(workspace, title.toLowerCase().replace(/\W+/g, '-')), type: 'page', owner: ref, title });
}

/** The owner as the Shell reads it. */
const ownerOf = (record: ReturnType<typeof owned>) => daemon.artifactView(daemon.store.get(record.id)!).owner!;

test('WorkBuddy: offline until a hook saw it, idle between turns, running in a turn, working on what the turn touched', async () => {
  const ref: SessionRef = { harness: 'workbuddy', session: 'wb-presence-1', workspace };
  const record = owned(ref, 'Task page');

  // Made, but no hook of the session ran: the daemon has never heard of it.
  assert.deepEqual([ownerOf(record).live, ownerOf(record).status], [false, 'offline']);
  assert.equal((await presence(record.id)).presence, 'offline');

  // WorkBuddy runs SessionStart at the start of each turn: the task is there.
  let before = changes;
  await hook('SessionStart', ref);
  assert.ok(changes > before, 'the pages are told');
  assert.deepEqual([ownerOf(record).live, ownerOf(record).status, ownerOf(record).working], [true, 'idle', false]);
  assert.equal(ownerOf(record).wakes, undefined, 'there: no need to say it can be woken');
  assert.equal((await presence(record.id)).presence, 'online');

  // A turn starts: it runs, though not on this artifact yet.
  before = changes;
  await hook('UserPromptSubmit', ref);
  assert.ok(changes > before, 'the pages are told the turn started');
  assert.deepEqual([ownerOf(record).live, ownerOf(record).status, ownerOf(record).working], [true, 'running', false]);

  // The turn's tool call works on it.
  await fetch(`${state.url}/api/open-artifacts.tools.call`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${state.token}` },
    body: JSON.stringify({ name: 'Artifact', arguments: { action: 'read', url: artifactUrl(record.id) }, caller: ref }),
  });
  assert.equal(ownerOf(record).working, true);
  assert.equal((await presence(record.id)).busy, true);

  // Stop with nothing waiting ends the turn: idle again.
  before = changes;
  assert.deepEqual(await hook('Stop', ref), []);
  assert.ok(changes > before, 'the pages are told the turn ended');
  assert.deepEqual([ownerOf(record).live, ownerOf(record).status, ownerOf(record).working], [true, 'idle', false]);

  // No hook within the time after which a session counts as gone: offline, and its artifacts may be taken over.
  process.env.OPEN_ARTIFACTS_OWNER_GONE_MS = '500';
  await new Promise((done) => setTimeout(done, 600));
  assert.deepEqual([ownerOf(record).live, ownerOf(record).status], [false, 'offline']);
  assert.equal((await presence(record.id)).presence, 'offline');

  // Its next hook brings it back, and says so.
  before = changes;
  await hook('SessionStart', ref);
  assert.ok(changes > before);
  assert.deepEqual([ownerOf(record).live, ownerOf(record).status], [true, 'idle']);

  // A hook of a session that is there already changes nothing the pages show.
  before = changes;
  await hook('SessionStart', ref);
  assert.equal(changes, before);
});

test('Cursor reads the same: an app with hooks, no adapter and no nudge', async () => {
  const ref: SessionRef = { harness: 'cursor', session: 'cursor-presence-1', workspace };
  const record = owned(ref, 'Cursor page');
  assert.equal(ownerOf(record).status, 'offline');
  await hook('SessionStart', ref);
  assert.deepEqual([ownerOf(record).live, ownerOf(record).status], [true, 'idle']);
});

test('Codex (a nudge): its hooks say when it runs; between turns only its nudge says it is there', async () => {
  const ref: SessionRef = { harness: 'codex', session: 'codex-presence-1', workspace };
  await hook('SessionStart', ref);
  assert.deepEqual(daemon.harnesses.statusOf(ref), { live: false, status: 'offline', harnessTitle: 'Codex' });
  await hook('UserPromptSubmit', ref);
  assert.equal(daemon.harnesses.statusOf(ref).status, 'running');
  await hook('Stop', ref);
  assert.equal(daemon.harnesses.statusOf(ref).live, false);
});

test('a session an adapter attached is offline once the adapter went, whatever its hooks said; a harness with no hooks is offline', async () => {
  // ZCode runs hooks and an extension that attaches its sessions.
  const ref: SessionRef = { harness: 'zcode', session: 'zcode-presence-1', workspace };
  await hook('SessionStart', ref);
  assert.equal(daemon.harnesses.statusOf(ref).status, 'idle');
  daemon.harnesses.pollAttach({ harness: 'zcode', session: ref.session, workspace });
  assert.deepEqual([daemon.harnesses.statusOf(ref).live, daemon.harnesses.statusOf(ref).status], [true, 'idle']);
  daemon.harnesses.pollDetach({ harness: 'zcode', session: ref.session, workspace });
  assert.deepEqual([daemon.harnesses.statusOf(ref).live, daemon.harnesses.statusOf(ref).status], [false, 'offline'], 'the app went with its adapter');
  // A turn its hooks start still runs.
  await hook('UserPromptSubmit', ref);
  assert.equal(daemon.harnesses.statusOf(ref).status, 'running');
  await hook('Stop', ref);
  assert.equal(daemon.harnesses.statusOf(ref).status, 'offline');

  // Doubao Work has no hooks: a session it is known by (a person's hand-over, say) is not there by that.
  const doubao: SessionRef = { harness: 'doubao', session: 'doubao-presence-1', workspace };
  daemon.harnesses.remember(doubao);
  assert.equal(daemon.harnesses.statusOf(doubao).status, 'offline');
});
