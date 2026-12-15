/**
 * The apps that can also be set up by hand: Hermes, Devin, Pi, OMP, OpenCode, Orca, ZCode and Doubao Work (DeepSeek Harness in
 * `agent-apps-detect`). What each driver finds in the apps' own files (the fixtures, and links made by the test), the
 * steps of its guide, and `prepare`: assembling the plugin folder Hermes, Devin and ZCode are given for the steps by
 * hand, and writing the ZIP Doubao Work is given to upload. What the engine itself runs for them is in
 * `agent-apps-installs`.
 */

import { canSymlink, filesUnder, world, writeJsonAt } from './agent-apps-helpers.ts';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { PersonAct } from '../src/agent-session.ts';
import { shellWord } from '../src/paths.ts';
import { agentsCommand } from '../src/agent-apps/cli.ts';
import { agentText, type AgentAppStatus, type AgentGuide } from '../src/agent-apps/contract.ts';
import type { AgentsContext } from '../src/agent-apps/context.ts';
import { guideFor, inspect, listAgents, runAgentAction, updateAllAgents } from '../src/agent-apps/engine.ts';
import { readLedger } from '../src/agent-apps/ledger.ts';
import { driverOf } from '../src/agent-apps/registry.ts';
import { yamlList, yamlScalar } from '../src/agent-apps/yaml.ts';
import { assemblePlugin } from '../src/agent-apps/files.ts';
import { doubaoZipProblems } from '../src/doubao-package.ts';
import { readZip, zipEntries } from '@openartifactsai/server-sdk/zip';
import type { World } from './agent-apps-helpers.ts';

const SKIP_LINKS = !canSymlink && 'symbolic links need privileges here';

async function statusOf(w: World, id: string, ctx: AgentsContext = w.ctx): Promise<AgentAppStatus> {
  return (await inspect(ctx, driverOf(id)!)).status;
}
const codes = (status: AgentAppStatus): string[] => status.notes.map((note) => note.code);
const stepCodes = (guide: AgentGuide): string[] => guide.steps.map((step) => step.code);
const commands = (guide: AgentGuide): string[] => guide.steps.flatMap((step) => (step.command ? [step.command] : []));
const link = (target: string, path: string): void => {
  mkdirSync(join(path, '..'), { recursive: true });
  symlinkSync(target, path, 'dir');
};
/** A context on macOS whose `/Applications` holds `names` (nothing else is looked at). */
const withApps = (w: World, ...names: string[]): AgentsContext => ({
  ...w.ctx,
  platform: 'darwin',
  appDirs: ['/Applications'],
  exists: (path) => (path.startsWith('/Applications') ? names.some((name) => path === `/Applications/${name}`) : w.ctx.exists(path)),
});

// ---- the line readers

test('yamlScalar and yamlList read what Hermes keeps, and say null for anything else', () => {
  assert.equal(yamlScalar('name: open-artifacts\nversion: 0.25.0\n', 'version'), '0.25.0');
  assert.equal(yamlScalar('name: "open-artifacts" # the plugin\r\nversion: \'0.25.0\'\r\n', 'name'), 'open-artifacts');
  assert.equal(yamlScalar('description: |\n  text\n', 'description'), null, 'a block scalar is not a scalar here');
  assert.equal(yamlScalar('  version: 1\n', 'version'), null, 'only the top level');
  assert.equal(yamlScalar('', 'name'), null);

  const block = 'model:\n  enabled: [no]\nplugins:\n  clone: 300\n  enabled:\n    - a\n    - "b" # two\n    -  c\n  disabled: []\nnext: 1\n';
  assert.deepEqual(yamlList(block, 'plugins', 'enabled'), ['a', 'b', 'c']);
  assert.deepEqual(yamlList(block, 'plugins', 'disabled'), []);
  assert.deepEqual(yamlList('plugins:\n  enabled:\n  - a\n  - b\n  other: 1\n', 'plugins', 'enabled'), ['a', 'b'], 'a list at the key’s own indent');
  assert.deepEqual(yamlList('plugins:\n  enabled: [a, "b", \'c\']  # three\n', 'plugins', 'enabled'), ['a', 'b', 'c']);
  assert.deepEqual(yamlList('plugins:\n  enabled: []\n', 'plugins', 'enabled'), []);
  assert.deepEqual(yamlList('plugins:\n  enabled: ~\n', 'plugins', 'enabled'), []);
  assert.deepEqual(yamlList('plugins: {}\n', 'plugins', 'enabled'), []);
  assert.deepEqual(yamlList('model: x\n', 'plugins', 'enabled'), [], 'no section: nothing is enabled');
  assert.deepEqual(yamlList('plugins:\n  clone: 1\n', 'plugins', 'enabled'), [], 'no key: nothing is enabled');

  assert.equal(yamlList('plugins:\n\tenabled: [a]\n', 'plugins', 'enabled'), null, 'a tab');
  assert.equal(yamlList('plugins: &p\n  enabled: [a]\n', 'plugins', 'enabled'), null, 'an anchor');
  assert.equal(yamlList('plugins:\n  enabled: yes please\n', 'plugins', 'enabled'), null, 'a scalar for a list');
  assert.equal(yamlList('plugins:\n  enabled:\n    - name: a\n', 'plugins', 'enabled'), null, 'a list of mappings');
  assert.equal(yamlList('plugins:\n  enabled: [{a: 1}]\n', 'plugins', 'enabled'), null, 'a flow mapping');
  assert.equal(yamlList('\u0000\u0001:::: [', 'plugins', 'enabled') !== undefined, true, 'garbage does not throw');
});

// ---- Hermes

test('hermes: not found without its command line or folder; found by either', async () => {
  const none = world();
  const missing = await statusOf(none, 'hermes');
  assert.equal(missing.app.found, false);
  assert.deepEqual(missing.actions, ['guide']);
  assert.deepEqual(missing.plugin, { state: 'absent', version: null, path: null, source: null, legacy: null });

  const cli = world({ programs: ['hermes'] });
  const found = await statusOf(cli, 'hermes');
  assert.equal(found.app.by, 'cli');
  assert.equal(found.plugin.state, 'absent');
  assert.deepEqual(found.actions, ['install', 'guide', 'prepare'], 'the engine installs it; the steps by hand come after');

  const folder = world();
  mkdirSync(join(folder.userHome, '.hermes'));
  assert.equal((await statusOf(folder, 'hermes')).app.by, 'config');
  const moved = world();
  mkdirSync(join(moved.userHome, 'elsewhere'));
  const ctx = { ...moved.ctx, env: { ...moved.ctx.env, HERMES_HOME: join(moved.userHome, 'elsewhere') } };
  assert.equal((await statusOf(moved, 'hermes', ctx)).app.by, 'config', '$HERMES_HOME is where its files are');
});

test('hermes: a link into the managed folder is managed (current, outdated); update replaces the folder it leads to', { skip: SKIP_LINKS }, async () => {
  const w = world({ programs: ['hermes', 'node'] });
  w.plant('hermes/enabled');
  assert.equal((await runAgentAction(w.ctx, 'hermes', 'prepare')).ok, true);
  link(join(w.market, 'hermes'), join(w.userHome, '.hermes', 'plugins', 'open-artifacts'));

  const current = await statusOf(w, 'hermes');
  assert.deepEqual(current.plugin, { state: 'current', version: '0.25.0', path: join(w.market, 'hermes'), source: 'managed', legacy: null });
  assert.deepEqual(current.actions, ['uninstall', 'repair', 'guide']);
  assert.ok(!codes(current).includes('disabled'));
  assert.ok(!codes(current).includes('dev-link'));

  const later = w.withVersion('0.25.1');
  const outdated = await statusOf(w, 'hermes', later);
  assert.equal(outdated.plugin.state, 'outdated');
  assert.equal(outdated.plugin.source, 'managed');
  assert.deepEqual(outdated.actions, ['update', 'uninstall', 'repair', 'guide'], 'no folder is prepared beside an install');
  const done = await runAgentAction(later, 'hermes', 'update');
  assert.equal(done.ok, true, JSON.stringify(done.error));
  assert.deepEqual(done.steps.map((step) => step.label), ['step-assemble', 'step-write-skill'], 'the link already leads there');
  assert.equal(done.app?.plugin.state, 'current', 'the link is read through');
  assert.equal(done.app?.plugin.version, '0.25.1');
});

