// The panel under Orca's own test runner: `orca plugin test plugins/orca` (needs Orca installed; not in `npm test`).
import { assert, mockHost, mount, test } from 'orca/testing';
import * as panel from '../panel/index';

const running = { daemon: { url: 'http://127.0.0.1:7766', version: '0.20.0' }, error: null, cli: true, connected: ['codex'], sessions: 1, waiting: 1 };
const stopped = { daemon: null, error: null, cli: true, connected: [], sessions: 0, waiting: 0 };
const deck = {
  id: 'a1',
  url: 'open-artifacts://artifact/a1',
  title: 'Launch deck',
  type: 'Slides',
  viewUrl: 'http://127.0.0.1:7766/a/a1',
  updatedAt: '2026-12-01T00:00:00Z',
  owner: { harness: 'Codex', status: 'idle', agent: 'codex' },
  waiting: 1,
  terminalId: 't1',
  canNudge: true,
};

test('lists the workspace artifacts, with the waiting ones marked', async () => {
  const host = mockHost({
    requests: {
      'oa.status': running,
      'oa.list': { daemon: true, workspace: { id: 'w1', name: 'site', path: '/w' }, artifacts: [deck] },
    },
  });
  const view = await mount(panel, { host });
  assert.ok(view.find({ label: 'Launch deck' }));
  assert.ok(view.find({ text: 'Messages waiting' }));
  assert.ok(view.find({ text: '1 waiting' }));
  assert.deepEqual(view.errors, []);
  await view.unmount();
});

test('opens a page in Orca, in the system browser, and asks an idle agent', async () => {
  const opened: unknown[] = [];
  const nudged: unknown[] = [];
  const host = mockHost({
    requests: {
      'oa.status': running,
      'oa.list': { daemon: true, workspace: null, artifacts: [deck] },
      'oa.open': (input: unknown) => (opened.push(input), { opened: true }),
      'oa.nudge': (input: unknown) => (nudged.push(input), { ok: true }),
    },
    results: { 'shell.openExternal': { opened: true } },
  });
  const view = await mount(panel, { host });
  await view.press({ role: 'button', text: 'Open in Orca' });
  assert.deepEqual(opened, [{ id: 'a1', where: 'orca' }]);
  await view.press({ label: 'Open in the system browser' });
  const calls = host.callsOf('shell.openExternal');
  assert.equal(calls.length, 1);
  assert.match(JSON.stringify(calls[0]), /http:\/\/127\.0\.0\.1:7766\/a\/a1/);
  await view.press({ role: 'button', text: 'Ask the agent' });
  assert.deepEqual(nudged, [{ terminalId: 't1' }]);
  assert.deepEqual(view.errors, []);
  await view.unmount();
});

test('no daemon: offers to start it, and how to install it', async () => {
  let started = 0;
  const host = mockHost({
    requests: {
      'oa.status': stopped,
      'oa.list': { daemon: false, workspace: null, artifacts: [] },
      'oa.start': () => (started++, running),
    },
  });
  const view = await mount(panel, { host });
  assert.ok(view.find({ text: 'npm i -g @openartifactsai/cli' }));
  await view.press({ role: 'button', text: 'Start Open Artifacts' });
  assert.equal(started, 1);
  assert.deepEqual(view.errors, []);
  await view.unmount();
});

test('a workspace on another computer: says so, and links to how to set it up', async () => {
  const host = mockHost({
    requests: {
      'oa.status': stopped,
      'oa.list': { daemon: false, workspace: { id: 'w9', name: 'server-repo', path: '/srv/work/repo' }, remote: { kind: 'runtime' }, artifacts: [] },
    },
    results: { 'shell.openExternal': { opened: true } },
  });
  const view = await mount(panel, { host });
  assert.ok(view.find({ text: /This workspace runs on another computer/ }));
  assert.ok(view.find({ text: /server-repo is on a paired Orca server/ }));
  assert.ok(view.find({ text: /come up here, in Orca’s browser/ }));
  assert.equal(view.find({ text: 'Start Open Artifacts' }), null);
  assert.equal(view.find({ text: 'npm i -g @openartifactsai/cli' }), null);
  await view.press({ role: 'button', text: 'How to set it up' });
  const calls = host.callsOf('shell.openExternal');
  assert.equal(calls.length, 1);
  assert.match(JSON.stringify(calls[0]), /plugins\/orca\/README\.md#remote-orca-servers-ssh-and-wsl/);
  assert.deepEqual(view.errors, []);
  assert.deepEqual(view.warnings, []);
  assert.deepEqual(view.refusals, []);
  await view.unmount();
});

test('an SSH workspace: no word about pages coming up here', async () => {
  const host = mockHost({
    requests: {
      'oa.status': running,
      'oa.list': { daemon: true, workspace: { id: 'w8', name: 'box-repo', path: '/srv/repo' }, remote: { kind: 'ssh' }, artifacts: [] },
    },
  });
  const view = await mount(panel, { host });
  assert.ok(view.find({ text: /box-repo is on an SSH host/ }));
  assert.equal(view.find({ text: /come up here/ }), null);
  assert.equal(view.find({ label: 'No artifacts here yet' }), null);
  assert.deepEqual(view.errors, []);
  await view.unmount();
});

test('the worker says the list changed: the panel reads it again', async () => {
  let lists = 0;
  const host = mockHost({
    requests: {
      'oa.status': running,
      'oa.list': () => (lists++, { daemon: true, workspace: null, artifacts: lists > 1 ? [deck] : [] }),
    },
  });
  const view = await mount(panel, { host });
  assert.ok(view.find({ label: 'No artifacts here yet' }));
  await view.post('oa.changed', {});
  await view.settled();
  assert.ok(view.find({ label: 'Launch deck' }));
  await view.unmount();
});

// 2026-12-07 (issue #133): the panel read the list only when it opened, was refreshed or the artifacts changed, so it
// kept showing the workspace it opened on after another came to the front.
test('another workspace comes to the front: the panel reads it again', async () => {
  let remote = false;
  const host = mockHost({
    requests: {
      'oa.status': running,
      'oa.list': () =>
        remote
          ? { daemon: true, workspace: { id: 'repo-1::/srv/work/main', name: 'main', path: null }, remote: { kind: 'runtime' }, artifacts: [] }
          : { daemon: true, workspace: { id: 'w1', name: 'main', path: '/Users/me/main' }, artifacts: [deck] },
    },
  });
  const view = await mount(panel, { host });
  assert.ok(view.find({ label: 'Launch deck' }));
  remote = true;
  await view.emit('workspace.changed', { context: { branch: 'main', displayName: 'main', terminals: [] } });
  await view.settled();
  assert.ok(view.find({ text: /main is on a paired Orca server/ }));
  assert.equal(view.find({ label: 'Launch deck' }), null);
  assert.deepEqual(view.errors, []);
  assert.deepEqual(view.refusals, []);
  await view.unmount();
});
