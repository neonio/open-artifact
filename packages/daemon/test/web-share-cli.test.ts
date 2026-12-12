/**
 * Sharing to the web from the command line, against a fake share service: `account login | status | logout`,
 * `share <id>` (it asks first; `--yes`), `--status`, `--update`, `--auto`, `--no-copy`, `--stop`, `share list`; the
 * refusal inside an agent session (the CLI's and the daemon's own); `share.enabled false` and `share.endpoint` through
 * `open-artifacts config`; the routes refused to another origin; and the device token in no output and no log line.
 * The CLI runs as its own process (`bin/open-artifacts.ts`) and finds this process's daemon through the temporary
 * `OPEN_ARTIFACTS_HOME` the test helpers set.
 */

import { tempDir, TEST_HOME, until } from './helpers.ts';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';
import { LIBRARY_ROUTES, TOOL_DESCRIPTIONS, TOOL_SCHEMAS, WEB_SHARE_ROUTES, type DaemonState, type WebShareStatusView } from '@openartifactsai/protocol';
import { api, readDaemon } from '../src/client.ts';
import { saveSettings } from '../src/settings.ts';
import { startDaemon, type Daemon } from '../src/daemon.ts';
import { factsText, shareStatusText } from '../src/cli-share.ts';
import { startFakeShareServer, type FakeShareServer } from '../../../e2e/lib/fake-share-server.mjs';

const BIN = fileURLToPath(new URL('../src/bin/open-artifacts.ts', import.meta.url));

let fake: FakeShareServer;
let daemon: Daemon;
let state: DaemonState;
const browsed: string[] = [];
/** Every output of every command, to look for the token in. */
const outputs: string[] = [];

interface Run {
  code: number | null;
  stdout: string;
  stderr: string;
}

function cli(args: string[], onStderr?: (text: string) => void, env: Record<string, string> = {}): Promise<Run> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [BIN, ...args], {
      env: { ...process.env, OPEN_ARTIFACTS_HOME: TEST_HOME, OPEN_ARTIFACTS_BROWSER: 'none', ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
    child.stderr.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
      onStderr?.(stderr);
    });
    const timer = setTimeout(() => child.kill(), 60_000);
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      outputs.push(stdout, stderr);
      resolvePromise({ code, stdout, stderr });
    });
  });
}

function artifact(title: string): { id: string; root: string } {
  const root = tempDir('open-artifacts-cli-shared-');
  writeFileSync(join(root, 'index.json'), JSON.stringify({ title }));
  const record = daemon.store.create({ root, type: 'slides', title });
  return { id: record.id, root };
}

before(async () => {
  fake = await startFakeShareServer();
  saveSettings({ share: { endpoint: fake.origin } });
  const shellDir = tempDir('open-artifacts-shell-');
  daemon = await startDaemon({ port: 0, quiet: true, shellDir, homeDir: `${shellDir}/no-home`, browse: (url) => (browsed.push(url), true) });
  state = (await readDaemon())!;
});

after(async () => {
  daemon?.close();
  await fake?.close();
});

const REFUSED = /is the person's decision, and this command runs inside an agent session \((\S+): (\w+) is set\), so it was not done\.\nAsk the person to run the command, or to run `open-artifacts (account|share) .+` in their own terminal\.\n$/;

test('account login: the daemon opens the approval page, the person approves, the CLI says who it signed in as', async () => {
  let approved = false;
  const run = await cli(['account', 'login'], (text) => {
    if (!approved && /shows the code \S+, then approve/.test(text)) approved = fake.approve();
  });
  assert.equal(run.code, 0, run.stderr);
  assert.ok(approved);
  assert.match(run.stderr, new RegExp(`^Opened ${fake.origin}/device\\?code=\\S+ in your browser`, 'm'));
  assert.equal(browsed.length, 1);
  assert.equal(run.stdout.trim(), `Signed in to ${fake.origin} as Pat.`);
  const status = await cli(['account', 'status']);
  assert.equal(status.code, 0, status.stderr);
  assert.match(status.stdout, new RegExp(`^Share service: ${fake.origin}\nSigned in as Pat \\(this computer: .+\\)\\.\nShares: 0 of 100;`));
  const json = await cli(['account', 'status', '--json']);
  assert.equal(JSON.parse(json.stdout).signedIn, true);
});