test('hermes: a link to another folder is dev and never changed; a folder copied by hand is a copy', { skip: SKIP_LINKS }, async () => {
  const w = world({ programs: ['hermes'] });
  const checkout = join(w.other, 'hermes');
  mkdirSync(checkout, { recursive: true });
  writeFileSync(join(checkout, 'plugin.yaml'), 'name: open-artifacts\nversion: 0.26.0\n');
  link(checkout, join(w.userHome, '.hermes', 'plugins', 'open-artifacts'));
  const dev = await statusOf(w, 'hermes');
  assert.equal(dev.plugin.state, 'dev');
  assert.equal(dev.plugin.version, '0.26.0');
  assert.equal(dev.plugin.path, checkout);
  assert.ok(codes(dev).includes('dev-link'));
  assert.ok(!codes(dev).includes('replaces-other-source'));
  assert.deepEqual(dev.actions, ['guide'], 'no folder is prepared for a link that does not use it');
  assert.deepEqual((await guideFor(w.ctx, 'hermes')).steps.map((step) => step.code), ['guide-dev-link']);

  const copy = world({ programs: ['hermes'] });
  const dir = join(copy.userHome, '.hermes', 'plugins', 'open-artifacts');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'plugin.yaml'), 'name: open-artifacts\nversion: 0.24.0\n');
  const copied = await statusOf(copy, 'hermes');
  assert.equal(copied.plugin.state, 'outdated');
  assert.equal(copied.plugin.source, 'copy');
  assert.ok(codes(copied).includes('replaces-other-source'));
});

test('hermes: the old name, a link to nowhere, a manifest that is not ours or not readable', { skip: SKIP_LINKS }, async () => {
  const w = world({ programs: ['hermes'] });
  const plugins = join(w.userHome, '.hermes', 'plugins');
  const old = join(w.other, 'old-hermes');
  mkdirSync(old, { recursive: true });
  writeFileSync(join(old, 'plugin.yaml'), 'name: open-artifact\nversion: 0.21.0\n');
  link(old, join(plugins, 'open-artifact'));
  const legacy = await statusOf(w, 'hermes');
  assert.equal(legacy.plugin.state, 'dev', 'a link to a checkout under the old name');

  const copy = world({ programs: ['hermes'] });
  const dir = join(copy.userHome, '.hermes', 'plugins', 'open-artifact');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'plugin.yaml'), 'name: open-artifact\nversion: 0.21.0\n');
  const only = await statusOf(copy, 'hermes');
  assert.equal(only.plugin.state, 'legacy');
  assert.equal(only.plugin.version, '0.21.0');
  assert.deepEqual(only.actions, ['migrate', 'remove-legacy', 'guide', 'prepare']);
  assert.deepEqual(stepCodes(await guideFor(copy.ctx, 'hermes')).slice(0, 3), ['guide-use-install', 'guide-prepare', 'guide-run']);

  const dangling = world({ programs: ['hermes'] });
  link(join(dangling.market, 'hermes'), join(dangling.userHome, '.hermes', 'plugins', 'open-artifacts'));
  const gone = await statusOf(dangling, 'hermes');
  assert.equal(gone.plugin.state, 'broken');
  assert.ok(codes(gone).includes('broken-folder-missing'));

  const foreign = world({ programs: ['hermes'] });
  mkdirSync(join(foreign.userHome, '.hermes', 'plugins', 'open-artifacts'), { recursive: true });
  writeFileSync(join(foreign.userHome, '.hermes', 'plugins', 'open-artifacts', 'plugin.yaml'), 'name: something-else\nversion: 1.0.0\n');
  assert.ok(codes(await statusOf(foreign, 'hermes')).includes('foreign-folder'));

  const mangled = world({ programs: ['hermes'] });
  mkdirSync(join(mangled.userHome, '.hermes', 'plugins', 'open-artifacts'), { recursive: true });
  writeFileSync(join(mangled.userHome, '.hermes', 'plugins', 'open-artifacts', 'plugin.yaml'), '\u0000: [[[\n  - :\n');
  const broken = await statusOf(mangled, 'hermes');
  assert.equal(broken.plugin.state, 'broken');
  assert.ok(codes(broken).includes('broken-manifest-unreadable'));
});

test('hermes: plugins.enabled says whether it is turned on; a config it cannot read says nothing', async () => {
  const folder = (w: World): string => {
    const dir = join(w.userHome, '.hermes', 'plugins', 'open-artifacts');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'plugin.yaml'), 'name: open-artifacts\nversion: 0.25.0\n');
    return dir;
  };
  const on = world({ programs: ['hermes'] });
  folder(on);
  on.plant('hermes/enabled');
  assert.ok(!codes(await statusOf(on, 'hermes')).includes('disabled'));
  const off = world({ programs: ['hermes'] });
  folder(off);
  off.plant('hermes/not-enabled');
  assert.ok(codes(await statusOf(off, 'hermes')).includes('disabled'));
  const unknown = world({ programs: ['hermes'] });
  folder(unknown);
  unknown.plant('hermes/unreadable');
  assert.ok(!codes(await statusOf(unknown, 'hermes')).includes('disabled'));
  const none = world({ programs: ['hermes'] });
  folder(none);
  assert.ok(!codes(await statusOf(none, 'hermes')).includes('disabled'), 'no config.yaml at all');
});

test('hermes: the guide offers the install, then prepares, links, enables, renders the skill and restarts', { skip: SKIP_LINKS }, async () => {
  const w = world({ programs: ['hermes'] });
  const before = await guideFor(w.ctx, 'hermes');
  assert.deepEqual(stepCodes(before), ['guide-use-install', 'guide-prepare', 'guide-run', 'guide-run', 'guide-run', 'guide-run', 'guide-restart-app']);
  assert.deepEqual(before.steps[0], { code: 'guide-use-install', args: { command: 'open-artifacts agents install hermes' }, command: 'open-artifacts agents install hermes' });
  assert.equal(agentText(before.steps[0]!), 'Or let Open Artifacts do it: open-artifacts agents install hermes');
  assert.deepEqual(before.steps[1], { code: 'guide-prepare', args: { command: 'open-artifacts agents prepare hermes' }, command: 'open-artifacts agents prepare hermes', path: join(w.market, 'hermes') });
  assert.match(agentText(before.steps[1]!), /^Prepare the plugin folder: open-artifacts agents prepare hermes$/);
  assert.equal(before.steps.at(-1)!.args?.title, 'Hermes Agent');
  assert.ok(existsSync(join(w.market, 'hermes')) === false, 'the guide prepares nothing');

  await runAgentAction(w.ctx, 'hermes', 'prepare');
  const after = await guideFor(w.ctx, 'hermes');
  assert.ok(!stepCodes(after).includes('guide-prepare'));
  const [engine, ...lines] = commands(after);
  assert.equal(engine, 'open-artifacts agents install hermes');
  assert.equal(lines.length, 4);
  assert.match(lines[0]!, /^(ln -sfn|mklink \/J)/);
  assert.ok(lines[0]!.includes(join(w.market, 'hermes')));
  assert.ok(lines[0]!.includes(join('.hermes', 'plugins', 'open-artifacts')));
  assert.equal(lines[1], 'hermes plugins enable open-artifacts');
  assert.equal(lines[2], 'hermes config set plugins.entries.open-artifacts.allow_gateway_injection true');
  const hermesHome = join(w.userHome, '.hermes');
  const launcher = shellWord(join(hermesHome, 'plugins', 'open-artifacts', 'skills', 'open-artifacts', 'scripts', 'open-artifacts.mjs'));
  const skillsDir = shellWord(join(hermesHome, 'skills'));
  assert.equal(lines[3], `node ${launcher} skill install --command open-artifacts --dir ${skillsDir} --harness hermes`);
  assert.equal(after.steps[1]!.path, join(w.market, 'hermes'));
  assert.ok(!existsSync(join(w.userHome, '.hermes', 'plugins', 'open-artifacts')), 'the guide links nothing');

  // Linked and enabled: only the skill and the restart are left; turned off: enable again.
  link(join(w.market, 'hermes'), join(w.userHome, '.hermes', 'plugins', 'open-artifacts'));
  w.plant('hermes/enabled');
  const done = await guideFor(w.ctx, 'hermes');
  assert.deepEqual(stepCodes(done), ['guide-run', 'guide-restart-app']);
  w.plant('hermes/not-enabled');
  assert.deepEqual(commands(await guideFor(w.ctx, 'hermes')).slice(0, 2), ['hermes plugins enable open-artifacts', 'hermes config set plugins.entries.open-artifacts.allow_gateway_injection true']);
});

