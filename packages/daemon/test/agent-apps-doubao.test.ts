/**
 * Doubao Work with Doubao's Dev CLI (`dbx`): where the command line is (dbx itself, else npx beside a Node.js that runs
 * it), the sign-in (begun, then completed on the next run with the device code saved in between, which never shows),
 * the upload (Open Artifacts found by its display name and pulled, or a new plugin; refused by Doubao), what the ledger
 * keeps and the state until Doubao's copy shows the upload, `prepare` for the ZIP in every state, the guide's prompt
 * for Doubao's own agent, and the one exception to the agent-session guard. The fake dbx is in
 * `e2e/lib/fake-agent-apps.mjs`, run in process; nothing real is run or uploaded.
 *
 * The contexts are on macOS (the only system Doubao Work is looked for on), with the command lines in `/fake-bin` (a
 * POSIX path the context says exists), so they read the same on Windows.
 */

import { world, type World } from './agent-apps-helpers.ts';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { agentMayChangePlugin, personOnlyRefusal, type AgentSession, type PersonAct, type PluginAct } from '../src/agent-session.ts';
import { agentsCommand } from '../src/agent-apps/cli.ts';
import { agentText, DOUBAO_PROMPT, type AgentAppStatus, type AgentGuide, type AgentsActionResult } from '../src/agent-apps/contract.ts';
import type { AgentsContext, ExecResult } from '../src/agent-apps/context.ts';
import { guideFor, inspect, listAgents, runAgentAction } from '../src/agent-apps/engine.ts';
import { readLedger } from '../src/agent-apps/ledger.ts';
import { driverOf } from '../src/agent-apps/registry.ts';
import { REPO } from './agent-apps-helpers.ts';

type Dbx = {
  approveDbxSignIn(home: string): { code: string; user: string };
  setDbxSignedIn(home: string, signedIn?: boolean): void;
  addDbxPlugin(home: string, plugin?: { displayName?: string; name?: string; version?: string; pluginVersion?: string }): string;
  readDbxState(home: string): { signedIn: boolean; device: { code: string; user: string; approved: boolean } | null; resources: Record<string, { display_name: string; version: string; files: Record<string, string> }> };
};
const dbx = (await import(pathToFileURL(join(REPO, 'e2e', 'lib', 'fake-agent-apps.mjs')).href)) as Dbx;

const BIN = '/fake-bin';
const DBX_ARGS = ['-y', '@doubao-dev/cli@1'];
const codes = (status: AgentAppStatus): string[] => status.notes.map((note) => note.code);
const labels = (result: AgentsActionResult): string[] => result.steps.map((step) => step.label);
const stepCodes = (guide: AgentGuide): string[] => guide.steps.map((step) => step.code);
const configOf = (w: World): string => join(w.userHome, 'Library', 'Application Support', 'DoubaoWork');
const skillDir = (w: World, profile = 'Default'): string => join(configOf(w), profile, '.doubaowork', 'agent_mode', 'workspace', '.user_skills', 'open-artifacts');
const signInFile = (w: World): string => join(w.market, '.doubao-sign-in.json');

/**
 * A context on macOS where Doubao Work is used (its folder), with the command lines `programs` in `/fake-bin` and the
 * environment `env` added.
 */