test('share <id>: refused without a terminal unless --yes; with it, shared, then status, update, auto, list and stop', async () => {
  const deck = artifact('Launch plan');
  const asked = await cli(['share', deck.id]);
  assert.equal(asked.code, 1);
  assert.match(asked.stderr, /Nothing was shared: there is no terminal to ask at\.\nShare "Launch plan" \(slides\) to the web, read-only, for anyone with the link\?\n {2}1 file, /);
  assert.match(asked.stderr, new RegExp(`open-artifacts share ${deck.id} --yes`));
  assert.equal(daemon.store.require(deck.id).share ?? null, null);

  const shared = await cli(['share', deck.id, '--yes', '--no-copy']);
  assert.equal(shared.code, 0, shared.stderr);
  const share = daemon.store.require(deck.id).share!;
  assert.ok(share);
  assert.equal(share.allow_copy, false);
  assert.equal(shared.stdout.split('\n')[0], 'Shared.');
  assert.match(shared.stdout, new RegExp(`${deck.id} is shared: ${share.url.replaceAll('.', '\\.')}\nAnyone with the link can see it \\(read-only\\)\\.`));

  const status = await cli(['share', deck.id, '--status', '--json']);
  assert.equal((JSON.parse(status.stdout) as WebShareStatusView).share?.id, share.id);

  writeFileSync(join(deck.root, 'index.json'), JSON.stringify({ title: 'Launch plan v2' }));
  const before = fake.uploads.length;
  const updated = await cli(['share', deck.id, '--update']);
  assert.equal(updated.code, 0, updated.stderr);
  assert.equal(fake.uploads.length, before + 1);

  const auto = await cli(['share', deck.id, '--auto', 'on', '--copy']);
  assert.equal(auto.code, 0, auto.stderr);
  assert.equal(daemon.store.require(deck.id).share?.auto, true);
  assert.equal(daemon.store.require(deck.id).share?.allow_copy, true);
  assert.match(auto.stdout, /updates by itself 30 s after you stop changing it/);
  assert.equal((await cli(['share', deck.id, '--auto', 'off'])).code, 0);

  const list = await cli(['share', 'list']);
  assert.equal(list.code, 0, list.stderr);
  assert.match(list.stdout, new RegExp(`^${share.url.replaceAll('.', '\\.')}\tlive\tLaunch plan\t${deck.id}$`, 'm'));

  const stopped = await cli(['share', deck.id, '--stop']);
  assert.equal(stopped.code, 0, stopped.stderr);
  assert.equal(stopped.stdout.trim(), `Stopped sharing ${deck.id}: its link no longer opens.`);
  assert.equal(fake.shares.get(share.id)?.status, 'revoked');
  assert.equal(daemon.store.require(deck.id).share, null);
});

test('share --status asks the service: a share taken down says so with the reason, and once restored, sharing again keeps the link', async () => {
  const deck = artifact('Taken down');
  assert.equal((await cli(['share', deck.id, '--yes'])).code, 0);
  const share = daemon.store.require(deck.id).share!;
  assert.ok(fake.takeDown(share.id, 'Reported for a test.'));
  const json = await cli(['share', deck.id, '--status', '--json']);
  assert.equal(json.code, 0, json.stderr);
  const view = JSON.parse(json.stdout) as WebShareStatusView;
  assert.equal(view.share, null);
  assert.deepEqual([view.ended?.status, view.ended?.reason, view.ended?.url], ['removed', 'Reported for a test.', share.url]);
  const text = await cli(['share', deck.id, '--status']);
  assert.equal(text.stdout.trim(), `${deck.id} is not shared to the web.\nIts link ${share.url} was taken down by the share service: Reported for a test.`);
  assert.ok(fake.restore(share.id));
  const restored = await cli(['share', deck.id, '--status']);
  assert.match(restored.stdout, new RegExp(`The share service has restored it: share it again \\(open-artifacts share ${deck.id}\\) to make the same link live\\.`));
  const again = await cli(['share', deck.id, '--yes']);
  assert.equal(again.code, 0, again.stderr);
  assert.equal(daemon.store.require(deck.id).share?.url, share.url);
  assert.equal(fake.shares.get(share.id)?.status, 'live');
});