test('hermes: the guide removes the old name when it is there', async () => {
  const w = world({ programs: ['hermes'] });
  await runAgentAction(w.ctx, 'hermes', 'prepare');
  const dir = join(w.userHome, '.hermes', 'plugins', 'open-artifact');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'plugin.yaml'), 'name: open-artifact\nversion: 0.21.0\n');
  const lines = commands(await guideFor(w.ctx, 'hermes'));
  assert.ok(lines.includes('hermes plugins disable open-artifact'));
  assert.ok(lines.some((line) => line.startsWith('rm ') || line.startsWith('rmdir')));
});

// ---- prepare

test('prepare: assembles <home>/agent-plugins/<app> from this runtime, records it, says what to do next', async () => {
  const w = world({ programs: ['hermes'] });
  const result = await runAgentAction(w.ctx, 'hermes', 'prepare');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(result.steps.map((step) => step.label), ['step-assemble']);
  const folder = join(w.market, 'hermes');
  assert.deepEqual(filesUnder(folder).filter((file) => !file.startsWith('skills/open-artifacts/') || file.endsWith('runtime.json')), ['README.md', 'plugin.yaml', 'skills/open-artifacts/vendor/runtime.json']);
  assert.equal(readFileSync(join(folder, 'plugin.yaml'), 'utf8'), 'name: open-artifacts\nversion: 0.25.0\nkind: standalone\n');
  assert.deepEqual(readLedger(w.ctx).apps.hermes?.path, folder);
  assert.equal(readLedger(w.ctx).apps.hermes?.version, '0.25.0');
  assert.equal(readLedger(w.ctx).apps.hermes?.method, 'guide');
  assert.deepEqual(result.next, [{ code: 'prepared-follow-guide', args: { path: folder, command: 'open-artifacts agents guide hermes' } }]);
  assert.match(agentText(result.next[0]!), /ready at .*follow the steps \(open-artifacts agents guide hermes\)/);
  assert.deepEqual(result.app?.actions, ['install', 'guide'], 'nothing left to prepare');
  assert.deepEqual(w.calls, [], 'no command line runs');
  assert.deepEqual(readdirNames(w.market).sort(), ['hermes', 'installs.json']);

  const again = await runAgentAction(w.ctx, 'hermes', 'prepare');
  assert.equal(again.ok, false);
  assert.equal(again.error?.code, 'not_available');
  assert.match(again.error!.message, /the folder is current/);
});

function readdirNames(dir: string): string[] {
  return filesUnder(dir).map((file) => file.split('/')[0]!).filter((name, i, all) => all.indexOf(name) === i);
}

test('prepare: devin and zcode get their own folders; the others are not given one', async () => {
  const w = world({ programs: ['devin'] });
  mkdirSync(join(w.userHome, '.zcode'));
  assert.deepEqual((await statusOf(w, 'devin')).actions, ['install', 'guide', 'prepare']);
  assert.deepEqual((await statusOf(w, 'zcode')).actions, ['guide', 'prepare']);
  assert.equal((await runAgentAction(w.ctx, 'devin', 'prepare')).ok, true);
  assert.equal((await runAgentAction(w.ctx, 'zcode', 'prepare')).ok, true);
  assert.ok(existsSync(join(w.market, 'devin', 'plugin.json')));
  assert.ok(existsSync(join(w.market, 'zcode', '.zcode-plugin', 'plugin.json')));
  assert.deepEqual(Object.keys(readLedger(w.ctx).apps).sort(), ['devin', 'zcode']);
  assert.equal(readLedger(w.ctx).apps.devin?.method, 'guide', 'a folder for the steps by hand is not an install');
  assert.equal((await statusOf(w, 'devin')).plugin.state, 'absent');
  for (const id of ['pi', 'omp', 'opencode', 'orca', 'dsh']) {
    const result = await runAgentAction(w.ctx, id, 'prepare');
    assert.equal(result.error?.code, 'not_available', id);
  }
});

test('prepare: older folders are offered, a newer one is left alone', async () => {
  const w = world({ programs: ['hermes'] });
  await runAgentAction(w.ctx, 'hermes', 'prepare');
  assert.deepEqual((await statusOf(w, 'hermes', w.withVersion('0.25.1'))).actions, ['install', 'guide', 'prepare']);
  assert.deepEqual((await statusOf(w, 'hermes', w.withVersion('0.24.0'))).actions, ['install', 'guide']);
  // A folder whose manifest and runtime disagree is broken: offered.
  writeFileSync(join(w.market, 'hermes', 'skills', 'open-artifacts', 'vendor', 'runtime.json'), '{"version":"0.20.0"}');
  assert.deepEqual((await statusOf(w, 'hermes')).actions, ['install', 'guide', 'prepare']);
  const fixed = await runAgentAction(w.ctx, 'hermes', 'prepare');
  assert.equal(fixed.ok, true, JSON.stringify(fixed.error));
});

test('prepare: not offered for an app that is not here, nor without the plugin files', async () => {
  const w = world();
  assert.deepEqual((await statusOf(w, 'hermes')).actions, ['guide']);
  const refused = await runAgentAction(w.ctx, 'hermes', 'prepare');
  assert.equal(refused.error?.code, 'not_available');
  assert.equal(existsSync(w.market), false);

  const here = world({ programs: ['hermes'] });
  const bare: AgentsContext = { ...here.ctx, runtimeDir: null };
  const status = await statusOf(here, 'hermes', bare);
  assert.deepEqual(status.actions, ['guide']);
  assert.ok(codes(status).includes('runtime-incomplete'));
  assert.equal((await runAgentAction(bare, 'hermes', 'prepare')).error?.code, 'runtime_incomplete');
});

test('prepare: a copy that fails leaves the folder as it was; the daemon in it needs --restart-daemon', async () => {
  const w = world({ programs: ['hermes'] });
  await runAgentAction(w.ctx, 'hermes', 'prepare');
  const later = w.withVersion('0.25.1');
  const broken: AgentsContext = { ...later, copyTree: async () => Promise.reject(new Error('disk full')) };
  const failed = await runAgentAction(broken, 'hermes', 'prepare');
  assert.equal(failed.ok, false);
  assert.equal(failed.error?.code, 'copy_failed');
  assert.equal(readFileSync(join(w.market, 'hermes', 'plugin.yaml'), 'utf8').includes('0.25.0'), true);
  assert.deepEqual(readdirNames(w.market).sort(), ['hermes', 'installs.json'], 'no half-built folder is left');
  assert.equal(readLedger(w.ctx).apps.hermes?.version, '0.25.0', 'the ledger is not changed');

  const skill = join(w.market, 'hermes', 'skills', 'open-artifacts');
  w.daemon.alive = { pid: process.pid, version: '0.25.0', startedAt: '2026-12-05T10:00:00.000Z' };
  w.daemon.line = `/usr/local/bin/node ${join(skill, 'vendor', 'open-artifacts.mjs')} daemon run`;
  mkdirSync(join(skill, 'vendor'), { recursive: true });
  writeFileSync(join(skill, 'vendor', 'open-artifacts.mjs'), '');
  writeJsonAt(join(w.home, 'runtimes.json'), { runtimes: [{ dir: skill, version: '0.25.0', harness: 'daemon', seenAt: '2026-12-05T10:00:01.000Z' }] });
  const listed = await statusOf(w, 'hermes', later);
  assert.ok(codes(listed).includes('daemon-in-use'));
  const refused = await runAgentAction(later, 'hermes', 'prepare');
  assert.equal(refused.error?.code, 'daemon_in_use');
  assert.deepEqual(w.daemon.done, []);
  const done = await runAgentAction(later, 'hermes', 'prepare', { restartDaemon: true });
  assert.equal(done.ok, true, JSON.stringify(done.error));
  assert.deepEqual(w.daemon.done, ['stop', 'ensure']);
  assert.ok(done.next.some((next) => next.code === 'daemon-restarted'));
  assert.equal(readFileSync(join(w.market, 'hermes', 'plugin.yaml'), 'utf8').includes('0.25.1'), true);
});

