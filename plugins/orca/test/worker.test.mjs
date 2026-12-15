/**
 * The Orca plugin's worker (src/worker.mjs) against a fake Orca and the kit's fake daemon: it attaches the agents of
 * local workspaces under their own harness, answers page messages `held` and types its one line only into an idle
 * agent's terminal once the message has landed, never into one that waits on the person; it opens pages through
 * Orca's command line and answers the panel.
 */
import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { createHarness, readDaemon } from '@openartifactsai/harness-kit';
import { startFakeDaemon } from '@openartifactsai/harness-kit/testing';
import { DEFAULT_WAKE_LINE } from '../src/agents.mjs';
import { createWorker } from '../src/worker.mjs';

/** An Orca `activate` object that records what the worker does. */
function fakeOrca({ workspaces = [], agents = {}, settings = {}, context = null, listFails = false, truncated = false } = {}) {
  const state = { workspaces, agents, settings, context, listFails, truncated, accepted: true };
  const handlers = {};
  const events = {};
  const commands = {};
  const sent = [];
  const status = [];
  const notes = [];
  const posts = [];
  const logs = [];
  const calls = [];
  const orca = {
    log: (line) => logs.push(line),
    host: {
      has: () => true,
      async call(method, params) {
        calls.push([method, params]);
        switch (method) {
          case 'settings.get':
            return { settings: state.settings };
          case 'workspace.list':
            if (state.listFails) throw Object.assign(new Error('workspace.list is not available'), { code: 'unavailable' });
            return { workspaces: state.workspaces, truncated: state.truncated };
          case 'agents.list':
            return { agents: state.agents[params.workspaceId] ?? [] };
          case 'terminal.sendText':
            sent.push(params);
            return { accepted: state.accepted };
          case 'statusBar.update':
            status.push(params);
            return { ok: true };
          case 'notifications.show':
            notes.push(params);
            return {};
          case 'workspace.readContext':
            return state.context;
          default:
            throw Object.assign(new Error(`unknown method ${method}`), { code: 'unknown_method' });
        }
      },
    },
    events: {
      on(event, handler) {
        events[event] = handler;
        return { dispose: () => delete events[event] };
      },
    },
    commands: {
      register(id, fn) {
        commands[id] = fn;
        return { dispose: () => delete commands[id] };
      },
    },
    panels: {
      handle: (name, fn) => (handlers[name] = fn),
      post: (event, payload) => posts.push([event, payload]),
    },
  };
  return {
    orca,
    state,
    sent,
    status,
    notes,
    posts,
    logs,
    calls,
    emit: (event, payload) => events[event]?.(payload),
    request: (name, input) => handlers[name](input, { panel: 'p1', signal: new AbortController().signal }),
    command: (id) => commands[id]({}, { signal: new AbortController().signal }),
  };
}

const ws = (id, path, extra = {}) => ({ id, kind: 'worktree', name: id, path, branch: 'main', hostId: 'local', ...extra });
const agent = (agentKind, sessionId, terminalId, state = 'done', title = `${agentKind} ${terminalId}`) => ({ terminalId, title, agent: agentKind, state, stateStartedAt: 0, sessionId });

async function until(check, ms = 3000) {
  const deadline = Date.now() + ms;
  for (;;) {
    if (await check()) return;
    if (Date.now() > deadline) throw new Error('timed out waiting');
    await new Promise((done) => setTimeout(done, 10));
  }
}
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

const FAST = { syncMs: 60_000, landMs: 150, settleMs: 30, overdueMs: 60_000, tickMs: 60_000, settingsMs: 0, refreshMs: 10, changedMs: 10 };

const stops = [];
afterEach(async () => {
  for (const stop of stops.splice(0).reverse()) await stop();
});