test('share --status finds a share the service restored live with its files: shared again at its link, and an update keeps it', async () => {
  const deck = artifact('Restored live');
  assert.equal((await cli(['share', deck.id, '--yes'])).code, 0);
  const share = daemon.store.require(deck.id).share!;
  assert.ok(fake.takeDown(share.id, 'Reported for a test.'));
  const down = await cli(['share', deck.id, '--status']);
  assert.match(down.stdout, /was taken down by the share service: Reported for a test\./);
  assert.ok(fake.restore(share.id, { kept: true }));
  const back = await cli(['share', deck.id, '--status']);
  assert.equal(back.code, 0, back.stderr);
  assert.match(back.stdout, new RegExp(`^${deck.id} is shared: ${share.url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
  assert.doesNotMatch(back.stdout, /taken down/);
  assert.equal(daemon.store.require(deck.id).share?.content_id, share.content_id);
  writeFileSync(join(deck.root, 'index.json'), JSON.stringify({ title: 'Restored live', more: true }));
  const updated = await cli(['share', deck.id, '--update']);
  assert.equal(updated.code, 0, updated.stderr);
  assert.equal(daemon.store.require(deck.id).share?.url, share.url);
  assert.equal([...fake.shares.values()].filter((s) => s.title === 'Restored live').length, 1, 'no second share');

  // Restored live again, and shared again without asking first: the same link, a new revision of it.
  assert.ok(fake.takeDown(share.id, 'Reported again.'));
  assert.match((await cli(['share', deck.id, '--status'])).stdout, /taken down/);
  assert.ok(fake.restore(share.id, { kept: true }));
  const again = await cli(['share', deck.id, '--yes']);
  assert.equal(again.code, 0, again.stderr);
  assert.equal(daemon.store.require(deck.id).share?.url, share.url);
  assert.equal(fake.shares.get(share.id)?.status, 'live');
  assert.equal([...fake.shares.values()].filter((s) => s.title === 'Restored live').length, 1, 'no second share');
});

test('share --status finds a share the service took down and restored without its files, unasked: sharing again keeps the link', async () => {
  const deck = artifact('Restored bare');
  assert.equal((await cli(['share', deck.id, '--yes'])).code, 0);
  const share = daemon.store.require(deck.id).share!;
  // Nothing here asks between the takedown and the restore.
  assert.ok(fake.takeDown(share.id, 'Reported for a test.'));
  assert.ok(fake.restore(share.id));
  const told = await cli(['share', deck.id, '--status']);
  assert.equal(told.code, 0, told.stderr);
  assert.match(told.stdout, new RegExp(`^${deck.id} is not shared to the web\\.$`, 'm'));
  assert.match(told.stdout, /was taken down by the share service\./);
  assert.match(told.stdout, new RegExp(`The share service has restored it: share it again \\(open-artifacts share ${deck.id}\\) to make the same link live\\.`));
  const again = await cli(['share', deck.id, '--yes']);
  assert.equal(again.code, 0, again.stderr);
  assert.equal(daemon.store.require(deck.id).share?.url, share.url);
  assert.equal(fake.shares.get(share.id)?.status, 'live');
  assert.equal([...fake.shares.values()].filter((s) => s.title === 'Restored bare').length, 1, 'no second share');
});

test('inside an agent session signing in, sharing, updating, auto, copy and stop are refused; the daemon refuses them too', async () => {
  const deck = artifact('Agent tried');
  const commands = [
    ['account', 'login'],
    ['share', deck.id, '--yes'],
    ['share', deck.id, '--update'],
    ['share', deck.id, '--stop'],
    ['share', deck.id, '--auto', 'on'],
  ];
  for (const args of commands) {
    const run = await cli(args, undefined, { CLAUDECODE: '1' });
    assert.equal(run.code, 1, `${args.join(' ')}: ${run.stdout}${run.stderr}`);
    assert.match(run.stderr, REFUSED, args.join(' '));
  }
  // Shared by the person, then an agent tries to change the copy button: refused too.
  assert.equal((await cli(['share', deck.id, '--yes'])).code, 0);
  const copy = await cli(['share', deck.id, '--no-copy'], undefined, { CODEX_THREAD_ID: 'thread-1' });
  assert.equal(copy.code, 1);
  assert.match(copy.stderr, REFUSED);
  // Reading is not refused.
  const read = await cli(['share', deck.id, '--status'], undefined, { CLAUDECODE: '1' });
  assert.equal(read.code, 0, read.stderr);
  // The daemon's own guard: the same routes with the agent header.
  for (const [route, body] of [
    [WEB_SHARE_ROUTES.start, { id: deck.id }],
    [WEB_SHARE_ROUTES.update, { id: deck.id }],
    [WEB_SHARE_ROUTES.stop, { id: deck.id }],
    [WEB_SHARE_ROUTES.settings, { id: deck.id, auto: true }],
    [WEB_SHARE_ROUTES.signIn, {}],
  ] as const) {
    const answer = await api<{ code?: string; message?: string }>(state, route, body, { headers: { 'X-Open-Artifacts-Agent': 'claude-code' } });
    assert.equal(answer.code, 'not_granted', route);
  }
  assert.equal(daemon.store.require(deck.id).share?.auto, false);
  assert.equal(daemon.store.require(deck.id).share?.allow_copy, true);
  // No agent tool knows the share service.
  assert.doesNotMatch(JSON.stringify({ TOOL_SCHEMAS, TOOL_DESCRIPTIONS }), /webshare|share service|share\.enabled/i);
});

test('another origin is refused; the audit log names who asked', async () => {
  const response = await fetch(`${state.url}/api/open-artifacts.${WEB_SHARE_ROUTES.account}`, { headers: { authorization: `Bearer ${state.token}`, origin: 'http://evil.example' } });
  assert.equal(response.status, 403);
  const log = readFileSync(join(TEST_HOME, 'logs', 'daemon.log'), 'utf8');
  assert.match(log, /audit: signing in to the share service http:\/\/127\.0\.0\.1:\d+, asked by the open-artifacts command line, route webshare\.signin/);
  assert.match(log, /audit: sharing art_\w+ to the web, asked by the open-artifacts command line, route webshare\.start/);
  assert.match(log, /audit: stopped sharing art_\w+ to the web, asked by the open-artifacts command line, route webshare\.stop/);
});

test('config: share.enabled false turns sharing off (the CLI says so); share.endpoint takes https or this computer only', async () => {
  const deck = artifact('Off');
  let run = await cli(['config', 'set', 'share.enabled', 'false']);
  assert.equal(run.code, 0, run.stderr);
  run = await cli(['share', deck.id, '--yes']);
  assert.equal(run.code, 1);
  assert.match(run.stderr, /Sharing to the web is turned off on this computer\.\n {2}Turn it on: open-artifacts config set share\.enabled true\./);
  run = await cli(['account', 'login']);
  assert.equal(run.code, 1);
  assert.match(run.stderr, /Sharing to the web is turned off on this computer \(share\.enabled is false\)\./);
  run = await cli(['config', 'get', 'share.enabled']);
  assert.match(run.stdout, /false/);
  // A link shared before is still listed and stopped.
  run = await cli(['config', 'unset', 'share.enabled']);
  const shared = artifact('Shared before');
  assert.equal((await cli(['share', shared.id, '--yes'])).code, 0);
  const share = daemon.store.require(shared.id).share!;
  assert.equal((await cli(['config', 'set', 'share.enabled', 'false'])).code, 0);
  run = await cli(['share', 'list']);
  assert.equal(run.code, 0, run.stderr);
  assert.match(run.stdout, new RegExp(share.id));
  run = await cli(['share', shared.id, '--stop']);
  assert.equal(run.code, 0, run.stderr);
  assert.equal(fake.shares.get(share.id)?.status, 'revoked');
  assert.equal((await fetch(share.url)).status, 404);
  run = await cli(['config', 'unset', 'share.enabled']);
  assert.equal(run.code, 0, run.stderr);
  run = await cli(['config', 'set', 'share.endpoint', 'http://share.example.com']);
  assert.equal(run.code, 1);
  assert.match(run.stderr, /must use https/);
  assert.equal(JSON.parse(readFileSync(join(TEST_HOME, 'settings.json'), 'utf8')).share.endpoint, fake.origin);
});

test('deleting a shared artifact keeps its link (deleting is undone by a restore); the answer and the agent are told', async () => {
  const deck = artifact('Deleted while shared');
  assert.equal((await cli(['share', deck.id, '--yes'])).code, 0);
  const share = daemon.store.require(deck.id).share!;
  const deleted = await api<{ deleted: string; folderKept: string; webShare?: { url: string; manage: string } }>(state, LIBRARY_ROUTES.delete, { id: deck.id });
  assert.equal(deleted.deleted, deck.id);
  assert.deepEqual(deleted.webShare, { url: share.url, manage: `${fake.origin}/account` });
  assert.equal(fake.shares.get(share.id)?.status, 'live', 'the share is not stopped');
  assert.equal((await fetch(share.url)).status, 200);
  // Restored: the record has its share again, and stopping still works.
  daemon.store.restore(deck.id);
  assert.equal(daemon.store.require(deck.id).share?.id, share.id);
  assert.equal((await cli(['share', deck.id, '--stop'])).code, 0);
  // An agent's delete does not stop it either; its answer says the link stays live and who stops it.
  assert.equal((await cli(['share', deck.id, '--yes'])).code, 0);
  const again = daemon.store.require(deck.id).share!;
  const byAgent = await api<{ result?: { web_share?: string; note?: string }; error?: unknown } & { web_share?: string; note?: string }>(state, 'tools.call', { name: 'Artifact', arguments: { action: 'delete', url: `open-artifacts://artifact/${deck.id}` } });
  const told = byAgent.result ?? byAgent;
  assert.equal(byAgent.error, undefined, JSON.stringify(byAgent));
  assert.equal(told.web_share, again.url);
  assert.match(String(told.note), /still shared to the web .+ only they can stop it/);
  assert.equal(fake.shares.get(again.id)?.status, 'live');
  daemon.store.restore(deck.id);
  assert.equal((await cli(['share', deck.id, '--stop'])).code, 0);
  // A record not shared: no webShare in the answer.
  const plain = artifact('Never shared');
  const answer = await api<{ webShare?: unknown }>(state, LIBRARY_ROUTES.delete, { id: plain.id });
  assert.equal(answer.webShare, undefined);
});

test('account logout revokes the token; the token never appeared in any output or log line', async () => {
  const tokens = [...fake.tokens.keys()];
  assert.equal(tokens.length, 1);
  const run = await cli(['account', 'logout']);
  assert.equal(run.code, 0, run.stderr);
  assert.equal(run.stdout.trim(), `Signed out of ${fake.origin}.`);
  assert.equal(fake.tokens.size, 0);
  await until(() => readFileSync(join(TEST_HOME, 'logs', 'daemon.log'), 'utf8').includes('signed out of the share service'));
  const log = readFileSync(join(TEST_HOME, 'logs', 'daemon.log'), 'utf8');
  for (const token of tokens) {
    assert.ok(!log.includes(token), 'not in the daemon log');
    assert.ok(!outputs.some((o) => o.includes(token)), 'not in a command output');
  }
});

test('counted words agree with their number: one file, two files; an upload under way counts bytes', () => {
  const facts = (files: number, hidden: number, history: number, unservable: string[]): string =>
    factsText({
      id: 'a',
      type: 'slides',
      title: 'Deck',
      endpoint: 'https://share.example',
      signedIn: true,
      user: null,
      files,
      bytes: 1500,
      left_out: { history, comments: false, agent: false, hidden, unservable },
      can_share: true,
      viewer: '1.0.0',
      limits: { share_bytes: 1, file_bytes: 1, files: 1 },
      terms_url: '',
      privacy_url: '',
    });
  assert.match(facts(1, 1, 1, ['A.json']), /\n {2}1 file, 1\.5 kB, to https:\/\/share\.example\.\n {2}Left out: its version history \(1 file\); 1 hidden or temporary file; 1 file whose names the web cannot serve \(A\.json\)\./);
  assert.match(facts(2, 3, 4, ['A.json', 'a.json']), /\n {2}2 files, [^]*\(4 files\); 3 hidden or temporary files; 2 files whose names/);
  const status = shareStatusText({
    id: 'a',
    enabled: true,
    share: { id: 's', url: 'https://x/a/s', endpoint: 'https://share.example', content_id: 'c', updated_at: 'now', allow_copy: true, auto: false },
    progress: { phase: 'uploading', kind: 'update', files_done: 0, files_total: 1, bytes_done: 250_000, bytes_total: 1_000_000, files_kept: 3, error: null, code: null, at: 'now' },
    auto: { on: false, next_at: null, last_error: null, code: null },
    behind: false,
    ended: null,
  });
  assert.match(status, /\nUploading: 250 kB of 1\.0 MB \(0 of 1 file\)\.$/);
});