test('prepare: the person’s alone, guide and list are anyone’s; update --all leaves a prepared folder alone', async () => {
  const w = world({ programs: ['hermes'] });
  const asked: Array<[PersonAct, string]> = [];
  const run = (sub: string, ...args: string[]): Promise<number> =>
    agentsCommand(sub, {
      args,
      out: () => undefined,
      personOnly: (act, command) => {
        asked.push([act, command]);
        throw new Error('refused');
      },
      context: () => w.ctx,
    });
  assert.equal(await run('guide', 'hermes', '--json'), 0);
  assert.equal(await run('list', '--json'), 0);
  assert.deepEqual(asked, []);
  await assert.rejects(run('prepare', 'hermes', '--restart-daemon'), /refused/);
  assert.deepEqual(asked, [['agent-plugin', 'open-artifacts agents prepare hermes --restart-daemon']]);
  assert.equal(existsSync(w.market), false, 'nothing was assembled');

  const out: unknown[] = [];
  const code = await agentsCommand('prepare', { args: ['hermes', '--json'], out: (value) => out.push(value), personOnly: () => undefined, context: () => w.ctx });
  assert.equal(code, 0);
  assert.equal((out[0] as { ok: boolean }).ok, true);
  await assert.rejects(agentsCommand('prepare', { args: [], out: () => undefined, personOnly: () => undefined, context: () => w.ctx }), /agents prepare <app>/);

  const batch = await updateAllAgents(w.withVersion('0.25.1'));
  assert.deepEqual(batch.results, [], 'an outdated prepared folder is not updated by --all');
});

// ---- Devin

test('devin: found by its command line, its .app or its folder; the plugin is never reported', async () => {
  const none = await statusOf(world(), 'devin');
  assert.equal(none.app.found, false);

  const cli = world({ programs: ['devin'] });
  const byCli = await statusOf(cli, 'devin');
  assert.equal(byCli.app.by, 'cli');
  assert.equal(byCli.plugin.state, 'absent');
  assert.ok(codes(byCli).includes('detection-unknown'));
  assert.equal(agentText(byCli.notes.find((note) => note.code === 'detection-unknown')!), 'Whether Devin has the plugin cannot be read from its files: check in the app.');

  const bundle = world();
  const byBundle = await statusOf(bundle, 'devin', withApps(bundle, 'Devin.app'));
  assert.equal(byBundle.app.by, 'bundle');
  assert.equal(byBundle.app.bundle, '/Applications/Devin.app');

  const folder = world();
  mkdirSync(join(folder.userHome, '.config', 'devin'), { recursive: true });
  assert.equal((await statusOf(folder, 'devin')).app.by, 'config');
});

test('devin: the guide offers the install, signs in, prepares the folder, installs it with --local and asks for trust', async () => {
  const w = world({ programs: ['devin'] });
  const folder = join(w.market, 'devin');
  const before = await guideFor(w.ctx, 'devin');
  assert.deepEqual(stepCodes(before), ['guide-use-install', 'guide-devin-login', 'guide-prepare', 'guide-run', 'guide-devin-trust']);
  assert.equal(before.steps[0]!.command, 'open-artifacts agents install devin');
  assert.equal(before.steps[1]!.command, 'devin auth login');
  assert.equal(before.steps[2]!.path, folder);
  assert.equal(before.steps[3]!.command, `devin plugins install --local ${shellWord(folder)}`);
  assert.equal(before.steps[3]!.path, folder);
  await runAgentAction(w.ctx, 'devin', 'prepare');
  assert.deepEqual(stepCodes(await guideFor(w.ctx, 'devin')), ['guide-use-install', 'guide-devin-login', 'guide-run', 'guide-devin-trust']);
  assert.equal(existsSync(join(w.userHome, '.config', 'devin')), false, 'nothing of Devin’s is touched');
});

// ---- Pi

test('pi: found by its command line or folder; installed current, outdated, old name, a local path', async () => {
  assert.equal((await statusOf(world(), 'pi')).app.found, false);

  const empty = world({ programs: ['pi'] });
  empty.plant('pi/no-packages');
  const none = await statusOf(empty, 'pi');
  assert.equal(none.plugin.state, 'absent');
  assert.deepEqual(none.actions, ['install', 'guide']);

  const w = world({ programs: ['pi'] });
  w.plant('pi/installed');
  const current = await statusOf(w, 'pi');
  assert.deepEqual(current.plugin, { state: 'current', version: '0.25.0', path: join(w.userHome, '.pi', 'agent', 'npm', 'node_modules', 'pi-open-artifacts'), source: 'npm', legacy: null });
  assert.equal((await statusOf(w, 'pi', w.withVersion('0.25.1'))).plugin.state, 'outdated');
  assert.equal((await statusOf(w, 'pi', w.withVersion('0.24.0'))).plugin.state, 'newer');

  const legacy = world({ programs: ['pi'] });
  legacy.plant('pi/legacy');
  const old = await statusOf(legacy, 'pi');
  assert.equal(old.plugin.state, 'legacy');
  assert.equal(old.plugin.version, '0.21.0');

  const both = world({ programs: ['pi'] });
  both.plant('pi/installed');
  both.plant('pi/legacy');
  writeJsonAt(join(both.userHome, '.pi', 'agent', 'settings.json'), { packages: ['npm:pi-open-artifact@0.21.0', 'npm:pi-open-artifacts'] });
  const twice = await statusOf(both, 'pi');
  assert.equal(twice.plugin.state, 'current');
  assert.deepEqual(twice.plugin.legacy, { version: '0.21.0', path: join(both.userHome, '.pi', 'agent', 'npm', 'node_modules', 'pi-open-artifact') });
  assert.ok(codes(twice).includes('legacy-also-installed'));

  const local = world({ programs: ['pi'] });
  const checkout = join(local.other, 'pi');
  writeJsonAt(join(checkout, 'package.json'), { name: 'pi-open-artifacts', version: '0.26.0' });
  writeJsonAt(join(local.userHome, '.pi', 'agent', 'settings.json'), { packages: [{ source: checkout, extensions: ['x'] }] });
  const dev = await statusOf(local, 'pi');
  assert.equal(dev.plugin.state, 'dev');
  assert.equal(dev.plugin.path, checkout);
  const relative = world({ programs: ['pi'] });
  writeJsonAt(join(relative.userHome, '.pi', 'agent', 'plugins-here', 'package.json'), { name: 'pi-open-artifacts', version: '0.26.0' });
  writeJsonAt(join(relative.userHome, '.pi', 'agent', 'settings.json'), { packages: ['./plugins-here'] });
  assert.equal((await statusOf(relative, 'pi')).plugin.state, 'dev', 'a relative path is from the settings file');
});