/** A fake daemon, a fake Orca and a worker that uses both. */
async function setUp(orcaOptions = {}, { daemon = {}, runCli = null, api, timing = {} } = {}) {
  const fake = await startFakeDaemon(daemon);
  stops.push(() => fake.close());
  const o = fakeOrca(orcaOptions);
  const worker = createWorker(o.orca, {
    createHarness,
    readDaemon,
    ensureDaemon: async () => readDaemon(fake.home),
    api: api ?? (async () => ({ artifacts: [] })),
    runCli,
    home: fake.home,
    reconnect: { minMs: 20, maxMs: 50 },
    timing: { ...FAST, ...timing },
  });
  worker.activate();
  stops.push(() => worker.deactivate());
  return { fake, o, worker };
}

describe('sessions', () => {
  it('attaches the agents of local workspaces under their own harness, with their status', async () => {
    const { fake, worker } = await setUp({
      workspaces: [ws('w1', '/repo/one'), ws('w2', '/repo/two', { hostId: 'ssh:box' }), ws('w3', '//wsl.localhost/Ubuntu/repo'), ws('w4', '/repo/four', { status: { state: 'inactive', terminalCount: 0 } })],
      agents: {
        w1: [agent('codex', 'thread-1', 't1', 'working'), agent('pi', 'pi-1', 't2'), agent('gemini', 'gm-1', 't3'), agent('codex', null, 't4'), agent('opencode', 'ses_1', 't8')],
        w2: [agent('codex', 'remote-1', 't5')],
        w3: [agent('codex', 'wsl-1', 't6')],
        w4: [agent('codex', 'never', 't7')],
      },
    });
    await until(() => fake.sessions.has('codex:thread-1'));
    const attached = fake.sessions.get('codex:thread-1');
    assert.equal(attached.workspace, '/repo/one');
    assert.equal(attached.status, 'running');
    assert.deepEqual([...worker.entries().keys()], ['codex:thread-1'], 'pi and opencode have their own adapters, gemini is not taken by default, remote and WSL agents are not this daemon');
  });

  it('follows agent.status.changed: the status goes to the daemon, a closed terminal is detached', async () => {
    const attachReply = Promise.withResolvers();
    const { fake, o, worker } = await setUp(
      { workspaces: [ws('w1', '/repo/one')], agents: { w1: [agent('codex', 'thread-1', 't1', 'working')] } },
      {
        daemon: {
          handle(method, params) {
            if (method === 'session.attach' && params.session === 'thread-1') return attachReply.promise;
          },
        },
      },
    );
    const attach = await fake.waitFor('session.attach');
    assert.equal(attach.params.status, 'running');
    const key = 'codex:thread-1';
    fake.sessions.set(key, attach.params);
    o.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'tab:leaf', terminalId: 't1', state: 'done', receivedAt: 1, sessionId: 'thread-1' });
    attachReply.resolve({ key, inbox: [] });
    const call = await fake.waitFor('session.status');
    assert.equal(call.params.status, 'idle');

    // A new session in the same terminal (the agent started over): the workspace is read again.
    o.state.agents.w1 = [agent('codex', 'thread-2', 't1', 'done')];
    o.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'tab:leaf', terminalId: 't1', state: 'done', receivedAt: 2, sessionId: 'thread-2' });
    await until(() => fake.sessions.has('codex:thread-2') && !fake.sessions.has('codex:thread-1'));

    o.state.agents.w1 = [];
    await worker.sync();
    await until(() => fake.sessions.size === 0);
  });

  it('the agents setting picks the agents; otherAgents attaches the rest as orca, by pane key', async () => {
    const { fake, o, worker } = await setUp({
      workspaces: [ws('w1', '/repo/one')],
      agents: { w1: [agent('codex', 'thread-1', 't1'), agent('gemini', 'gm-1', 't3'), agent('opencode', 'ses_1', 't8')] },
      settings: { agents: 'claude', otherAgents: true },
    });
    await worker.sync();
    assert.equal(worker.entries().size, 0, 'codex is not in the list; gemini has no pane key yet');
    o.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'tab-8:leaf-8', terminalId: 't8', state: 'done', receivedAt: 1 });
    o.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'tab-3:leaf-3', terminalId: 't3', state: 'done', receivedAt: 2 });
    await until(() => fake.sessions.has('orca:tab-3:leaf-3'));
    await worker.sync();
    assert.deepEqual([...worker.entries().keys()], ['orca:tab-3:leaf-3'], 'opencode has its own adapter, even with other agents on');
  });
});