function onMac(w: World, programs: string[] = ['dbx'], options: { ctx?: AgentsContext; env?: Record<string, string> } = {}): AgentsContext {
  mkdirSync(configOf(w), { recursive: true });
  const ctx = options.ctx ?? w.ctx;
  return {
    ...ctx,
    platform: 'darwin',
    env: { ...ctx.env, ...options.env },
    binDirs: [BIN],
    exists: (path) => (path.startsWith(`${BIN}/`) ? programs.some((name) => path === `${BIN}/${name}`) : ctx.exists(path)),
  };
}
/** A context whose programs answer `answer` for the calls `when` picks (the rest go to the fakes). */
const answering = (ctx: AgentsContext, when: (file: string, args: readonly string[]) => boolean, answer: ExecResult): AgentsContext => ({
  ...ctx,
  exec: async (file, args, options) => (when(file, args) ? answer : ctx.exec(file, args, options)),
});
const statusOf = async (ctx: AgentsContext): Promise<AgentAppStatus> => (await inspect(ctx, driverOf('doubao')!)).status;
/** The skill Doubao copies from the plugin when a task starts, rendered by `version`. */
function doubaoCopy(w: World, version: string): void {
  mkdirSync(skillDir(w), { recursive: true });
  writeFileSync(join(skillDir(w), 'SKILL.md'), `---\nname: open-artifacts\ndescription: Slides.\nmetadata:\n  display_name: Open Artifacts\n  generated-by: open-artifacts ${version}\n---\n\n# Make an artifact\n`);
}
/** The temporary folders an upload left in the managed folder. */
const leftovers = (w: World): string[] => (existsSync(w.market) ? readdirSync(w.market).filter((name) => name.startsWith('.doubao-upload-')) : []);
/** The words a step's command and output show, all of them. */
const shown = (result: AgentsActionResult): string => JSON.stringify(result);

// ---- where dbx is

test('doubao: dbx is found as a program, else npx beside a Node.js that runs it; finding it does not find the app', async () => {
  const w = world();
  // Not used here: dbx is not looked for, and does not find the app.
  const none = await statusOf({ ...w.ctx, platform: 'darwin', binDirs: [BIN], exists: (path) => path === `${BIN}/dbx` || w.ctx.exists(path) });
  assert.deepEqual([none.app.found, none.app.cli, none.actions], [false, null, ['guide']]);
  assert.equal(w.calls.length, 0, 'nothing runs');

  const withDbx = await inspect(onMac(w), driverOf('doubao')!);
  assert.deepEqual([withDbx.status.app.by, withDbx.status.app.cli, withDbx.cliArgs], ['config', `${BIN}/dbx`, []]);
  assert.deepEqual(withDbx.status.actions, ['install', 'guide', 'prepare']);
  assert.deepEqual(codes(withDbx.status), []);

  const withNpx = await inspect(onMac(w, ['node', 'npx']), driverOf('doubao')!);
  assert.deepEqual([withNpx.status.app.cli, withNpx.cliArgs], [`${BIN}/npx`, DBX_ARGS]);
  assert.deepEqual(withNpx.status.actions, ['install', 'guide', 'prepare']);
  assert.deepEqual(w.calls.map((call) => `${call.app} ${call.args.join(' ')}`), ['node --version'], 'the list runs no dbx: it only asks node its version');

  // A Node.js older than dbx's 22.13: no npx.
  const old = await statusOf(answering(onMac(w, ['node', 'npx']), (file, args) => file.endsWith('node') && args[0] === '--version', { code: 0, stdout: 'v22.12.0', stderr: '' }));
  assert.deepEqual([old.app.cli, old.actions, codes(old)], [null, ['guide', 'prepare'], ['cli-not-found']]);
  assert.deepEqual(old.notes[0]!.args, { program: 'dbx' });
  // npx with no node beside it, node with no npx: none.
  assert.equal((await statusOf(onMac(w, ['npx']))).app.cli, null);
  assert.equal((await statusOf(onMac(w, ['node']))).app.cli, null);

  // OPEN_ARTIFACTS_DBX_BIN: the one it names; one that is not there turns npx off too.
  assert.equal((await statusOf(onMac(w, ['node', 'npx', 'my-dbx'], { env: { OPEN_ARTIFACTS_DBX_BIN: `${BIN}/my-dbx` } }))).app.cli, `${BIN}/my-dbx`);
  assert.equal((await statusOf(onMac(w, ['node', 'npx', 'dbx'], { env: { OPEN_ARTIFACTS_DBX_BIN: `${BIN}/gone` } }))).app.cli, null);

  // Found by its .app, with dbx: the list says where it was found, the .app, not dbx.
  const app = '/Applications/DoubaoWork.app';
  const byApp: AgentsContext = { ...onMac(w), appDirs: ['/Applications'], exists: (path) => path === app || path === `${BIN}/dbx` || w.ctx.exists(path) };
  const out: string[] = [];
  assert.equal(await agentsCommand('list', { args: [], out: (value) => out.push(String(value)), personOnly: () => undefined, context: () => byApp }), 0);
  assert.match(out.join('\n'), new RegExp(`Doubao Work \\[doubao\\]  absent  found by bundle: ${app}\\n`));
});