test('pi: a listed package whose folder is gone is broken; settings it cannot read say nothing; $PI_CODING_AGENT_DIR moves it', async () => {
  const w = world({ programs: ['pi'] });
  writeJsonAt(join(w.userHome, '.pi', 'agent', 'settings.json'), { packages: ['npm:pi-open-artifacts'] });
  const broken = await statusOf(w, 'pi');
  assert.equal(broken.plugin.state, 'broken');
  assert.ok(codes(broken).includes('broken-folder-missing'));

  const bad = world({ programs: ['pi'] });
  mkdirSync(join(bad.userHome, '.pi', 'agent'), { recursive: true });
  writeFileSync(join(bad.userHome, '.pi', 'agent', 'settings.json'), '{ not json');
  assert.equal((await statusOf(bad, 'pi')).plugin.state, 'absent');
  writeJsonAt(join(bad.userHome, '.pi', 'agent', 'settings.json'), { packages: [null, 4, {}, { source: 7 }, 'git:github.com/x/y', 'npm:@scope/other@1'] });
  assert.equal((await statusOf(bad, 'pi')).plugin.state, 'absent');

  const moved = world({ programs: ['pi'] });
  moved.plant('pi/installed');
  const target = join(moved.userHome, 'pi-agent');
  const ctx = { ...moved.ctx, env: { ...moved.ctx.env, PI_CODING_AGENT_DIR: target } };
  assert.equal((await statusOf(moved, 'pi', ctx)).plugin.state, 'absent');
  writeJsonAt(join(target, 'settings.json'), { packages: ['npm:pi-open-artifacts'] });
  writeJsonAt(join(target, 'npm', 'node_modules', 'pi-open-artifacts', 'package.json'), { name: 'pi-open-artifacts', version: '0.25.0' });
  assert.equal((await statusOf(moved, 'pi', ctx)).plugin.state, 'current');
});

test('pi: the guide installs this version (also over an older one), then removes the old name', async () => {
  const absent = world({ programs: ['pi'] });
  absent.plant('pi/no-packages');
  assert.deepEqual(commands(await guideFor(absent.ctx, 'pi')), ['open-artifacts agents install pi', 'pi install npm:pi-open-artifacts@0.25.0']);
  assert.deepEqual(stepCodes(await guideFor(absent.ctx, 'pi')), ['guide-use-install', 'guide-run', 'guide-restart-app']);

  const w = world({ programs: ['pi'] });
  w.plant('pi/installed');
  assert.deepEqual(commands(await guideFor(w.ctx, 'pi')), [], 'current: only the restart');
  assert.deepEqual(commands(await guideFor(w.withVersion('0.25.1'), 'pi')), ['open-artifacts agents update pi', 'pi install npm:pi-open-artifacts@0.25.1']);

  const legacy = world({ programs: ['pi'] });
  legacy.plant('pi/legacy');
  assert.deepEqual(commands(await guideFor(legacy.ctx, 'pi')), ['open-artifacts agents migrate pi', 'pi install npm:pi-open-artifacts@0.25.0', 'pi remove npm:pi-open-artifact']);
});

// ---- OpenCode

test('opencode: found by its command line or folder; installed (a JSONC config), pinned without its cache, bare name, a local folder', async () => {
  assert.equal((await statusOf(world(), 'opencode')).app.found, false);

  const empty = world({ programs: ['opencode'] });
  empty.plant('opencode/no-plugins');
  const none = await statusOf(empty, 'opencode');
  assert.deepEqual([none.app.found, none.plugin.state, none.actions], [true, 'absent', ['install', 'guide']]);

  const w = world({ programs: ['opencode'] });
  w.plant('opencode/installed');
  const current = await statusOf(w, 'opencode');
  assert.deepEqual(current.plugin, {
    state: 'current',
    version: '0.25.0',
    path: join(w.userHome, '.cache', 'opencode', 'npm', 'opencode-open-artifacts@0.25.0', '1796870587751', 'node_modules', 'opencode-open-artifacts'),
    source: 'npm',
    legacy: null,
  });
  assert.deepEqual(current.actions, ['uninstall', 'repair', 'guide']);
  assert.equal((await statusOf(w, 'opencode', w.withVersion('0.25.1'))).plugin.state, 'outdated');
  assert.equal((await statusOf(w, 'opencode', w.withVersion('0.24.0'))).plugin.state, 'newer');

  // The cache not there yet (OpenCode installs in the background): the spec says the version.
  const fresh = world({ programs: ['opencode'] });
  writeJsonAt(join(fresh.userHome, '.config', 'opencode', 'opencode.json'), { plugins: [{ package: 'opencode-open-artifacts@0.24.0', options: {} }] });
  assert.deepEqual([(await statusOf(fresh, 'opencode')).plugin.state, (await statusOf(fresh, 'opencode')).plugin.version], ['outdated', '0.24.0']);
  // A bare name has no version to read until the cache says: broken.
  writeJsonAt(join(fresh.userHome, '.config', 'opencode', 'opencode.json'), { plugins: ['opencode-open-artifacts'] });
  const bare = await statusOf(fresh, 'opencode');
  assert.deepEqual([bare.plugin.state, bare.actions], ['broken', ['repair', 'uninstall', 'guide']]);
  assert.ok(codes(bare).includes('broken-folder-missing'));
  // Another package of a similar name, and entries that are not specs, say nothing.
  writeJsonAt(join(fresh.userHome, '.config', 'opencode', 'opencode.json'), { plugins: [null, 4, {}, 'opencode-open-artifacts-x@1.0.0', 'github:someone/open-artifacts', '@scope/opencode-open-artifacts@1.0.0'] });
  assert.equal((await statusOf(fresh, 'opencode')).plugin.state, 'absent');

  const local = world({ programs: ['opencode'] });
  local.plant('opencode/dev');
  const dev = await statusOf(local, 'opencode');
  assert.deepEqual([dev.plugin.state, dev.plugin.version, dev.plugin.source, dev.actions], ['dev', '0.26.0', 'directory', ['guide']]);
  assert.equal(dev.plugin.path, join(local.userHome, '.config', 'opencode', 'local', 'opencode-open-artifacts'));
});

test('opencode: the config folder is $OPENCODE_CONFIG_DIR, else $XDG_CONFIG_HOME/opencode; the cache $XDG_CACHE_HOME/opencode; the first config file is the one', async () => {
  const w = world({ programs: ['opencode'] });
  const target = join(w.userHome, 'elsewhere');
  writeJsonAt(join(target, 'opencode.json'), { plugins: ['opencode-open-artifacts@0.25.0'] });
  const moved: AgentsContext = { ...w.ctx, env: { ...w.ctx.env, OPENCODE_CONFIG_DIR: target } };
  assert.equal((await statusOf(w, 'opencode', moved)).plugin.version, '0.25.0');
  assert.equal((await statusOf(w, 'opencode')).plugin.state, 'absent');

  const xdg = join(w.userHome, 'xdg');
  writeJsonAt(join(xdg, 'config', 'opencode', 'opencode.jsonc'), { plugins: ['opencode-open-artifacts@0.25.0'] });
  writeJsonAt(join(xdg, 'cache', 'opencode', 'npm', 'opencode-open-artifacts@0.25.0', '2', 'node_modules', 'opencode-open-artifacts', 'package.json'), { name: 'opencode-open-artifacts', version: '0.25.0' });
  const split: AgentsContext = { ...w.ctx, env: { ...w.ctx.env, XDG_CONFIG_HOME: join(xdg, 'config'), XDG_CACHE_HOME: join(xdg, 'cache') } };
  const status = await statusOf(w, 'opencode', split);
  assert.deepEqual([status.plugin.state, status.plugin.path], ['current', join(xdg, 'cache', 'opencode', 'npm', 'opencode-open-artifacts@0.25.0', '2', 'node_modules', 'opencode-open-artifacts')]);

  // `opencode.json` is read before `opencode.jsonc`, as `opencode plugin add` and `remove` do.
  writeJsonAt(join(xdg, 'config', 'opencode', 'opencode.json'), { plugins: [] });
  assert.equal((await statusOf(w, 'opencode', split)).plugin.state, 'absent');
});

test('opencode: only OpenCode 2 is offered an install; the note says so, the guide too', async () => {
  const w = world({ programs: ['opencode'] });
  const old: AgentsContext = { ...w.ctx, env: { ...w.ctx.env, FAKE_OPENCODE_VERSION: '1.14.2' } };
  const status = await statusOf(w, 'opencode', old);
  assert.deepEqual([status.app.found, status.plugin.state, status.actions], [true, 'absent', ['guide']]);
  assert.deepEqual(status.notes, [{ code: 'opencode-needs-v2', args: { version: '1.14.2' } }]);
  assert.deepEqual(stepCodes(await guideFor(old, 'opencode')), ['opencode-needs-v2']);
  const refused = await runAgentAction(old, 'opencode', 'install');
  assert.equal(refused.error?.code, 'not_available');
  assert.match(refused.error!.message, /OpenCode 2 is needed/);
  assert.deepEqual(w.calls.filter((call) => call.args[0] !== '--version'), []);
  // Two or more, with or without a `v`, and what cannot be read, are not stopped.
  for (const version of ['2.5.1', '3.0.0']) assert.equal((await statusOf(w, 'opencode', { ...w.ctx, env: { ...w.ctx.env, FAKE_OPENCODE_VERSION: version } })).notes.length, 0, version);
  const unreadable: AgentsContext = { ...w.ctx, exec: async () => ({ code: 1, stdout: '', stderr: 'boom' }) };
  assert.deepEqual((await statusOf(w, 'opencode', unreadable)).actions, ['install', 'guide']);
});