describe('wakes', () => {
  it('held, then the fixed line once the message landed, only while the agent is idle', async () => {
    const { fake, o, worker } = await setUp({ workspaces: [ws('w1', '/repo/one')], agents: { w1: [agent('codex', 'thread-1', 't1', 'done')] } });
    await until(() => fake.sessions.has('codex:thread-1'));
    const answer = await fake.wake({ session: 'thread-1', workspace: '/repo/one', artifact: 'open-artifacts://artifact/a1', artifactId: 'a1', text: 'Make the title bigger\nand bolder' });
    assert.equal(answer.status, 'held');
    assert.equal(o.sent.length, 0, 'nothing is typed before the message is in the inbox');
    fake.emit({ type: 'wake/state', artifactId: 'a1', via: 'inbox' });
    await until(() => o.sent.length === 1);
    assert.deepEqual(o.sent[0], { terminalId: 't1', text: DEFAULT_WAKE_LINE, enter: true });
    assert.ok(!o.sent[0].text.includes('title'), 'the message text is never typed');

    // The hook took it: nothing waits, and going idle again types nothing.
    fake.emit({ type: 'wake/state', artifactId: 'a1', via: 'taken' });
    await until(() => worker.pending().size === 0);
    o.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'k', terminalId: 't1', state: 'working', receivedAt: 2, sessionId: 'thread-1' });
    o.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'k', terminalId: 't1', state: 'done', receivedAt: 3, sessionId: 'thread-1' });
    await pause(100);
    assert.equal(o.sent.length, 1);
  });

  it('never types while the agent waits on the person; types once it is idle', async () => {
    const { fake, o, worker } = await setUp({ workspaces: [ws('w1', '/repo/one')], agents: { w1: [agent('cursor', 'c-1', 't1', 'blocked')] } });
    await until(() => fake.sessions.has('cursor:c-1'));
    assert.equal((await fake.wake({ session: 'c-1', artifactId: 'a1', text: 'x' })).status, 'held');
    await pause(250);
    assert.equal(o.sent.length, 0, 'blocked: the line could answer a permission prompt');
    assert.equal((await o.request('oa.nudge', { terminalId: 't1' })).reason, 'blocked', 'not even when asked');
    await until(() => o.status.some((item) => item.visible === true), 1000);

    o.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'k', terminalId: 't1', state: 'waiting', receivedAt: 2, sessionId: 'c-1' });
    await pause(80);
    assert.equal(o.sent.length, 0);
    o.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'k', terminalId: 't1', state: 'done', receivedAt: 3, sessionId: 'c-1' });
    await until(() => o.sent.length === 1);
    assert.equal(o.sent[0].terminalId, 't1');
    assert.ok(worker.pending().has('a1'), 'it waits until the daemon says the session took it');
  });

  it('Claude Code sessions are held but get no line: their own plugin wakes them', async () => {
    const { fake, o } = await setUp({ workspaces: [ws('w1', '/repo/one')], agents: { w1: [agent('claude', 'cc-1', 't1', 'done')] } });
    await until(() => fake.sessions.has('claude-code:cc-1'));
    assert.equal((await fake.wake({ session: 'cc-1', artifactId: 'a1', text: 'x' })).status, 'held');
    fake.emit({ type: 'wake/state', artifactId: 'a1', via: 'inbox' });
    await pause(250);
    assert.equal(o.sent.length, 0);
    // The person can still ask for it.
    assert.deepEqual(await o.command('nudgeWaiting'), { typed: 1 });
    assert.equal(o.sent[0].text, DEFAULT_WAKE_LINE);
  });

  it('an orca agent is told the tool call that reads the messages', async () => {
    const { fake, o } = await setUp({ workspaces: [ws('w1', '/repo/one')], agents: { w1: [agent('gemini', 'gm-1', 't3', 'done')] }, settings: { otherAgents: true } });
    o.emit('agent.status.changed', { workspaceId: 'w1', paneKey: 'tab:leaf', terminalId: 't3', state: 'done', receivedAt: 1 });
    await until(() => fake.sessions.has('orca:tab:leaf'));
    assert.equal((await fake.wake({ session: 'tab:leaf', artifactId: 'abc123', text: 'x' })).status, 'held');
    await until(() => o.sent.length === 1);
    assert.match(o.sent[0].text, /ArtifactComments \{action: "read", url: "open-artifacts:\/\/artifact\/abc123"\}/);
  });

  it('a daemon without wake.held: the kit answers failed; a session with a nudge gets no line', async () => {
    const { fake, o } = await setUp({ workspaces: [ws('w1', '/repo/one')], agents: { w1: [agent('codex', 'thread-1', 't1', 'done')] } }, { daemon: { features: [] } });
    await until(() => fake.sessions.has('codex:thread-1'));
    assert.equal((await fake.wake({ session: 'thread-1', artifactId: 'a1', text: 'x' })).status, 'failed');
    await pause(250);
    assert.equal(o.sent.length, 0, 'the daemon runs codex queue itself');
  });

  it('a session the worker does not know, or waking turned off: failed, as without the plugin', async () => {
    const { fake, o } = await setUp({ workspaces: [ws('w1', '/repo/one')], agents: { w1: [agent('codex', 'thread-1', 't1', 'done')] } });
    await until(() => fake.sessions.has('codex:thread-1'));
    assert.equal((await fake.wake({ session: 'someone-else', artifactId: 'a1', text: 'x' })).status, 'failed');
    o.state.settings = { wakeIdleAgents: false };
    assert.equal((await fake.wake({ session: 'thread-1', artifactId: 'a2', text: 'x' })).status, 'failed');
    await pause(200);
    assert.equal(o.sent.length, 0);
  });

  it('a long wait is said once, in a notification and the status bar', async () => {
    const { fake, o, worker } = await setUp({ workspaces: [ws('w1', '/repo/one')], agents: { w1: [agent('codex', 'thread-1', 't1', 'working')] } }, { timing: { overdueMs: 50 } });
    await until(() => fake.sessions.has('codex:thread-1'));
    await fake.wake({ session: 'thread-1', artifactId: 'a1', text: 'x' });
    await pause(80);
    await worker.tick();
    await worker.tick();
    assert.equal(o.notes.length, 1);
    assert.equal(o.status.at(-1).visible, true);
    fake.emit({ type: 'wake/state', artifactId: 'a1', via: 'taken' });
    await until(() => o.status.at(-1).visible === false);
  });

  it('a wake line that is not one short line falls back to the default', async () => {
    const { fake, o } = await setUp({ workspaces: [ws('w1', '/repo/one')], agents: { w1: [agent('codex', 'thread-1', 't1', 'done')] }, settings: { wakeLine: 'line one\nline two' } });
    await until(() => fake.sessions.has('codex:thread-1'));
    await fake.wake({ session: 'thread-1', artifactId: 'a1', text: 'x' });
    await until(() => o.sent.length === 1);
    assert.equal(o.sent[0].text, DEFAULT_WAKE_LINE);
  });
});