test('doubao: on Windows, npx is npm’s npx-cli.js run by the node found (else its npx.cmd)', async () => {
  const w = world();
  const find = driverOf('doubao')!.tool!.find;
  const on = (files: string[]): AgentsContext => ({ ...w.ctx, platform: 'win32', env: {}, binDirs: ['C:\\nodejs'], exists: (path) => files.includes(path) });
  const script = 'C:\\nodejs\\node_modules\\npm\\bin\\npx-cli.js';
  assert.deepEqual(await find(on(['C:\\nodejs\\node.exe', script, 'C:\\nodejs\\npx.cmd'])), { file: 'C:\\nodejs\\node.exe', args: [script, ...DBX_ARGS] });
  assert.deepEqual(await find(on(['C:\\nodejs\\node.exe', 'C:\\nodejs\\npx.cmd'])), { file: 'C:\\nodejs\\npx.cmd', args: DBX_ARGS });
  assert.deepEqual(await find(on(['C:\\nodejs\\dbx.cmd', 'C:\\nodejs\\node.exe', script])), { file: 'C:\\nodejs\\dbx.cmd', args: [] });
  assert.equal(await find(on(['C:\\nodejs\\node.exe'])), null);
});

// ---- the sign-in

test('doubao: signed out, install begins a sign-in: the page and its code come back, the device code is saved and never shown', async () => {
  const w = world();
  const ctx = onMac(w);
  const result = await runAgentAction(ctx, 'doubao', 'install');
  assert.equal(result.ok, false);
  assert.equal(result.error?.code, 'doubao_sign_in');
  const device = dbx.readDbxState(w.userHome).device!;
  const url = `https://open.doubao.com/apps-plugin/oauth/device?user_code=${device.user}`;
  assert.equal(result.error!.message, `Sign in to the Doubao open platform: open ${url}, check that it shows ${device.user} and approve, then run this again within 10 minutes.`);
  assert.deepEqual(labels(result), ['step-doubao-check', 'step-dbx-auth', 'step-dbx-login-begin']);
  assert.ok(!shown(result).includes(device.code), 'the device code is in no step, command or message');
  assert.match(result.steps[2]!.tail, /dbx auth login --complete <device-code>/);
  assert.equal(readLedger(ctx).apps.doubao, undefined, 'nothing recorded');
  assert.ok(existsSync(signInFile(w)));
  if (process.platform !== 'win32') assert.equal(statSync(signInFile(w)).mode & 0o777, 0o600);

  // Run again before the person approved: the code does not complete, and a new sign-in begins.
  const early = await runAgentAction(ctx, 'doubao', 'install');
  assert.equal(early.error?.code, 'doubao_sign_in');
  assert.deepEqual(labels(early), ['step-doubao-check', 'step-dbx-auth', 'step-dbx-login-complete', 'step-dbx-login-begin']);
  assert.ok(!shown(early).includes(device.code));
  assert.equal(early.steps[2]!.command, `${BIN}/dbx auth login --complete <device-code>`);
  const second = dbx.readDbxState(w.userHome).device!;
  assert.notEqual(second.code, device.code);

  // Approved on Doubao's page: the next run completes the sign-in with the saved code, and uploads.
  dbx.approveDbxSignIn(w.userHome);
  w.calls.length = 0;
  const done = await runAgentAction(ctx, 'doubao', 'install');
  assert.equal(done.ok, true, JSON.stringify(done.error));
  assert.deepEqual(labels(done), ['step-doubao-check', 'step-dbx-auth', 'step-dbx-login-complete', 'step-dbx-auth', 'step-dbx-list', 'step-dbx-files', 'step-dbx-upload', 'step-dbx-status']);
  assert.ok(w.calls.some((call) => call.args.join(' ') === `auth login --complete ${second.code}`), 'the saved code was given to dbx');
  assert.ok(!shown(done).includes(second.code));
  assert.equal(existsSync(signInFile(w)), false, 'the saved code is gone');
  assert.equal(dbx.readDbxState(w.userHome).signedIn, true);
});