test('opencode: the guide adds this version, takes an older entry out first', async () => {
  const absent = world({ programs: ['opencode'] });
  absent.plant('opencode/no-plugins');
  assert.deepEqual(commands(await guideFor(absent.ctx, 'opencode')), ['open-artifacts agents install opencode', 'opencode plugin add opencode-open-artifacts@0.25.0']);
  assert.deepEqual(stepCodes(await guideFor(absent.ctx, 'opencode')), ['guide-use-install', 'guide-run', 'opencode-reload']);

  const w = world({ programs: ['opencode'] });
  w.plant('opencode/installed');
  assert.deepEqual(commands(await guideFor(w.ctx, 'opencode')), [], 'current: only what to do after');
  assert.deepEqual(commands(await guideFor(w.withVersion('0.25.1'), 'opencode')), [
    'open-artifacts agents update opencode',
    'opencode plugin remove opencode-open-artifacts@0.25.0',
    'opencode plugin add opencode-open-artifacts@0.25.1',
  ]);
});

// ---- OMP

test('omp: not found; installed (inferred layout) outdated, linked, old name', async () => {
  const none = world();
  assert.equal((await statusOf(none, 'omp')).app.found, false);

  const w = world({ programs: ['omp'] });
  w.plant('omp/installed');
  const outdated = await statusOf(w, 'omp');
  assert.equal(outdated.plugin.state, 'outdated');
  assert.equal(outdated.plugin.version, '0.24.2');
  assert.equal(outdated.plugin.source, 'npm');
  assert.deepEqual(outdated.actions, ['update', 'uninstall', 'repair', 'guide']);
  assert.deepEqual(commands(await guideFor(w.ctx, 'omp')), ['open-artifacts agents update omp', 'omp plugin install omp-open-artifacts@0.25.0']);

  const linked = world({ programs: ['omp'] });
  const checkout = join(linked.other, 'omp');
  writeJsonAt(join(checkout, 'package.json'), { name: 'omp-open-artifacts', version: '0.25.0' });
  writeJsonAt(join(linked.userHome, '.omp', 'plugins', 'package.json'), { dependencies: { 'omp-open-artifacts': `file:${checkout}` } });
  const dev = await statusOf(linked, 'omp');
  assert.equal(dev.plugin.state, 'dev');
  assert.equal(dev.plugin.version, '0.25.0');
  assert.deepEqual(stepCodes(await guideFor(linked.ctx, 'omp')), ['guide-dev-link']);

  const old = world({ programs: ['omp'] });
  writeJsonAt(join(old.userHome, '.omp', 'plugins', 'package.json'), { dependencies: { 'omp-open-artifact': '^0.21.0' } });
  writeJsonAt(join(old.userHome, '.omp', 'plugins', 'node_modules', 'omp-open-artifact', 'package.json'), { name: 'omp-open-artifact', version: '0.21.0' });
  assert.equal((await statusOf(old, 'omp')).plugin.state, 'legacy');
  assert.deepEqual(commands(await guideFor(old.ctx, 'omp')), ['open-artifacts agents migrate omp', 'omp plugin install omp-open-artifacts@0.25.0', 'omp plugin uninstall omp-open-artifact']);

  const empty = world({ programs: ['omp'] });
  mkdirSync(join(empty.userHome, '.omp', 'plugins'), { recursive: true });
  assert.equal((await statusOf(empty, 'omp')).plugin.state, 'absent');
  assert.deepEqual(commands(await guideFor(empty.ctx, 'omp')), ['open-artifacts agents install omp', 'omp plugin install omp-open-artifacts@0.25.0']);
  writeFileSync(join(empty.userHome, '.omp', 'plugins', 'package.json'), '[1,');
  assert.equal((await statusOf(empty, 'omp')).plugin.state, 'absent');
});

// ---- Orca

test('orca: macOS only, found by its .app; the lock file says what is installed', async () => {
  const none = world();
  assert.equal((await statusOf(none, 'orca', withApps(none))).app.found, false);

  const legacy = world();
  legacy.plant('orca/legacy');
  const ctx = withApps(legacy, 'Orca.app');
  const old = await statusOf(legacy, 'orca', ctx);
  assert.equal(old.app.by, 'bundle');
  assert.equal(old.plugin.state, 'legacy');
  assert.equal(old.plugin.version, '0.20.0');
  assert.equal(old.plugin.source, 'git');
  assert.deepEqual(old.actions, ['guide'], 'its command line is not in this .app');
  assert.ok(codes(old).includes('cli-not-found'));

  const installed = world();
  installed.plant('orca/installed');
  const current = await statusOf(installed, 'orca', withApps(installed, 'Orca.app'));
  assert.equal(current.plugin.state, 'current');
  assert.equal(current.plugin.version, '0.25.0');
  assert.ok(current.plugin.path?.endsWith(join('someone.open-artifacts', 'fedcba9876543210'.repeat(4))));
  assert.equal((await statusOf(installed, 'orca', { ...withApps(installed, 'Orca.app'), version: '0.26.0' })).plugin.state, 'outdated');

  // Another system: its folder is not known here, so the plugin is not looked for and the app is not found.
  const linux = { ...ctx, platform: 'linux' as const };
  const elsewhere = await statusOf(legacy, 'orca', linux);
  assert.equal(elsewhere.app.found, false);
  assert.equal(elsewhere.plugin.state, 'absent');
});

test('orca: a plugin whose folder or manifest is gone, a version that disagrees, a lock it cannot read', async () => {
  const w = world();
  w.plant('orca/installed');
  const ctx = withApps(w, 'Orca.app');
  const plugin = join(w.userHome, 'Library', 'Application Support', 'orca', 'plugins', 'someone.open-artifacts');
  const hash = 'fedcba9876543210'.repeat(4);
  writeFileSync(join(plugin, hash, 'orca-plugin.json'), '{"id":"open-artifacts","version":"0.24.0"}');
  const mismatch = await statusOf(w, 'orca', ctx);
  assert.equal(mismatch.plugin.state, 'broken');
  assert.ok(codes(mismatch).includes('broken-version-mismatch'));
  writeFileSync(join(plugin, hash, 'orca-plugin.json'), 'nope');
  assert.ok(codes(await statusOf(w, 'orca', ctx)).includes('broken-manifest-unreadable'));
  writeFileSync(join(plugin, 'current'), 'deadbeef');
  assert.ok(codes(await statusOf(w, 'orca', ctx)).includes('broken-folder-missing'));
  writeFileSync(join(plugin, '..', 'plugins.lock.json'), '{ "plugins": ');
  assert.equal((await statusOf(w, 'orca', ctx)).plugin.state, 'absent');
  writeFileSync(join(plugin, '..', 'plugins.lock.json'), JSON.stringify({ plugins: { 'x.open-artifacts': 5, 'y.other': { version: '1.0.0' } } }));
  assert.equal((await statusOf(w, 'orca', ctx)).plugin.state, 'absent');
});