describe('pages and the panel', () => {
  it('host.open opens the page in the session workspace, through tab create', async () => {
    const runs = [];
    const runCli = async (args) => {
      runs.push(args);
      if (args[1] === 'list') return { ok: true, result: { tabs: [] } };
      return { ok: true, result: { browserPageId: 'page-1' } };
    };
    const { fake } = await setUp({ workspaces: [ws('w1', '/repo/one')], agents: { w1: [agent('codex', 'thread-1', 't1')] } }, { runCli });
    await until(() => fake.sessions.has('codex:thread-1'));
    assert.ok(fake.hellos.at(-1).caps.open, 'it shows pages');
    const answer = await fake.open({ session: 'thread-1', url: 'open-artifacts://artifact/a1', view_url: 'http://127.0.0.1:7777/a/a1' });
    assert.equal(answer.opened, true);
    assert.deepEqual(runs.at(-1), ['tab', 'create', '--url', 'http://127.0.0.1:7777/a/a1', '--worktree', 'path:/repo/one', '--json', '--focus']);
  });

  it('host.open switches to a tab that shows the artifact already; openInOrca off leaves it to the daemon', async () => {
    const runs = [];
    const runCli = async (args) => {
      runs.push(args);
      if (args[1] === 'list') return { ok: true, result: { tabs: [{ browserPageId: 'page-9', url: 'http://127.0.0.1:7777/a/a1?x=1', index: 0, title: 'A', active: false }] } };
      return { ok: true, result: { switched: 0, browserPageId: 'page-9' } };
    };
    const { fake, o } = await setUp({ workspaces: [ws('w1', '/repo/one')], agents: { w1: [agent('codex', 'thread-1', 't1')] } }, { runCli });
    await until(() => fake.sessions.has('codex:thread-1'));
    assert.equal((await fake.open({ session: 'thread-1', url: 'open-artifacts://artifact/a1', view_url: 'http://127.0.0.1:7777/a/a1' })).opened, true);
    assert.deepEqual(runs.at(-1).slice(0, 4), ['tab', 'switch', '--page', 'page-9']);
    o.state.settings = { openInOrca: false };
    const count = runs.length;
    assert.equal((await fake.open({ session: 'thread-1', url: 'open-artifacts://artifact/a1', view_url: 'http://127.0.0.1:7777/a/a1' })).opened, false);
    assert.equal(runs.length, count);
  });

  it('without the command line it does not claim to show pages', async () => {
    const { fake } = await setUp({ workspaces: [ws('w1', '/repo/one')], agents: { w1: [agent('codex', 'thread-1', 't1')] } });
    await until(() => fake.sessions.has('codex:thread-1'));
    assert.equal(fake.hellos.at(-1).caps.open, undefined);
  });

  it('oa.list gives the focused workspace artifacts, newest first, with what waits', async () => {
    const artifacts = [
      { id: 'a1', url: 'open-artifacts://artifact/a1', title: 'Deck', type: 'slides', typeTitle: 'Slides', root: '/repo/one/deck', view_url: 'http://x/a/a1', updatedAt: '2026-01-01T00:00:00Z', owner: { harness: 'codex', session: 'thread-1', workspace: '/repo/one', status: 'idle', live: true } },
      { id: 'a2', url: 'open-artifacts://artifact/a2', title: 'Board', type: 'whiteboard', root: '/elsewhere/board', view_url: 'http://x/a/a2', updatedAt: '2026-02-01T00:00:00Z', owner: null },
      { id: 'a3', url: 'open-artifacts://artifact/a3', title: 'Doc', type: 'doc', root: '/repo/one-more/doc', view_url: 'http://x/a/a3', updatedAt: '2026-03-01T00:00:00Z', owner: null },
      { id: 'a4', url: 'open-artifacts://artifact/a4', title: 'Old', type: 'doc', root: '/repo/one/old', view_url: 'http://x/a/a4', updatedAt: '2026-04-01T00:00:00Z', owner: null, trashedAt: '2026-04-02T00:00:00Z' },
    ];
    const { fake, o } = await setUp(
      { workspaces: [ws('w1', '/repo/one')], agents: { w1: [agent('codex', 'thread-1', 't1', 'working')] }, context: { workspaceId: 'w1', branch: 'main', displayName: 'w1', terminals: [] } },
      { api: async (_state, name) => (name === 'artifacts' ? { artifacts } : null) },
    );
    await until(() => fake.sessions.has('codex:thread-1'));
    await fake.wake({ session: 'thread-1', artifactId: 'a1', text: 'x' });
    const answer = await o.request('oa.list', {});
    assert.equal(answer.workspace.path, '/repo/one');
    assert.equal(answer.remote, undefined, 'a local workspace is listed as before');
    assert.deepEqual(
      answer.artifacts.map((a) => [a.id, a.type, a.waiting, a.terminalId]),
      [['a1', 'Slides', 1, 't1']],
    );
    const status = await o.request('oa.status', {});
    assert.equal(status.daemon.url, fake.url);
    assert.deepEqual(status.connected, ['codex']);
  });

  it('oa.list for a workspace on another computer: remote, and no artifacts from this daemon', async () => {
    const asked = [];
    const artifacts = [{ id: 'a1', url: 'open-artifacts://artifact/a1', title: 'Deck', type: 'slides', root: '/srv/work/repo/deck', view_url: 'http://x/a/a1', updatedAt: '2026-01-01T00:00:00Z', owner: null }];
    const { fake, o } = await setUp(
      {
        workspaces: [ws('w1', '/repo/one'), ws('srv', '/srv/work/repo', { hostId: 'runtime:srv' }), ws('box', '/srv/repo', { hostId: 'ssh:x' }), ws('wsl', '\\\\wsl.localhost\\Ubuntu\\repo', { hostId: 'local' })],
        agents: { w1: [agent('codex', 'thread-1', 't1')], srv: [agent('codex', 'remote-1', 't2')] },
        context: { workspaceId: 'srv', branch: 'main', displayName: 'srv', terminals: [] },
      },
      { api: async (_state, name) => (asked.push(name), name === 'artifacts' ? { artifacts } : null) },
    );
    await until(() => fake.sessions.has('codex:thread-1'));
    assert.deepEqual(await o.request('oa.list', {}), {
      daemon: true,
      workspace: { id: 'srv', name: 'srv', path: '/srv/work/repo' },
      remote: { kind: 'runtime' },
      artifacts: [],
    });
    assert.equal((await o.request('oa.list', { workspaceId: 'box' })).remote.kind, 'ssh');
    assert.equal((await o.request('oa.list', { workspaceId: 'wsl' })).remote.kind, 'wsl');
    assert.deepEqual(asked, [], 'this computer\'s daemon is not asked for its artifacts');
    assert.ok(!fake.sessions.has('codex:remote-1'), 'the server\'s agents are not attached here');

    // The same workspace by its name and branch, when the context gives no id.
    o.state.context = { branch: 'main', displayName: 'box', terminals: [] };
    assert.equal((await o.request('oa.list', {})).remote.kind, 'ssh');

    // A local one is listed as before.
    const local = await o.request('oa.list', { workspaceId: 'w1' });
    assert.equal(local.remote, undefined);
    assert.equal(local.workspace.path, '/repo/one');
    assert.deepEqual(asked, ['artifacts']);
  });
  // 2026-12-07 (issue #133): a workspace on a paired Orca server is not in Orca's workspace.list on the desktop, and
  // readContext gives the server's own id; the panel matched it by name and branch to a local one, or to none.
  it('oa.list: a focused workspace Orca does not list is on a paired server, even with a local twin of its name', async () => {
    const asked = [];
    const artifacts = [{ id: 'a1', url: 'open-artifacts://artifact/a1', title: 'Mac deck', type: 'slides', root: '/Users/me/main/deck', view_url: 'http://x/a/a1', updatedAt: '2026-01-01T00:00:00Z', owner: null }];
    const { o } = await setUp(
      {
        workspaces: [ws('identity:wt2:local:1', '/Users/me/main', { name: 'main' }), ws('folder:2', '/Users/me/notes', { name: 'notes', hostId: null, branch: null })],
        context: { workspaceId: 'repo-1::/srv/work/main', branch: 'main', displayName: 'main', terminals: [] },
      },
      { api: async (_state, name) => (asked.push(name), name === 'artifacts' ? { artifacts } : null) },
    );
    assert.deepEqual(await o.request('oa.list', {}), {
      daemon: true,
      workspace: { id: 'repo-1::/srv/work/main', name: 'main', path: null },
      remote: { kind: 'runtime' },
      artifacts: [],
    });
    o.state.context = { workspaceId: 'repo-1::/srv/work/kelpfish', branch: 'feature', displayName: 'kelpfish', terminals: [] };
    assert.deepEqual((await o.request('oa.list', {})).remote, { kind: 'runtime' });
    assert.deepEqual(asked, [], 'this computer\'s daemon is not asked for its artifacts');

    // The local one of the same name is listed as before.
    o.state.context = { workspaceId: 'identity:wt2:local:1', branch: 'main', displayName: 'main', terminals: [] };
    const local = await o.request('oa.list', {});
    assert.equal(local.remote, undefined);
    assert.deepEqual(local.artifacts.map((a) => a.title), ['Mac deck']);
  });

  it('oa.list: a workspace made since the last read is read again and listed here; a list cut short decides nothing', async () => {
    const artifacts = [{ id: 'a1', url: 'open-artifacts://artifact/a1', title: 'New deck', type: 'slides', root: '/repo/new/deck', view_url: 'http://x/a/a1', updatedAt: '2026-01-01T00:00:00Z', owner: null }];
    const { o } = await setUp({ workspaces: [ws('w1', '/repo/one')], context: { workspaceId: 'w1', branch: 'main', displayName: 'w1', terminals: [] } }, { api: async (_state, name) => (name === 'artifacts' ? { artifacts } : null) });
    assert.equal((await o.request('oa.list', {})).workspace.id, 'w1');
    o.state.workspaces = [...o.state.workspaces, ws('w2', '/repo/new')];
    o.state.context = { workspaceId: 'w2', branch: 'main', displayName: 'w2', terminals: [] };
    const fresh = await o.request('oa.list', {});
    assert.equal(fresh.remote, undefined);
    assert.equal(fresh.workspace.path, '/repo/new');
    assert.deepEqual(fresh.artifacts.map((a) => a.title), ['New deck']);

    o.state.truncated = true;
    o.state.context = { workspaceId: 'repo-1::/srv/work/far', branch: 'main', displayName: 'far', terminals: [] };
    const unsure = await o.request('oa.list', {});
    assert.equal(unsure.remote, undefined, 'not said to be elsewhere');
    assert.equal(unsure.workspace, null, 'every artifact, as for no workspace');
  });
});