test('doubao: a device code dbx prints away from its command is hidden too, also where the shown output is cut', async () => {
  const w = world();
  const code = 'Zq7-device_code.not-hex';
  const begin = [`  dbx auth login --complete ${code}`, '授权地址：https://open.doubao.com/apps-plugin/oauth/device?user_code=ABCD-EFGH', '用户验证码：ABCD-EFGH', 'x'.repeat(3000), `设备码：${code}`].join('\n');
  const ctx = answering(onMac(w), (_file, args) => args.join(' ') === 'auth login --begin', { code: 0, stdout: begin, stderr: '' });
  const result = await runAgentAction(ctx, 'doubao', 'install');
  assert.equal(result.error?.code, 'doubao_sign_in');
  assert.ok(!shown(result).includes(code), 'the code is in no step, command or message');
  assert.match(result.steps.at(-1)!.tail, /设备码：<device-code>$/);
  assert.equal(JSON.parse(readFileSync(signInFile(w), 'utf8')).deviceCode, code, 'saved for the next run');
});

test('doubao: a saved sign-in older than ten minutes is not completed: a new one begins', async () => {
  const w = world();
  const ctx = onMac(w);
  await runAgentAction(ctx, 'doubao', 'install');
  dbx.approveDbxSignIn(w.userHome);
  const later = { ...ctx, now: () => new Date(Date.parse('2026-12-05T10:11:00Z')) };
  w.calls.length = 0;
  const result = await runAgentAction(later, 'doubao', 'install');
  assert.equal(result.error?.code, 'doubao_sign_in');
  assert.deepEqual(labels(result), ['step-doubao-check', 'step-dbx-auth', 'step-dbx-login-begin']);
  assert.ok(!w.calls.some((call) => call.args.includes('--complete')));
  assert.ok(existsSync(signInFile(w)), 'the new code is saved');
});

test('doubao: a sign-in page that is not Doubao’s is not given to the person', async () => {
  const w = world();
  const ctx = answering(onMac(w), (_file, args) => args.includes('--begin'), {
    code: 0,
    stdout: `授权地址：https://open.doubao.com.example.net/device?user_code=ABCD-EFGH\n用户验证码：ABCD-EFGH\n  dbx auth login --complete ${'a'.repeat(64)}`,
    stderr: '',
  });
  const result = await runAgentAction(ctx, 'doubao', 'install');
  assert.equal(result.error?.code, 'step_failed');
  assert.ok(!shown(result).includes('a'.repeat(64)));
  assert.equal(existsSync(signInFile(w)), false);
});

// ---- the upload