test('orca: the guide adds it in Settings or with the pinned command line and approves; an old name is removed', async () => {
  const absent = world();
  mkdirSync(join(absent.userHome, 'Library', 'Application Support', 'orca'), { recursive: true });
  const ctx = withApps(absent, 'Orca.app');
  const added = await guideFor(ctx, 'orca');
  assert.deepEqual(stepCodes(added), ['guide-orca-add-plugin', 'guide-orca-running', 'guide-run', 'guide-orca-approve']);
  assert.equal(added.steps[0]!.args?.source, 'openartifactsai/open-artifacts-orca');
  assert.deepEqual(commands(added), ['orca plugin install openartifactsai/open-artifacts-orca@v0.25.0']);

  const legacy = world();
  legacy.plant('orca/legacy');
  const migrate = await guideFor(withApps(legacy, 'Orca.app'), 'orca');
  assert.deepEqual(stepCodes(migrate), ['guide-orca-add-plugin', 'guide-orca-running', 'guide-run', 'guide-orca-approve', 'guide-orca-remove-legacy']);
  assert.equal(migrate.steps.at(-1)!.command, 'orca plugin uninstall someone.open-artifact');
  assert.match(agentText(migrate.steps.at(-1)!), /Remove someone\.open-artifact \(the old name\).*orca plugin uninstall someone\.open-artifact/);

  const installed = world();
  installed.plant('orca/installed');
  const update = await guideFor({ ...withApps(installed, 'Orca.app'), version: '0.26.0' }, 'orca');
  assert.deepEqual(stepCodes(update), ['guide-orca-update-plugin', 'guide-orca-running', 'guide-run', 'guide-orca-approve']);
  assert.deepEqual(commands(update), ['orca plugin install openartifactsai/open-artifacts-orca@v0.26.0'], 'the pinned release installs over an older one');
});

// ---- ZCode

test('zcode: found by its folder or .app; the plugin is never reported; the guide adds the prepared folder as a marketplace', async () => {
  const absent = await statusOf(world(), 'zcode');
  assert.equal(absent.app.found, false);
  assert.ok(!codes(absent).includes('detection-unknown'), 'nothing to say about an app that is not here');
  const w = world();
  mkdirSync(join(w.userHome, '.zcode'));
  const status = await statusOf(w, 'zcode');
  assert.equal(status.app.by, 'config');
  assert.equal(status.plugin.state, 'absent');
  assert.ok(codes(status).includes('detection-unknown'));
  const bundle = world();
  assert.equal((await statusOf(bundle, 'zcode', withApps(bundle, 'ZCode.app'))).app.by, 'bundle');

  const folder = join(w.market, 'zcode');
  const before = await guideFor(w.ctx, 'zcode');
  assert.deepEqual(stepCodes(before), ['guide-prepare', 'guide-zcode-add-marketplace', 'guide-zcode-install', 'guide-zcode-grant']);
  assert.equal(before.steps[1]!.path, folder);
  assert.match(agentText(before.steps[1]!), /add the folder .* as a marketplace\.$/);
  await runAgentAction(w.ctx, 'zcode', 'prepare');
  assert.deepEqual(stepCodes(await guideFor(w.ctx, 'zcode')), ['guide-zcode-add-marketplace', 'guide-zcode-install', 'guide-zcode-grant']);
});

// ---- Doubao Work

const DOUBAO_ZIP = 'open-artifacts-doubao.zip';
/** A context on macOS (the only system Doubao Work's files are looked for on), with `DoubaoWork.app` when `app`. */
const onMac = (w: World, app = false, ctx: AgentsContext = w.ctx): AgentsContext => (app ? { ...withApps(w, 'DoubaoWork.app'), version: ctx.version, runtimeDir: ctx.runtimeDir } : { ...ctx, platform: 'darwin' });
const doubaoConfig = (w: World): string => join(w.userHome, 'Library', 'Application Support', 'DoubaoWork');
/** The SKILL.md front matter Doubao keeps for the plugin's skill, rendered by `version` (none: no `generated-by`). */
const doubaoFront = (version: string | null): string =>
  ['name: open-artifacts', 'description: "做幻灯片。Slides."', 'metadata:', '  display_name: Open Artifacts', '  display_description: "幻灯片"', ...(version ? [`  generated-by: open-artifacts ${version}`] : [])].join('\n');
/** The skill Doubao Work copies from an uploaded plugin, in the profile folder `profile`. */
function doubaoSkill(w: World, profile: string, version: string | null): string {
  const dir = join(doubaoConfig(w), profile, '.doubaowork', 'agent_mode', 'workspace', '.user_skills', 'open-artifacts');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), `---\n${doubaoFront(version)}\n---\n\n# Make an artifact\n`);
  return dir;
}

test('doubao: found by DoubaoWork.app or its folder on macOS; the plugin is the skill Doubao copied, at its generated-by version', async () => {
  const w = world();
  const absent = await statusOf(w, 'doubao', onMac(w));
  assert.deepEqual([absent.app.found, absent.method, absent.plugin.state], [false, 'cli', 'absent']);
  assert.deepEqual(absent.actions, ['guide'], 'not here: only its steps');
  assert.deepEqual(codes(absent), ['app-not-found']);

  // Found, but no dbx (nor npx) here: the steps by hand and the ZIP.
  const bundle = await statusOf(w, 'doubao', onMac(w, true));
  assert.deepEqual([bundle.app.by, bundle.app.bundle, bundle.app.cli], ['bundle', '/Applications/DoubaoWork.app', null]);
  assert.deepEqual(bundle.actions, ['guide', 'prepare']);
  assert.deepEqual(codes(bundle), ['cli-not-found']);
  assert.deepEqual(bundle.notes[0]!.args, { program: 'dbx' });
  assert.deepEqual(bundle.prepared, { path: join(w.market, 'doubao', DOUBAO_ZIP), state: 'missing', version: null, zip: true });
  mkdirSync(doubaoConfig(w), { recursive: true });
  // Doubao's other folders are not the plugin: a skill of another name, sessions, a file at the top.
  mkdirSync(join(doubaoConfig(w), 'Default', '.doubaowork', 'agent_mode', 'workspace', '.user_skills', 'oa-probe'), { recursive: true });
  writeFileSync(join(doubaoConfig(w), 'Local State'), '{}');
  const config = await statusOf(w, 'doubao', onMac(w));
  assert.deepEqual([config.app.by, config.plugin.state], ['config', 'absent']);

  const skill = doubaoSkill(w, 'Default', '0.25.0');
  const current = await statusOf(w, 'doubao', onMac(w));
  assert.deepEqual(current.plugin, { state: 'current', version: '0.25.0', path: skill, source: 'copy', legacy: null });
  assert.deepEqual(codes(current), ['cli-not-found'], 'nothing here replaces it: no note says so');
  assert.deepEqual(current.actions, ['guide', 'prepare'], 'installed at this version, and still a ZIP to make: it is only something to upload');

  const newer = onMac(w, false, w.withVersion('0.26.0'));
  const outdated = await statusOf(w, 'doubao', newer);
  assert.deepEqual([outdated.plugin.state, outdated.plugin.version], ['outdated', '0.25.0']);
  assert.deepEqual(outdated.actions, ['guide', 'prepare'], 'a newer ZIP to upload');

  // Another profile folder: Default is read first; alone, the other is read.
  doubaoSkill(w, 'Profile 1', '0.24.0');
  assert.equal((await statusOf(w, 'doubao', onMac(w))).plugin.version, '0.25.0');
  const other = world();
  const elsewhere = doubaoSkill(other, 'Profile 1', '0.24.0');
  assert.deepEqual([(await statusOf(other, 'doubao', onMac(other))).plugin.path, (await statusOf(other, 'doubao', onMac(other))).plugin.state], [elsewhere, 'outdated']);

  // A SKILL.md that does not say which version rendered it.
  const unread = world();
  const broken = doubaoSkill(unread, 'Default', null);
  const status = await statusOf(unread, 'doubao', onMac(unread));
  assert.equal(status.plugin.state, 'broken');
  assert.deepEqual(status.notes.find((n) => n.code === 'broken-manifest-unreadable')?.args, { path: join(broken, 'SKILL.md') });

  // Elsewhere, where Doubao Work keeps its files is not known: it is not looked for, and the note says so.
  for (const platform of ['win32', 'linux'] as const) {
    const there = await statusOf(w, 'doubao', { ...w.ctx, platform });
    assert.deepEqual([there.app.found, there.plugin.state, there.actions], [false, 'absent', ['guide']], platform);
    assert.deepEqual(codes(there), ['detection-other-system'], platform);
    assert.match(agentText(there.notes[0]!), /^Where Doubao Work keeps its files on this system is not known/);
  }
});

