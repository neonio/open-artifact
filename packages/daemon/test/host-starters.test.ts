/**
 * New sessions in an app that hosts several agents (`host-starters.ts`): Paseo and Orca. What their command lines
 * print is read into the agents and models the person picks from, a start runs the right command with the model and
 * effort picked, and `GET harnesses`, `harnesses.models` and `artifacts.start` offer and run them for the person.
 */

import { tempDir } from './helpers.ts';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { ArtifactView, DaemonState, HarnessesResponse, SessionModelsResult, StartSessionResult } from '@openartifactsai/protocol';
import { readDaemon } from '../src/client.ts';
import { startDaemon, type Daemon } from '../src/daemon.ts';
import { HostStarters, hostProgram, hostStarterOf, orcaAgents, orcaModels, paseoAgents, paseoModels, type HostRun, type HostRunResult } from '../src/host-starters.ts';

// What the hosts print, as captured from Paseo 0.18 and Orca 1.4 (trimmed).
const PASEO_STATUS = { localDaemon: 'running', listen: '127.0.0.1:6767' };
const PASEO_PROVIDERS = [
  { provider: 'claude', label: 'Claude', status: 'available', enabled: 'Enabled', defaultMode: 'default', modes: 'default, plan' },
  { provider: 'codex', label: 'Codex', status: 'unavailable', enabled: 'Enabled' },
  { provider: 'pi', label: 'Pi', status: 'loading', enabled: 'Enabled' },
  { provider: 'omp', label: 'Oh My Pi', status: 'available', enabled: 'Disabled' },
];
const PASEO_MODELS = [
  { model: 'Opus 5.5', id: 'claude-opus-5-5', description: 'Opus 5.5 · Latest release', thinkingOptionIds: ['low', 'medium', 'high'], defaultThinkingOptionId: 'medium', thinkingOptions: 'low, medium, high' },
  { model: 'Haiku 5.5', id: 'claude-haiku-5-5', thinkingOptionIds: [], defaultThinkingOptionId: null },
  { model: 'Bad', id: '--danger' },
];
const ORCA_INSTALLED = { id: 'x', ok: true, result: { agents: [{ id: 'claude', name: 'Claude', default: false }, { id: 'cursor', name: 'Cursor', default: true }] } };
const ORCA_MODELS = {
  ok: true,
  result: {
    agent: 'cursor',
    origin: 'probe',
    models: [
      { id: 'default', label: 'Auto', isDefault: true, efforts: [] },
      { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', isDefault: false, efforts: [{ value: 'low', label: 'Low' }, { value: 'high', label: 'High' }], defaultEffort: 'high' },
    ],
  },
};

const ok = (value: unknown): HostRunResult => ({ ok: true, stdout: JSON.stringify(value, null, 2) });
const failed = (value: unknown): HostRunResult => ({ ok: false, stdout: JSON.stringify(value), stderr: '', message: 'Command failed' });

/** A stand-in for both command lines: answers by the arguments, and records each run. */
function fakeHosts(over: Partial<Record<string, (args: string[]) => HostRunResult>> = {}): { run: HostRun; runs: Array<{ command: string; args: string[]; cwd?: string }> } {
  const runs: Array<{ command: string; args: string[]; cwd?: string }> = [];
  const run: HostRun = async (command, args, { cwd }) => {
    runs.push({ command, args, ...(cwd ? { cwd } : {}) });
    const key = `${command} ${args.slice(0, 2).join(' ')}`;
    const own = over[key];
    if (own) return own(args);
    if (key === 'paseo daemon status') return ok(PASEO_STATUS);
    if (key === 'paseo provider ls') return ok(PASEO_PROVIDERS);
    if (key === 'paseo provider models') return ok(PASEO_MODELS);
    if (key === 'paseo run --no-wait') return ok({ agentId: 'agent-1', status: 'running', provider: 'claude' });
    if (key === 'orca agent installed') return ok(ORCA_INSTALLED);
    if (key === 'orca agent models') return ok(ORCA_MODELS);
    if (key === 'orca agent launch') return ok({ ok: true, result: { outcome: { kind: 'chat' } } });
    if (key === 'orca repo add') return ok({ ok: true, result: { repo: { id: 'r1' } } });
    return failed({ ok: false, error: { code: 'unknown', message: `no ${key}` } });
  };
  return { run, runs };
}

const programs = (host: string): string => host;

test('host:<host>:<agent> names an agent of Paseo or Orca, nothing else', () => {
  assert.deepEqual(hostStarterOf('host:paseo:claude'), { host: 'paseo', agent: 'claude' });
  assert.deepEqual(hostStarterOf('host:orca:claude-agent-teams'), { host: 'orca', agent: 'claude-agent-teams' });
  for (const id of ['host:other:claude', 'host:paseo:', 'host:paseo:-x', 'profile:paseo', 'paseo:claude', 'host:paseo']) assert.equal(hostStarterOf(id), null, id);
});

test('the command line is the env variable\'s, or off, else found on PATH or where the app installs it', () => {
  const none = (): boolean => false;
  assert.equal(hostProgram('paseo', { env: { OPEN_ARTIFACTS_PASEO: 'off', PATH: '/bin' }, exists: () => true }), null);
  assert.equal(hostProgram('orca', { env: { OPEN_ARTIFACTS_ORCA: '/opt/orca' }, exists: none }), '/opt/orca');
  assert.equal(hostProgram('paseo', { env: { PATH: '/a:/b' }, platform: 'linux', home: '/h', exists: (p) => p === '/b/paseo' }), '/b/paseo');
  assert.equal(hostProgram('orca', { env: { PATH: '' }, platform: 'darwin', home: '/h', exists: (p) => p === '/Applications/Orca.app/Contents/Resources/bin/orca' }), '/Applications/Orca.app/Contents/Resources/bin/orca');
  assert.equal(hostProgram('paseo', { env: { PATH: '' }, platform: 'linux', home: '/h', exists: (p) => p === '/h/.local/bin/paseo' }), '/h/.local/bin/paseo');
  assert.equal(hostProgram('paseo', { env: { PATH: '' }, platform: 'linux', home: '/h', exists: none }), null);
});

test('Orca on Linux: orca-ide first (PATH, then where its packages put it), then orca, never /usr/bin/orca (the screen reader)', () => {
  const linux = (PATH: string, here: string[], env: NodeJS.ProcessEnv = {}) => hostProgram('orca', { env: { PATH, ...env }, platform: 'linux', home: '/h', exists: (p) => here.includes(p) });
  const all = ['/shim/orca', '/usr/bin/orca', '/bin/orca', '/h/.local/bin/orca', '/usr/local/bin/orca', '/h/.local/bin/orca-ide', '/usr/bin/orca-ide', '/opt/orca-server/bin/orca-ide', '/srv/bin/orca-ide'];
  assert.equal(linux('/shim:/srv/bin:/usr/bin:/bin', all), '/srv/bin/orca-ide');
  assert.equal(linux('/shim:/usr/bin:/bin', all), '/usr/bin/orca-ide', 'the .deb and .rpm');
  assert.equal(linux('/shim:/bin', all.filter((p) => p !== '/usr/bin/orca-ide')), '/h/.local/bin/orca-ide', 'the AppImage');
  assert.equal(linux('/shim:/bin', ['/shim/orca', '/opt/orca-server/bin/orca-ide']), '/opt/orca-server/bin/orca-ide', 'the server-only tarball');
  // No orca-ide: an `orca` on PATH (Orca's terminals have one), then where `orca serve` writes one.
  assert.equal(linux('/usr/bin:/bin:/shim', ['/usr/bin/orca', '/bin/orca', '/shim/orca', '/h/.local/bin/orca']), '/shim/orca');
  assert.equal(linux('/usr/bin:/bin', ['/usr/bin/orca', '/bin/orca', '/h/.local/bin/orca', '/usr/local/bin/orca']), '/h/.local/bin/orca');
  assert.equal(linux('/usr/bin:/bin', ['/usr/bin/orca', '/bin/orca', '/usr/local/bin/orca']), '/usr/local/bin/orca');
  assert.equal(linux('/usr/bin/:/bin', ['/usr/bin/orca', '/bin/orca']), null, 'GNOME\'s screen reader is never run');
  // The person's own choice is theirs.
  assert.equal(linux('/usr/bin', ['/usr/bin/orca'], { OPEN_ARTIFACTS_ORCA: '/usr/bin/orca' }), '/usr/bin/orca');
  assert.equal(linux('/usr/bin', all, { OPEN_ARTIFACTS_ORCA: 'off' }), null);
  // Paseo, and Orca elsewhere, as before.
  assert.equal(hostProgram('paseo', { env: { PATH: '/usr/bin' }, platform: 'linux', home: '/h', exists: (p) => p === '/usr/bin/paseo' }), '/usr/bin/paseo');
  assert.equal(hostProgram('orca', { env: { PATH: '/usr/bin' }, platform: 'darwin', home: '/h', exists: (p) => p === '/usr/bin/orca' }), '/usr/bin/orca');
});

test('what the hosts print is read into agents and models: available providers, thinking options and efforts as efforts, the default', () => {
  assert.deepEqual(paseoAgents(PASEO_PROVIDERS), { agents: [{ agent: 'claude', name: 'Claude' }], loading: true });
  assert.deepEqual(paseoModels(PASEO_MODELS), {
    models: [
      { id: 'claude-opus-5-5', label: 'Opus 5.5', efforts: [{ id: 'low', label: 'Low' }, { id: 'medium', label: 'Medium' }, { id: 'high', label: 'High' }], defaultEffort: 'medium' },
      { id: 'claude-haiku-5-5', label: 'Haiku 5.5' },
    ],
  });
  assert.deepEqual(orcaAgents(ORCA_INSTALLED.result), [{ agent: 'claude', name: 'Claude' }, { agent: 'cursor', name: 'Cursor' }]);
  assert.deepEqual(orcaModels(ORCA_MODELS.result), {
    models: [
      { id: 'default', label: 'Auto' },
      { id: 'gpt-6.2-sol', label: 'GPT-6.2 Sol', efforts: [{ id: 'low', label: 'Low' }, { id: 'high', label: 'High' }], defaultEffort: 'high' },
    ],
    default: { model: 'default' },
  });
  assert.deepEqual([paseoAgents('nope'), paseoModels({}), orcaAgents(null), orcaModels(null)], [{ agents: [], loading: false }, { models: [] }, [], { models: [] }]);
});

test('starters: each agent of a running host is its own choice; a host that does not run, or is not here, offers none; lists are kept', async () => {
  let t = 0;
  const { run, runs } = fakeHosts();
  const hosts = new HostStarters({ run, program: programs, now: () => t });
  assert.deepEqual(await hosts.starters(), [
    { id: 'host:paseo:claude', harness: 'paseo:claude', title: 'Paseo · Claude', models: true },
    { id: 'host:orca:claude', harness: 'orca:claude', title: 'Orca · Claude', models: true },
    { id: 'host:orca:cursor', harness: 'orca:cursor', title: 'Orca · Cursor', models: true },
  ]);
  const asked = runs.length;
  await hosts.starters();
  assert.equal(runs.length, asked, 'asked again while kept');
  // Paseo had a provider still loading: asked again soon. Orca's list holds a minute.
  t += 6_000;
  await hosts.starters();
  assert.deepEqual(runs.slice(asked).map((r) => `${r.command} ${r.args[0]}`), ['paseo daemon', 'paseo provider']);

  // Paseo's daemon is not running (it is never started to ask), Orca does not answer, and nothing is found.
  const off = fakeHosts({ 'paseo daemon status': () => ok({ localDaemon: 'stopped' }), 'orca agent installed': () => failed({ ok: false, error: { code: 'runtime_unavailable', message: 'Orca is not running' } }) });
  const offHosts = new HostStarters({ run: off.run, program: programs });
  assert.deepEqual(await offHosts.starters(), []);
  assert.deepEqual(off.runs.map((r) => r.args.slice(0, 2).join(' ')).sort(), ['agent installed', 'daemon status']);
  assert.deepEqual(await new HostStarters({ run: off.run, program: () => null }).starters(), []);
});

test('starters: a host installed meanwhile (its command line found, or another one) is asked at once, not when the list grows old', async () => {
  let paseo: string | null = null;
  const { run, runs } = fakeHosts({ 'paseo daemon status': () => ok(PASEO_STATUS) });
  const hosts = new HostStarters({ run, program: (host) => (host === 'paseo' ? paseo : null), now: () => 0 });
  assert.deepEqual(await hosts.starters(), []);
  paseo = 'paseo';
  assert.deepEqual((await hosts.starters()).map((s) => s.id), ['host:paseo:claude']);
  assert.equal(runs.length, 2);
});

test('starters: a host slow to answer does not hold the list up; what it says shows on the next ask', async () => {
  let release!: () => void;
  const gate = new Promise<void>((done) => (release = done));
  const { run } = fakeHosts({ 'orca agent installed': () => ok(ORCA_INSTALLED) });
  const slow: HostRun = async (command, args, options) => {
    if (command === 'orca') await gate;
    return run(command, args, options);
  };
  const hosts = new HostStarters({ run: slow, program: programs });
  assert.deepEqual((await hosts.starters(30)).map((s) => s.id), ['host:paseo:claude']);
  release();
  await new Promise((done) => setTimeout(done, 10));
  assert.deepEqual((await hosts.starters(30)).map((s) => s.id), ['host:paseo:claude', 'host:orca:claude', 'host:orca:cursor']);
});

test('models: the host\'s list of the agent, kept; an agent that takes no model lists none; one whose check failed lists what it knows', async () => {
  const { run, runs } = fakeHosts({
    'orca agent models': (args) =>
      args.includes('--agent=copilot')
        ? failed({ ok: false, error: { code: 'capability_unsupported', message: 'Agent copilot does not support --model at launch.' } })
        : args.includes('--agent=claude')
          ? failed({ ok: false, error: { code: 'model_catalog_unavailable', message: 'signed out', data: { models: [{ id: 'opus', label: 'Opus', isDefault: false, efforts: [] }] } } })
          : ok(ORCA_MODELS),
  });
  const hosts = new HostStarters({ run, program: programs });
  assert.deepEqual((await hosts.models('host:paseo:claude')).models.map((m) => m.id), ['claude-opus-5-5', 'claude-haiku-5-5']);
  assert.deepEqual(runs.at(-1)!.args, ['provider', 'models', '--json', '--', 'claude']);
  await hosts.models('host:paseo:claude');
  assert.equal(runs.filter((r) => r.args[1] === 'models').length, 1, 'asked again while kept');
  assert.equal((await hosts.models('host:orca:cursor')).default?.model, 'default');
  assert.deepEqual(runs.at(-1)!.args, ['agent', 'models', '--agent=cursor', '--json']);
  assert.deepEqual(await hosts.models('host:orca:copilot'), { models: [] });
  assert.deepEqual((await hosts.models('host:orca:claude')).models.map((m) => m.id), ['opus']);
  assert.deepEqual(await hosts.models('host:nobody:x'), { models: [] });
});

test('start: Paseo runs its agent with the model, the thinking option, the folder and the title, the message after --', async () => {
  const { run, runs } = fakeHosts();
  const hosts = new HostStarters({ run, program: programs });
  await hosts.models('host:paseo:claude');
  const out = await hosts.start('host:paseo:claude', { text: '--a poster\n\nTake over artifact x', cwd: '/work', title: 'Poster', model: 'claude-opus-5-5', effort: 'high' });
  assert.deepEqual(out, { started: true });
  assert.deepEqual(runs.at(-1), {
    command: 'paseo',
    args: ['run', '--no-wait', '--json', '--provider=claude', '--model=claude-opus-5-5', '--thinking=high', '--cwd=/work', '--title=Poster', '--', '--a poster\n\nTake over artifact x'],
    cwd: '/work',
  });
  // Without a model: the agent's own default.
  await hosts.start('host:paseo:claude', { text: 'hi', cwd: '/work', title: 'Poster' });
  assert.deepEqual(runs.at(-1)!.args.slice(3, 5), ['--provider=claude', '--cwd=/work']);
  // A model or effort it does not list, or one that reads as an option, is refused before anything runs.
  const before = runs.length;
  assert.equal((await hosts.start('host:paseo:claude', { text: 'x', cwd: '/w', title: 't', model: 'gpt-x' })).started, false);
  assert.equal((await hosts.start('host:paseo:claude', { text: 'x', cwd: '/w', title: 't', model: 'claude-haiku-5-5', effort: 'high' })).started, false);
  assert.deepEqual(await hosts.start('host:paseo:claude', { text: 'x', cwd: '/w', title: 't', model: '--rm' }), { started: false, reason: 'invalid_model', message: '"--rm" is not a model or effort it lists' });
  assert.equal(runs.length, before);
  const broke = new HostStarters({ run: fakeHosts({ 'paseo run --no-wait': () => ({ ok: false, stdout: '', stderr: 'Error: provider not ready\n', message: 'x' }) }).run, program: programs });
  assert.deepEqual(await broke.start('host:paseo:claude', { text: 'x', cwd: '/w', title: 't' }), { started: false, reason: 'failed', message: 'Error: provider not ready' });
});

test('start: Orca launches its agent in the folder; a folder no workspace has is added as a folder workspace first', async () => {
  let launches = 0;
  const { run, runs } = fakeHosts({
    'orca agent launch': () =>
      ++launches === 1 ? failed({ ok: false, error: { code: 'selector_not_found', message: 'No Orca workspace contains the current directory: /work' } }) : ok({ ok: true, result: {} }),
  });
  const hosts = new HostStarters({ run, program: programs });
  const out = await hosts.start('host:orca:cursor', { text: '--x\nTake over', cwd: '/work', title: 'T', model: 'gpt-6.2-sol', effort: 'high' });
  assert.deepEqual(out, { started: true });
  const launch = ['agent', 'launch', '--agent=cursor', '--model=gpt-6.2-sol', '--effort=high', '--prompt=--x\nTake over', '--json'];
  assert.deepEqual(runs, [
    { command: 'orca', args: launch, cwd: '/work' },
    { command: 'orca', args: ['repo', 'add', '--path=/work', '--kind=folder', '--json'], cwd: '/work' },
    { command: 'orca', args: launch, cwd: '/work' },
  ]);
  const down = new HostStarters({ run: fakeHosts({ 'orca agent launch': () => failed({ ok: false, error: { code: 'runtime_unavailable', message: 'Orca is not running' } }) }).run, program: programs });
  assert.deepEqual(await down.start('host:orca:cursor', { text: 'x', cwd: '/w', title: 't' }), { started: false, reason: 'unavailable', message: 'Orca is not running' });
  assert.equal((await new HostStarters({ run, program: () => null }).start('host:orca:cursor', { text: 'x', cwd: '/w', title: 't' })).started, false);
});

// ---- the person's routes ----

let daemon: Daemon;
let state: DaemonState;
const fake = fakeHosts();
const home = tempDir('open-artifacts-host-start-ws-');
let n = 0;

before(async () => {
  daemon = await startDaemon({ port: 0, quiet: true, shellDir: tempDir('open-artifacts-shell-'), homeDir: tempDir('open-artifacts-no-home-'), hostStarters: new HostStarters({ run: fake.run, program: programs }) });
  state = (await readDaemon())!;
});
after(() => daemon.close());

async function post<T>(name: string, body: unknown, headers: Record<string, string> = { origin: state.url }): Promise<{ status: number; body: T }> {
  const response = await fetch(`${state.url}/api/open-artifacts.${name}`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  return { status: response.status, body: (await response.json()) as T };
}
async function get<T>(name: string, query = ''): Promise<T> {
  return (await (await fetch(`${state.url}/api/open-artifacts.${name}${query}`)).json()) as T;
}
async function made(title: string): Promise<ArtifactView> {
  const out = await post<ArtifactView>('artifacts.create', { type: 'design', title, folder: join(home, `a-${++n}`) });
  assert.equal(out.status, 201, JSON.stringify(out.body));
  return out.body;
}

test('GET harnesses lists the hosts\' agents, harnesses.models their models, and artifacts.start starts one with the model and effort picked', async () => {
  const info = await get<HarnessesResponse>('harnesses');
  assert.deepEqual(info.starters?.map((s) => s.id), ['host:paseo:claude', 'host:orca:claude', 'host:orca:cursor']);
  const models = await get<SessionModelsResult>('harnesses.models', '?adapter=host:orca:cursor');
  assert.deepEqual([models.models.map((m) => m.id), models.default], [['default', 'gpt-6.2-sol'], { model: 'default' }]);

  const artifact = await made('Host poster');
  const out = await post<StartSessionResult>('artifacts.start', { id: artifact.id, adapter: 'host:orca:cursor', text: 'a poster', model: 'gpt-6.2-sol', effort: 'high' });
  assert.equal(out.status, 200, JSON.stringify(out.body));
  // The new session takes the artifact over itself: the host says no session id.
  assert.deepEqual([out.body.started, out.body.session], [true, undefined]);
  assert.equal(daemon.store.require(artifact.id).owner, null);
  const launch = fake.runs.at(-1)!;
  assert.deepEqual(launch.args.slice(0, 5), ['agent', 'launch', '--agent=cursor', '--model=gpt-6.2-sol', '--effort=high']);
  assert.match(launch.args[5]!, /^--prompt=a poster\n\nTake over artifact open-artifacts:\/\/artifact\//);
  // In the artifact's folder: it was made for no project.
  assert.equal(launch.cwd, daemon.store.require(artifact.id).root);
});

test('artifacts.start for a host\'s agent: an agent it does not list, or a model it does not, is refused; the person\'s only', async () => {
  const artifact = await made('Refused');
  assert.equal((await post('artifacts.start', { id: artifact.id, adapter: 'host:orca:devin' })).status, 404);
  assert.equal((await post('artifacts.start', { id: artifact.id, adapter: 'host:paseo:codex' })).status, 404);
  await get('harnesses.models', '?adapter=host:paseo:claude');
  const wrong = await post<{ code: string; message: string }>('artifacts.start', { id: artifact.id, adapter: 'host:paseo:claude', model: 'gpt-x' });
  assert.deepEqual([wrong.status, wrong.body.code], [400, 'invalid_argument']);
  assert.match(wrong.body.message, /^Paseo · Claude: gpt-x is not a model it lists/);
  assert.equal((await post('artifacts.start', { id: artifact.id, adapter: 'host:paseo:claude', effort: 'high' })).status, 400);
  assert.equal((await post('artifacts.start', { id: artifact.id, adapter: 'host:paseo:claude' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await post('artifacts.start', { id: artifact.id, adapter: 'host:paseo:claude' }, { origin: state.url, 'x-open-artifacts-agent': '1' })).status, 403);
  assert.equal(daemon.store.require(artifact.id).owner, null);
});