test('doubao: install with none in Doubao makes a new personal plugin of the files carried here; the ledger keeps its id', async () => {
  const w = world();
  dbx.setDbxSignedIn(w.userHome);
  const ctx = onMac(w, ['node', 'npx']);
  const result = await runAgentAction(ctx, 'doubao', 'install');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(labels(result), ['step-doubao-check', 'step-dbx-auth', 'step-dbx-list', 'step-dbx-files', 'step-dbx-upload', 'step-dbx-status']);
  assert.match(result.steps[1]!.command!, /\/fake-bin\/npx -y @doubao-dev\/cli@1 auth status$/);
  const [id, resource] = Object.entries(dbx.readDbxState(w.userHome).resources)[0]!;
  assert.equal(resource.display_name, 'Open Artifacts');
  assert.equal(resource.version, '1.0.0');
  assert.deepEqual(Object.keys(resource.files).sort(), ['com.doubao/assets/plugin-icon.png', 'plugin.json', 'skills/open-artifacts/SKILL.md', 'skills/open-artifacts/scripts/open-artifacts.mjs']);
  assert.equal(JSON.parse(Buffer.from(resource.files['plugin.json']!, 'base64').toString('utf8')).version, '0.25.0');

  const record = readLedger(ctx).apps.doubao!;
  assert.deepEqual(record, { version: '0.25.0', method: 'cli', path: skillDir(w), at: record.at, resource: { id, version: '1.0.0' } });
  // Doubao takes it in when a task starts: until then the upload is what the list says.
  assert.deepEqual(result.app!.plugin, { state: 'current', version: '0.25.0', path: null, source: 'copy', legacy: null });
  assert.deepEqual(result.app!.notes.find((note) => note.code === 'doubao-upload-pending'), { code: 'doubao-upload-pending', args: { version: '0.25.0' } });
  assert.match(agentText(result.app!.notes.find((note) => note.code === 'doubao-upload-pending')!), /^Version 0\.25\.0 was uploaded to Doubao Work: Doubao Work loads it when the next task starts\.$/);
  assert.deepEqual(result.next, [{ code: 'doubao-new-task' }]);
  assert.deepEqual(result.app!.actions, ['guide', 'prepare', 'install'], 'sent again only from the menu (it may have been removed in Doubao since)');
  assert.deepEqual(leftovers(w), [], 'the folder of the upload is gone');
  assert.equal(existsSync(join(w.market, 'doubao')), false, 'no ZIP or folder is made for it');
});

test('doubao: update finds Open Artifacts by its display name, pulls it, keeps its binding and replaces its files', async () => {
  const w = world();
  dbx.setDbxSignedIn(w.userHome);
  dbx.addDbxPlugin(w.userHome, { displayName: 'Something else', name: 'something-else' });
  const id = dbx.addDbxPlugin(w.userHome, { version: '1.0.2', pluginVersion: '0.24.0' });
  doubaoCopy(w, '0.24.0');
  const ctx = onMac(w);
  const before = await statusOf(ctx);
  assert.deepEqual([before.plugin.state, before.actions], ['outdated', ['update', 'guide', 'prepare']]);
  w.calls.length = 0;
  // `install` while update is offered runs as update: one command for either.
  const result = await runAgentAction(ctx, 'doubao', 'install');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(labels(result), ['step-doubao-check', 'step-dbx-auth', 'step-dbx-list', 'step-dbx-pull', 'step-dbx-files', 'step-dbx-upload', 'step-dbx-status']);
  assert.ok(w.calls.some((call) => call.args.slice(0, 5).join(' ') === `pull --id ${id} --source personal`));
  const resources = dbx.readDbxState(w.userHome).resources;
  assert.equal(Object.keys(resources).length, 2, 'no new plugin');
  assert.equal(resources[id]!.version, '1.0.3');
  assert.ok(!('skills/old/SKILL.md' in resources[id]!.files), 'what was pulled is replaced, not added to');
  assert.equal(JSON.parse(Buffer.from(resources[id]!.files['plugin.json']!, 'base64').toString('utf8')).version, '0.25.0');
  assert.deepEqual(readLedger(ctx).apps.doubao!.resource, { id, version: '1.0.3' });
  assert.deepEqual([result.app!.plugin.state, result.app!.plugin.version, result.app!.plugin.path], ['current', '0.25.0', skillDir(w)]);
  assert.ok(codes(result.app!).includes('doubao-upload-pending'));
  assert.deepEqual(leftovers(w), []);
});

test('doubao: a plugin of that display name whose plugin.json names another is left alone: a new one is made', async () => {
  const w = world();
  dbx.setDbxSignedIn(w.userHome);
  const other = dbx.addDbxPlugin(w.userHome, { name: 'not-ours', version: '2.0.0' });
  const result = await runAgentAction(onMac(w), 'doubao', 'install');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(labels(result), ['step-doubao-check', 'step-dbx-auth', 'step-dbx-list', 'step-dbx-pull', 'step-dbx-files', 'step-dbx-upload', 'step-dbx-status']);
  const resources = dbx.readDbxState(w.userHome).resources;
  assert.equal(resources[other]!.version, '2.0.0', 'unchanged');
  const made = Object.keys(resources).find((key) => key !== other)!;
  assert.equal(resources[made]!.version, '1.0.0');
  assert.equal(readLedger(onMac(w)).apps.doubao!.resource!.id, made);
});