describe('the panel without a daemon', () => {
  /** A worker with no daemon running and none to start. */
  function bare(orcaOptions) {
    const o = fakeOrca(orcaOptions);
    const worker = createWorker(o.orca, {
      createHarness: async () => {
        throw new Error('no runtime');
      },
      readDaemon: async () => null,
      ensureDaemon: async () => {
        throw new Error('no runtime');
      },
      api: async () => {
        throw new Error('no daemon');
      },
      runCli: null,
      timing: FAST,
    });
    worker.activate();
    stops.push(() => worker.deactivate());
    return { o, worker };
  }

  it('a workspace on a paired server is remote, with this computer\'s daemon not running', async () => {
    const { o } = bare({
      workspaces: [ws('srv', '/srv/work/repo', { hostId: 'runtime:srv' })],
      context: { workspaceId: 'srv', branch: 'main', displayName: 'srv', terminals: [] },
    });
    assert.deepEqual(await o.request('oa.list', {}), {
      daemon: false,
      workspace: { id: 'srv', name: 'srv', path: '/srv/work/repo' },
      remote: { kind: 'runtime' },
      artifacts: [],
    });
  });

  it('a local workspace, or one Orca cannot list, is not running as before', async () => {
    const { o } = bare({ workspaces: [ws('w1', '/repo/one')], context: { workspaceId: 'w1', branch: 'main', displayName: 'w1', terminals: [] } });
    assert.deepEqual(await o.request('oa.list', {}), { daemon: false, workspace: null, artifacts: [] });
    const failing = bare({ listFails: true, context: { workspaceId: 'w1', branch: 'main', displayName: 'w1', terminals: [] } });
    assert.deepEqual(await failing.o.request('oa.list', {}), { daemon: false, workspace: null, artifacts: [] });
    assert.ok(failing.o.logs.some((line) => line.includes('workspace.list')));
  });
});