test('doubao: prepare writes the ZIP Doubao takes, from the plugin carried here and only it: no skill is added', async () => {
  const w = world();
  const ctx = onMac(w, true);
  const zip = join(w.market, 'doubao', DOUBAO_ZIP);
  const result = await runAgentAction(ctx, 'doubao', 'prepare');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.deepEqual(result.steps.map((step) => step.label), ['step-zip']);
  assert.deepEqual(result.next, [{ code: 'prepared-zip-follow-guide', args: { path: zip, command: 'open-artifacts agents guide doubao' } }]);
  assert.match(agentText(result.next[0]!), /^The plugin ZIP is ready at .*open-artifacts-doubao\.zip: follow the steps/);
  assert.deepEqual(filesUnder(join(w.market, 'doubao')), [DOUBAO_ZIP], 'the folder holds the ZIP alone');
  const bytes = readFileSync(zip);
  assert.deepEqual(doubaoZipProblems(bytes), []);
  assert.deepEqual(zipEntries(bytes).entries.map((entry) => entry.name).sort(), [
    'com.doubao/assets/plugin-icon.png',
    'plugin.json',
    'skills/open-artifacts/SKILL.md',
    'skills/open-artifacts/scripts/open-artifacts.mjs',
  ]);
  assert.ok(statSync(zip).size < 10_000, `${statSync(zip).size} bytes`);
  assert.deepEqual(readLedger(ctx).apps.doubao, { version: '0.25.0', method: 'guide', path: zip, at: readLedger(ctx).apps.doubao!.at });
  assert.deepEqual(w.calls, [], 'no command line runs');

  const after = await statusOf(w, 'doubao', ctx);
  assert.deepEqual(after.actions, ['guide'], 'the ZIP is there at this version');
  assert.equal(after.plugin.state, 'absent', 'a ZIP is not an install');
  const again = await runAgentAction(ctx, 'doubao', 'prepare');
  assert.equal(again.error?.code, 'not_available');
  // A newer runtime: the ZIP is older, and made again.
  const newer = onMac(w, true, w.withVersion('0.26.0'));
  assert.deepEqual((await statusOf(w, 'doubao', newer)).actions, ['guide', 'prepare']);
  assert.equal((await runAgentAction(newer, 'doubao', 'prepare')).ok, true);
  assert.equal(JSON.parse(readZip(readFileSync(zip), 100_000).get('plugin.json')!().toString('utf8')).version, '0.26.0');

  // The plugin carried here is whole: assembling it adds no skill either.
  const dest = join(w.userHome, 'assembled');
  await assemblePlugin(ctx, 'doubao', dest);
  assert.ok(!filesUnder(dest).some((file) => file.includes('vendor/') || file.endsWith('notes.json')), filesUnder(dest).join(', '));
});

test('doubao: a plugin Doubao would refuse is not zipped, and nothing is left', async () => {
  const w = world();
  const ctx = onMac(w, true);
  const manifest = join(w.runtimeDir, 'vendor', 'agent-plugins', 'doubao', 'plugin.json');
  writeFileSync(manifest, JSON.stringify({ ...JSON.parse(readFileSync(manifest, 'utf8')), name: 'Open Artifacts' }));
  const result = await runAgentAction(ctx, 'doubao', 'prepare');
  assert.equal(result.ok, false);
  assert.equal(result.error?.code, 'step_failed');
  assert.match(result.error!.message, /Zip the plugin\..*plugin\.json: name "Open Artifacts"/s);
  assert.equal(existsSync(join(w.market, 'doubao')), false);
  assert.equal(readLedger(ctx).apps.doubao, undefined);
});

test('doubao: the guide: a prompt for its agent, make the ZIP and upload it, then use it; once installed, update and remove', async () => {
  const w = world();
  const ctx = onMac(w, true);
  const zip = join(w.market, 'doubao', DOUBAO_ZIP);
  const first = await guideFor(ctx, 'doubao');
  assert.deepEqual(stepCodes(first), ['guide-doubao-prompt', 'guide-prepare-zip', 'guide-doubao-upload', 'guide-doubao-use', 'guide-doubao-runtime', 'guide-doubao-comments']);
  assert.deepEqual(first.steps[1], { code: 'guide-prepare-zip', args: { command: 'open-artifacts agents prepare doubao' }, command: 'open-artifacts agents prepare doubao', path: zip });
  assert.deepEqual(first.steps[2], { code: 'guide-doubao-upload', args: { path: zip }, path: zip });
  assert.equal(agentText(first.steps[2]!), `In Doubao Work, open 插件 · 技能 (Plugins · Skills) in the sidebar, the 插件 tab, then + 添加 (Add) at the top right → 上传插件 (Upload plugin), and choose ${zip}.`);
  assert.match(agentText(first.steps[4]!), /about 26 MB/);
  assert.match(agentText(first.steps[5]!), /「看评论」/);

  await runAgentAction(ctx, 'doubao', 'prepare');
  assert.deepEqual(stepCodes(await guideFor(ctx, 'doubao')), ['guide-doubao-prompt', 'guide-doubao-upload', 'guide-doubao-use', 'guide-doubao-runtime', 'guide-doubao-comments']);

  doubaoSkill(w, 'Default', '0.25.0');
  assert.deepEqual(stepCodes(await guideFor(ctx, 'doubao')), ['guide-doubao-prompt', 'guide-doubao-use', 'guide-doubao-runtime', 'guide-doubao-comments', 'guide-doubao-remove']);
  const newer = onMac(w, true, w.withVersion('0.26.0'));
  const update = await guideFor(newer, 'doubao');
  assert.deepEqual(stepCodes(update), ['guide-doubao-prompt', 'guide-prepare-zip', 'guide-doubao-update', 'guide-doubao-use', 'guide-doubao-runtime', 'guide-doubao-comments', 'guide-doubao-remove']);
  assert.equal(update.steps[2]!.path, zip);
  // Elsewhere, only the steps by hand (Doubao Work is looked for on macOS only).
  assert.ok(!stepCodes(await guideFor({ ...w.ctx, platform: 'linux' }, 'doubao')).includes('guide-doubao-prompt'));
});

// ---- the list

test('the list carries all eighteen apps in order and reads only; the steps by hand come after the actions', async () => {
  const w = world({ programs: ['hermes', 'devin', 'pi'] });
  const report = await listAgents(w.ctx);
  assert.deepEqual(report.apps.map((app) => [app.id, app.method]), [
    ['claude-code', 'cli'],
    ['codex', 'cli'],
    ['copilot', 'cli'],
    ['grok', 'cli'],
    ['workbuddy', 'cli'],
    ['cursor', 'copy'],
    ['antigravity', 'copy'],
    ['hermes', 'cli'],
    ['devin', 'cli'],
    ['pi', 'cli'],
    ['omp', 'cli'],
    ['opencode', 'cli'],
    ['dsh', 'cli'],
    ['orca', 'cli'],
    ['zcode', 'guide'],
    ['doubao', 'cli'],
    ['kimi', 'cli'],
    ['minimax', 'copy'],
  ]);
  const actions = Object.fromEntries(report.apps.map((app) => [app.id, app.actions]));
  assert.deepEqual(actions.hermes, ['install', 'guide', 'prepare'], 'the main action is the install');
  assert.deepEqual(actions.devin, ['install', 'guide', 'prepare']);
  assert.deepEqual(actions.pi, ['install', 'guide']);
  for (const id of ['workbuddy', 'omp', 'opencode', 'dsh', 'orca', 'zcode', 'doubao', 'kimi']) assert.deepEqual(actions[id], ['guide'], `${id} is not here: only its steps`);
  assert.deepEqual(report.apps.filter((app) => app.actions.includes('prepare')).map((app) => app.id), ['hermes', 'devin']);
  assert.equal(existsSync(w.home), false, 'the Open Artifacts home is not made');
  assert.deepEqual(w.calls, []);
  assert.deepEqual(report.apps.filter((app) => codes(app).includes('guide-only')).map((app) => app.id), ['zcode'], 'only ZCode is set up by hand alone');
});