test('doubao: an upload Doubao refuses fails with what it printed; nothing is recorded and nothing is left', async () => {
  const w = world();
  dbx.setDbxSignedIn(w.userHome);
  mkdirSync(join(w.userHome, '.fake-dbx'), { recursive: true });
  writeFileSync(join(w.userHome, '.fake-dbx', 'refuse'), '');
  const ctx = onMac(w);
  const result = await runAgentAction(ctx, 'doubao', 'install');
  assert.equal(result.ok, false);
  assert.equal(result.error?.code, 'doubao_refused');
  assert.match(result.error!.message, /^Doubao did not take the plugin: 保存个人插件 个人插件包未通过平台检查，未保存新版本。 - skills\/open-artifacts\/SKILL\.md: description 过长$/);
  assert.equal(result.steps.at(-1)!.label, 'step-dbx-upload');
  assert.equal(result.steps.at(-1)!.code, 1);
  assert.equal(readLedger(ctx).apps.doubao, undefined);
  assert.deepEqual(Object.keys(dbx.readDbxState(w.userHome).resources), []);
  assert.deepEqual(leftovers(w), []);
  assert.equal(result.app!.plugin.state, 'absent');
});

test('doubao: a status that does not show the upload fails the install, and puts the ledger back', async () => {
  const w = world();
  dbx.setDbxSignedIn(w.userHome);
  const ctx = answering(onMac(w), (_file, args) => args[0] === 'status', { code: 0, stdout: JSON.stringify({ bound: true, localDirty: true, remoteVersion: '1.0.0' }), stderr: '' });
  const result = await runAgentAction(ctx, 'doubao', 'install');
  assert.equal(result.error?.code, 'step_failed');
  assert.match(result.error!.message, /Check the upload with Doubao’s command line\./);
  assert.equal(readLedger(ctx).apps.doubao, undefined);
  assert.deepEqual(leftovers(w), []);
});

// ---- the state after an upload

test('doubao: after an upload, the version uploaded until Doubao’s copy shows it; then the copy again', async () => {
  const w = world();
  dbx.setDbxSignedIn(w.userHome);
  doubaoCopy(w, '0.24.0');
  const ctx = onMac(w);
  assert.equal((await runAgentAction(ctx, 'doubao', 'update')).ok, true);
  const pending = (await listAgents(ctx)).apps.find((app) => app.id === 'doubao')!;
  assert.deepEqual([pending.plugin.state, pending.plugin.version], ['current', '0.25.0']);
  assert.ok(codes(pending).includes('doubao-upload-pending'));
  assert.equal(pending.actions[0], 'guide', 'nothing to do but start a task');

  // A task started: Doubao's copy shows it, and is what is read.
  doubaoCopy(w, '0.25.0');
  const shown = await statusOf(ctx);
  assert.deepEqual([shown.plugin.state, codes(shown).includes('doubao-upload-pending')], ['current', false]);
  assert.ok(!shown.actions.includes('install'));
  // A newer runtime: the copy is older (the upload's record is not newer than it).
  const newer = onMac(w, ['dbx'], { ctx: w.withVersion('0.26.0') });
  const outdated = await statusOf(newer);
  assert.deepEqual([outdated.plugin.state, outdated.plugin.version, outdated.actions[0]], ['outdated', '0.25.0', 'update']);

  // The record of a prepared ZIP (method guide) or of an app with no resource says nothing of an upload.
  const zipOnly = world();
  doubaoCopy(zipOnly, '0.24.0');
  await runAgentAction(onMac(zipOnly), 'doubao', 'prepare');
  assert.equal((await statusOf(onMac(zipOnly))).plugin.state, 'outdated');
});

