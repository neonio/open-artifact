/**
 * An agent's `Artifact open` in Orca: when the browser step did not open the page (no screen here, as on a Remote Orca
 * Server, or `OPEN_ARTIFACTS_BROWSER=orca`), the daemon asks Orca to show it in the workspace that holds the session's
 * folder (an injected step here), and the result says `opened_in: "orca"`. The browser, when it opens the page, and an
 * app that shows pages itself come first.
 */

import { TEST_HOME, tempDir, until } from './helpers.ts';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { HARNESS_PATH, HARNESS_SUBPROTOCOL, type DaemonState, type SessionRef } from '@openartifactsai/protocol';
import { readDaemon } from '../src/client.ts';
import { startDaemon, type Daemon } from '../src/daemon.ts';

let daemon: Daemon;
let state: DaemonState;
const browsed: string[] = [];
let browseAnswer = false;
const asked: Array<{ workspace: string; url: string }> = [];
let orcaAnswer: boolean | 'throw' = true;
const workspace = tempDir('open-artifacts-orca-ws-');
/** An agent whose app cannot show pages; its profile opens them in the browser. */
const agent: SessionRef = { harness: 'claude-code', session: 'orca-test', workspace };

before(async () => {
  const shellDir = tempDir('open-artifacts-shell-');
  writeFileSync(join(shellDir, 'index.html'), '<!doctype html><title>shell</title>');
  daemon = await startDaemon({
    port: 0,
    quiet: true,
    shellDir,
    homeDir: shellDir,
    browse: (url) => (browsed.push(url), browseAnswer),
    launchDesktop: null,
    openInOrca: async (ws, url) => {
      asked.push({ workspace: ws, url });
      if (orcaAnswer === 'throw') throw new Error('orca went away');
      return orcaAnswer;
    },
  });
  state = (await readDaemon())!;
});

after(() => daemon.close());

const create = async (title: string, caller: SessionRef = agent) =>
  (await daemon.tools.call('Artifact', { action: 'publish', type_url: 'open-artifacts://type/whiteboard', title, open: 'never' }, caller)) as Record<string, any>;
const open = async (url: string, caller: SessionRef = agent, extra: Record<string, unknown> = {}) =>
  (await daemon.tools.call('Artifact', { action: 'open', url, ...extra }, caller)) as Record<string, any>;

test('orca: the browser step did not open it: Orca shows it in the session\'s workspace, and the result says so', async () => {
  const made = await create('Orca board');
  const opened = await open(made.url, agent, { panel: 'share' });
  assert.equal(opened.opened, true);
  assert.equal(opened.opened_in, 'orca');
  assert.match(String(opened.view_url), /\/a\/art_.*\?panel=share$/);
  assert.equal(browsed.at(-1), opened.view_url, 'the browser was tried first');
  assert.deepEqual(asked.at(-1), { workspace, url: opened.view_url });
  assert.ok(readFileSync(join(TEST_HOME, 'logs', 'daemon.log'), 'utf8').includes(`open ${made.url}: shown in Orca`));
});

test('orca: when the browser opens the page, Orca is not asked', async () => {
  browseAnswer = true;
  try {
    const made = await create('Browser board');
    const count = asked.length;
    const opened = await open(made.url);
    assert.equal(opened.opened_in, 'browser');
    assert.equal(asked.length, count);
  } finally {
    browseAnswer = false;
  }
});

test('orca: OPEN_ARTIFACTS_BROWSER=orca sends agents\' pages to Orca even where the browser would open them', async () => {
  const before = process.env.OPEN_ARTIFACTS_BROWSER;
  browseAnswer = true;
  process.env.OPEN_ARTIFACTS_BROWSER = 'orca';
  try {
    const made = await create('Orca-first board');
    const count = browsed.length;
    const opened = await open(made.url);
    assert.equal(opened.opened_in, 'orca');
    assert.equal(browsed.length, count, 'the browser was not tried');
    assert.deepEqual(asked.at(-1), { workspace, url: opened.view_url });
  } finally {
    browseAnswer = false;
    if (before === undefined) delete process.env.OPEN_ARTIFACTS_BROWSER;
    else process.env.OPEN_ARTIFACTS_BROWSER = before;
  }
});

test('orca: when Orca does not show it either (or fails), the agent gets the link', async () => {
  const made = await create('Link board');
  for (const answer of [false, 'throw'] as const) {
    orcaAnswer = answer;
    const opened = await open(made.url);
    assert.equal(opened.opened, false, String(answer));
    assert.equal(opened.opened_in, undefined);
    assert.match(String(opened.next), /Give the person this link/);
  }
  orcaAnswer = true;
});

test('orca: an app that shows pages itself is never passed over; a caller with no browser step or no folder asks nothing', async () => {
  const ws = new WebSocket(`${state.url.replace(/^http/, 'ws')}${HARNESS_PATH}`, [HARNESS_SUBPROTOCOL]);
  await new Promise<void>((ok, fail) => {
    ws.addEventListener('open', () => ok(), { once: true });
    ws.addEventListener('error', () => fail(new Error('no connection')), { once: true });
  });
  const answers = new Map<number, unknown>();
  const opens: unknown[] = [];
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data));
    if (message.method && message.id !== undefined) {
      if (message.method === 'host.open') opens.push(message.params);
      ws.send(JSON.stringify({ jsonrpc: '2.0', id: message.id, result: message.method === 'host.open' ? { opened: true } : { ok: true } }));
    } else if (message.id !== undefined) answers.set(message.id, message);
  });
  let next = 1;
  const call = async (method: string, params: unknown) => {
    const id = next++;
    ws.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }));
    await until(() => answers.has(id), 5000);
    return answers.get(id) as { error?: unknown };
  };
  try {
    assert.equal((await call('hello', { harness: 'claude-code', token: state.token, caps: { open: { embed: 'frame', origins: ['app://host'] } } })).error, undefined);
    assert.equal((await call('session.attach', { session: 'orca-test', workspace })).error, undefined);
    const made = await create('Host board');
    const counts = { browsed: browsed.length, asked: asked.length };
    const shown = await open(made.url);
    assert.equal(shown.opened, true);
    assert.equal(shown.opened_in, undefined, 'shown in the agent\'s own app');
    assert.equal(opens.length, 1);
    assert.deepEqual({ browsed: browsed.length, asked: asked.length }, counts);
  } finally {
    ws.close();
    await until(() => ![...daemon.harnesses.connections].some((c) => c.harness === 'claude-code'), 5000);
  }

  const made = await create('Plain board');
  const count = asked.length;
  const plain = await open(made.url, { harness: 'cli', session: null, workspace });
  assert.equal(plain.opened, false);
  const noFolder = await open(made.url, { harness: 'claude-code', session: 'no-folder', workspace: null });
  assert.equal(noFolder.opened, false);
  assert.equal(asked.length, count);
});