test('doubao: a broken copy is installed again with install', async () => {
  const w = world();
  dbx.setDbxSignedIn(w.userHome);
  mkdirSync(skillDir(w), { recursive: true });
  writeFileSync(join(skillDir(w), 'SKILL.md'), '---\nname: open-artifacts\n---\n');
  const ctx = onMac(w);
  const broken = await statusOf(ctx);
  assert.deepEqual([broken.plugin.state, broken.actions], ['broken', ['install', 'guide', 'prepare']]);
  const result = await runAgentAction(ctx, 'doubao', 'install');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.app!.plugin.state, 'current');
});

test('doubao: prepare is offered for the ZIP whatever the plugin’s state, while the ZIP is not there at this version', async () => {
  for (const [state, setUp] of [
    ['absent', () => undefined],
    ['current', (w: World) => doubaoCopy(w, '0.25.0')],
    ['outdated', (w: World) => doubaoCopy(w, '0.24.0')],
    ['newer', (w: World) => doubaoCopy(w, '0.26.0')],
  ] as const) {
    for (const programs of [['dbx'], []]) {
      const w = world();
      setUp(w);
      const ctx = onMac(w, programs);
      const status = await statusOf(ctx);
      assert.equal(status.plugin.state, state);
      assert.ok(status.actions.includes('prepare'), `${state}, ${programs.join() || 'no dbx'}: ${status.actions.join()}`);
      assert.equal((await runAgentAction(ctx, 'doubao', 'prepare')).ok, true, state);
      assert.ok(!(await statusOf(ctx)).actions.includes('prepare'), `${state}: the ZIP is there now`);
      assert.deepEqual((await statusOf(ctx)).prepared?.state, 'current');
      // A newer runtime: the ZIP is older, and offered again.
      assert.ok((await statusOf(onMac(w, programs, { ctx: w.withVersion('0.27.0') }))).actions.includes('prepare'));
    }
  }
  // After an upload (pending) too.
  const w = world();
  dbx.setDbxSignedIn(w.userHome);
  await runAgentAction(onMac(w), 'doubao', 'install');
  assert.ok((await statusOf(onMac(w))).actions.includes('prepare'));
});

// ---- the guide

test('doubao: the guide with dbx: the command, then a prompt for Doubao’s agent naming this runtime’s entry, quoted', async () => {
  const w = world();
  const ctx = onMac(w);
  const guide = await guideFor(ctx, 'doubao');
  assert.deepEqual(stepCodes(guide), ['guide-use-install', 'guide-doubao-prompt', 'guide-prepare-zip', 'guide-doubao-upload', 'guide-doubao-use', 'guide-doubao-runtime', 'guide-doubao-comments']);
  assert.deepEqual(guide.steps[0], { code: 'guide-use-install', args: { command: 'open-artifacts agents install doubao' }, command: 'open-artifacts agents install doubao' });
  const entry = join(w.runtimeDir, 'scripts', 'open-artifacts.mjs');
  const command = `node "${entry.replace(/(["$`\\])/g, '\\$1')}" agents install doubao`;
  const prompt = guide.steps[1]!;
  assert.deepEqual(prompt.args, { command });
  assert.equal(prompt.command, DOUBAO_PROMPT.replace('{command}', command));
  assert.match(prompt.command!, /^Please install or update the Open Artifacts plugin of Doubao Work/);
  assert.match(prompt.command!, /send me the link and the code it prints/);
  assert.match(prompt.command!, /tell me to start a new 本地电脑 \(Local computer\) task/);

  // Not installable here (no dbx): the prompt still; no command.
  assert.deepEqual(stepCodes(await guideFor(onMac(w, []), 'doubao')).slice(0, 2), ['guide-doubao-prompt', 'guide-prepare-zip']);
  // A runtime folder whose path has a space and a $: quoted for the shell. No entry: the published command line.
  const odd = join(w.userHome, 'Open $Artifacts');
  mkdirSync(join(odd, 'scripts'), { recursive: true });
  writeFileSync(join(odd, 'scripts', 'open-artifacts.mjs'), '');
  assert.match((await guideFor({ ...ctx, runtimeDir: odd }, 'doubao')).steps.find((s) => s.code === 'guide-doubao-prompt')!.args!.command!, /^node ".*Open \\\$Artifacts.*open-artifacts\.mjs" agents install doubao$/);
  const bare = join(w.userHome, 'bare');
  mkdirSync(bare, { recursive: true });
  assert.equal((await guideFor({ ...ctx, runtimeDir: bare }, 'doubao')).steps.find((s) => s.code === 'guide-doubao-prompt')!.args!.command, 'npx -y @openartifactsai/cli@latest agents install doubao');

  // The command line prints the prompt under its sentence.
  const out: string[] = [];
  assert.equal(await agentsCommand('guide', { args: ['doubao'], out: (value) => out.push(String(value)), personOnly: () => undefined, context: () => ctx }), 0);
  assert.match(out[0]!, /2\. Or paste this into a 本地电脑 \(Local computer\) task in Doubao Work, and its agent installs or updates the plugin itself:\n\n {3}Please install or update/);
});

// ---- the agent-session guard

test('the guard: Doubao Work’s agent may install or update Doubao Work’s plugin, and nothing else', () => {
  const doubao: AgentSession = { harness: 'doubao', variable: 'DOUBAO_OFFICE_AGENT_NAME', session: 'conv-1' };
  const claude: AgentSession = { harness: 'claude-code', variable: 'CLAUDECODE', session: null };
  const refused = (act: PersonAct, agent: AgentSession | null, plugin?: PluginAct): boolean => personOnlyRefusal(act, agent, { settings: {}, command: 'open-artifacts agents …', plugin }) !== null;
  assert.equal(refused('agent-plugin', doubao, { app: 'doubao', action: 'install' }), false);
  assert.equal(refused('agent-plugin', doubao, { app: 'doubao', action: 'update' }), false);
  for (const action of ['uninstall', 'repair', 'migrate', 'prepare', 'remove-legacy']) assert.equal(refused('agent-plugin', doubao, { app: 'doubao', action }), true, action);
  assert.equal(refused('agent-plugin', doubao, { app: 'claude-code', action: 'install' }), true, 'another app');
  assert.equal(refused('agent-plugin', doubao), true, 'update --all names no plugin');
  assert.equal(refused('agent-skill', doubao, { app: 'doubao', action: 'install' }), true, 'a skill copy');
  assert.equal(refused('agent-plugin', claude, { app: 'doubao', action: 'install' }), true, 'another harness');
  assert.equal(refused('agent-plugin', null, { app: 'claude-code', action: 'install' }), false, 'no session: the person');
  assert.equal(agentMayChangePlugin(doubao, null), false);
});

test('the guard: the agents command names the plugin only for a plain install or update', async () => {
  const w = world();
  const asked: Array<[PersonAct, string, PluginAct | undefined]> = [];
  const run = (sub: string, ...args: string[]): Promise<number> =>
    agentsCommand(sub, {
      args,
      out: () => undefined,
      personOnly: (act, command, plugin) => {
        asked.push([act, command, plugin]);
        throw new Error('refused');
      },
      context: () => w.ctx,
    });
  for (const argv of [
    ['install', 'doubao'],
    ['update', 'doubao'],
    ['install', 'doubao', '--replace'],
    ['update', 'doubao', '--restart-daemon'],
    ['prepare', 'doubao'],
    ['uninstall', 'doubao'],
    ['update', '--all'],
    ['install', 'claude-code'],
  ]) {
    await assert.rejects(run(argv[0]!, ...argv.slice(1)), /refused/);
  }
  assert.deepEqual(
    asked.map(([, command, plugin]) => [command, plugin ?? null]),
    [
      ['open-artifacts agents install doubao', { app: 'doubao', action: 'install' }],
      ['open-artifacts agents update doubao', { app: 'doubao', action: 'update' }],
      ['open-artifacts agents install doubao --replace', null],
      ['open-artifacts agents update doubao --restart-daemon', null],
      ['open-artifacts agents prepare doubao', null],
      ['open-artifacts agents uninstall doubao', null],
      ['open-artifacts agents update --all', null],
      ['open-artifacts agents install claude-code', { app: 'claude-code', action: 'install' }],
    ],
  );
});
