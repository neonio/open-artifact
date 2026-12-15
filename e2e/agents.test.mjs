// `open-artifacts agents`, through the built command line (`skills/open-artifacts/scripts/open-artifacts.mjs`), on a
// throwaway HOME and Open Artifacts home, with fake `claude`, `codex`, `copilot` and `grok` on PATH
// (`lib/fake-agent-bin.mjs`: they record their argv and write their registries the way the real ones do). No real
// agent app, no login shell, no `.app` folder and no daemon is involved.
//
//  (a) `agents list --json`: every app absent, the four command lines found, nothing written.
//  (b) install into the four `cli` apps from an older runtime, then `update --all` from the built one: each runs its
//      app's commands, and the plugin the app runs is the built skill's, byte for byte.
//  (c) Cursor and Antigravity (copy): the folder in their plugin folder, with its install mark.
//  (d) uninstall everything: the apps' registries are empty again and the managed folder holds nothing of theirs.
//  (e) migrate from the name before 0.23 (Codex from a checkout, Cursor copied by hand) and remove a leftover old
//      marketplace (Claude Code).
//  (f) skills: a global whole copy, a light project copy (`--light`) that runs it by a `~` path, linked from the
//      project's `.claude/skills` (`--link`), list (every global folder, installed or not; the project's links) and
//      remove (the copy and its link); then a project with no `--light`, which gets a whole copy with its runtime.
//  (g) inside an agent session (CLAUDECODE set) every change is refused and nothing is changed.
//  (h) `agents prepare hermes` assembles <home>/agent-plugins/hermes (the built wrapper, its skill, byte for byte), the guide
//      names it, a link to it makes the plugin `current` and `managed`, and `doctor --harness hermes` reads the same.
//  (i) the apps that can also be set up by hand, found from their files: Pi (settings.json + its npm folder), OMP
//      (inferred layout), Orca (its lock file; macOS), and Devin and ZCode, whose plugin is never reported; without their
//      command lines only the guide is offered. Then with fake `hermes`, `pi`, `omp` and `devin` on PATH (and a fake OpenCode,
//      version 1 first: refused with `opencode-needs-v2`; then 2: installed, updated by removing the old entry, uninstalled) (and, on
//      macOS, fake `Orca.app` and `DeepSeek Harness.app` with their command lines inside): `update --all` updates OMP;
//      Hermes is uninstalled and installed again (linked, turned on, its skill rendered by the real node from the
//      linked plugin); Pi reinstalled pinned; Devin refused signed out (`sign_in_first`), then installed and shown from
//      the ledger; Orca refused while not running (`app_not_running`), then migrated once `--approve` gives the
//      fingerprint it asked for; DeepSeek Harness installed into its desktop profile, with no check that the app is
//      quit, and told to reopen it; npm's dsh on PATH, without the app, installs into the web profile.
//  (j) WorkBuddy, whose command line is only the one inside its `.app`: a `codebuddy` on PATH is not it; a fake one named
//      by OPEN_ARTIFACTS_WORKBUDDY_BIN (it runs only with CODEBUDDY_FORCE_LITE_WB_BUNDLE=1 and CODEBUDDY_CONFIG_DIR),
//      with a `product.json` beside it naming its folder: signed out, the install is `app_signed_out`; then install from
//      an older runtime (current for it), the list from the built one (outdated), update (the plugin it runs carries
//      the skill at its root, no `skills/` folder), uninstall.
//  (k) Doubao Work (macOS; elsewhere it is not looked for): found by its .app, `agents prepare doubao` writes
//      <home>/agent-plugins/doubao/open-artifacts-doubao.zip alone (the built plugin zipped, small, no whole skill), the
//      guide names it and gives the prompt for Doubao's agent (the built entry, quoted), and the skill Doubao copies from
//      it (`.user_skills/open-artifacts/SKILL.md`) is the plugin, `current` at the built version (doctor reads the same),
//      then `outdated`. Then with a fake Doubao Dev CLI named by OPEN_ARTIFACTS_DBX_BIN (every other run of the suite
//      names one that is not there, so no real npx runs dbx): install signed out begins a sign-in (the page and its code;
//      the device code never printed), and once approved the next run completes it and uploads a new personal plugin
//      (pending until Doubao's copy shows it); then from a ledger that knows nothing, inside a Doubao Work session
//      (DOUBAO_OFFICE_AGENT_NAME, MCP_VM_CONVERSATION_ID), `update doubao` runs (the guard's one exception), finds the
//      plugin by its display name and uploads its next version, while `install claude-code` and `prepare doubao` are
//      refused there.
//  (l) Kimi Work (macOS; elsewhere it is not looked for), whose command line is only the one inside its `.app` (a fake
//      `Kimi.app` with `kimi-daimon` and the Node.js it runs with): install from an older runtime registers
//      <home>/agent-plugins/kimi in Kimi's Personal market (the fake runs only with DAIMON_BUNDLE_NODE_BIN; pending
//      until the person installs it there), the person's click installs it (current for that runtime), the list from
//      the built one says outdated, update registers it again at the built version (pending until Update is clicked),
//      and the copy Kimi then runs is the built plugin: kimi.plugin.json and the skill at its root, no `skills/`. No
//      uninstall is offered; inside a Kimi Work chat (KIMI_CODE_SESSION_ID) an install is refused.
//  (m) MiniMax Code (copy), found by a fake `MiniMax Code.app` (macOS) or its data folder `~/.minimax`: install from an
//      older runtime copies the light plugin into ~/.minimax/plugins/open-artifacts, the list from the built one says
//      outdated, update puts the built plugin there (the skill's `vendor/agent-plugins/minimax`, which is
//      `dist/plugins/minimax`, byte for byte, plus the install mark, with no MiniMax problem), and uninstall removes it; the folders built and set aside go in ~/.minimax, never in
//      plugins/ (MiniMax Code loads every folder there), and none is left. A data folder named by MINIMAX_DATA_DIR is
//      used instead.
//
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { doubaoZipBytes, doubaoZipProblems } from '../packages/daemon/src/doubao-package.ts';
import { miniMaxPluginProblems } from '../packages/daemon/src/minimax-package.ts';
import { unpackEntrySync, zipEntries } from '../packages/server-sdk/src/zip.ts';
import { run } from './lib/cli.mjs';
import { approveDbxSignIn, clickKimiInstall, readDbxState } from './lib/fake-agent-apps.mjs';
import { removeTmp, repoRoot, tmpDir } from './lib/target.mjs';

const T = { timeout: 180000 };
const SKILL = path.join(repoRoot, 'skills', 'open-artifacts');
const CLI = path.join(SKILL, 'scripts', 'open-artifacts.mjs');
const FAKE = path.join(repoRoot, 'e2e', 'lib', 'fake-agent-bin.mjs');
const skip =
  process.platform === 'win32'
    ? 'the fake command lines are shell scripts'
    : !fs.existsSync(CLI) || !['claude-code', 'minimax'].every(name => fs.existsSync(path.join(SKILL, 'vendor', 'agent-plugins', name)))
      ? 'not built (npm run build, node scripts/build-skill.mjs)'
      : false;

const version = skip ? '0.0.0' : JSON.parse(fs.readFileSync(path.join(SKILL, 'vendor', 'runtime.json'), 'utf8')).version;
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const writeJson = (file, value) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value, null, 2));
};
/** Every file under `dir` (relative, `/`-separated) with its bytes' sha256, sorted. */
const treeOf = dir =>
  fs
    .readdirSync(dir, { recursive: true })
    .filter(file => fs.lstatSync(path.join(dir, file)).isFile())
    .map(file => `${file.split(path.sep).join('/')} ${createHash('sha256').update(fs.readFileSync(path.join(dir, file))).digest('hex')}`)
    .sort();

describe('open-artifacts agents', { skip }, () => {
  let root;
  let home;
  let oaHome;
  let log;
  let oldRuntime;
  let env;

  /** The built command line with the world's environment (`extra` added). */
  const agents = async (args, extra = {}) => {
    const result = await run(CLI, ['agents', ...args], { cwd: root, env: { ...env, ...extra }, timeout: 120000 });
    return result;
  };
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line)) : []);
  const callLines = () => calls().map(c => `${c.app} ${c.args.join(' ')}`);
  const clearCalls = () => fs.rmSync(log, { force: true });
  const appOf = (report, id) => report.apps.find(a => a.id === id);
  const market = () => path.join(oaHome, 'agent-plugins');

  before(() => {
    root = tmpDir('agents');
    home = path.join(root, 'home');
    oaHome = path.join(root, 'oa-home');
    log = path.join(root, 'calls.jsonl');
    const bin = path.join(root, 'bin');
    fs.mkdirSync(home, { recursive: true });
    fs.mkdirSync(bin, { recursive: true });
    for (const app of ['claude', 'codex', 'copilot', 'grok']) {
      const file = path.join(bin, app);
      fs.writeFileSync(file, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE)} ${app} "$@"\n`);
      fs.chmodSync(file, 0o755);
    }
    // An older runtime: the built skill's plugin files, with an older version (the skill's own entries, small).
    oldRuntime = path.join(root, 'old-runtime');
    fs.mkdirSync(path.join(oldRuntime, 'vendor'), { recursive: true });
    fs.cpSync(path.join(SKILL, 'vendor', 'agent-plugins'), path.join(oldRuntime, 'vendor', 'agent-plugins'), { recursive: true });
    fs.writeFileSync(path.join(oldRuntime, 'vendor', 'runtime.json'), JSON.stringify({ version: '0.24.0' }));
    fs.copyFileSync(path.join(SKILL, 'SKILL.md'), path.join(oldRuntime, 'SKILL.md'));
    for (const [wrapper, manifest] of [['claude-code', '.claude-plugin/plugin.json'], ['codex', 'plugin.json'], ['copilot', 'plugin.json'], ['grok', '.grok-plugin/plugin.json'], ['workbuddy', '.codebuddy-plugin/plugin.json'], ['kimi', 'kimi.plugin.json'], ['cursor', '.cursor-plugin/plugin.json'], ['antigravity', 'plugin.json'], ['minimax', '.minimax-plugin/plugin.json']]) {
      const file = path.join(oldRuntime, 'vendor', 'agent-plugins', wrapper, manifest);
      fs.writeFileSync(file, JSON.stringify({ ...readJson(file), version: '0.24.0' }, null, 2));
    }
    // Only what the suite gives: no agent session, no real home, no login shell, no /Applications.
    env = {
      HOME: home,
      PATH: [bin, path.dirname(process.execPath), '/usr/bin', '/bin'].join(path.delimiter),
      TMPDIR: process.env.TMPDIR ?? '/tmp',
      OPEN_ARTIFACTS_HOME: oaHome,
      OPEN_ARTIFACTS_PORT: '47391',
      OPEN_ARTIFACTS_APP_HOME: home,
      OPEN_ARTIFACTS_AGENTS_LOGIN_SHELL: 'off',
      OPEN_ARTIFACTS_AGENTS_APP_DIRS: '',
      OPEN_ARTIFACTS_AGENTS_BIN_DIRS: '',
      OPEN_ARTIFACTS_RUNTIME_UPDATE: 'bundled',
      // No dbx: the npx beside this node would run the real one (case k names a fake).
      OPEN_ARTIFACTS_DBX_BIN: path.join(root, 'no-dbx'),
      FAKE_AGENT_LOG: log,
    };
  });
  after(removeTmp);

  it('(a) lists every app as absent, finds the four command lines, and writes nothing', T, async () => {
    const result = await agents(['list', '--json']);
    assert.equal(result.code, 0, result.stderr);
    const report = result.json;
    assert.equal(report.version, version);
    assert.deepEqual(report.apps.map(a => a.id), ['claude-code', 'codex', 'copilot', 'grok', 'workbuddy', 'cursor', 'antigravity', 'hermes', 'devin', 'pi', 'omp', 'opencode', 'dsh', 'orca', 'zcode', 'doubao', 'kimi', 'minimax']);
    for (const id of ['claude-code', 'codex', 'copilot', 'grok']) {
      const app = appOf(report, id);
      assert.equal(app.app.by, 'cli', id);
      assert.equal(app.plugin.state, 'absent', id);
      assert.deepEqual(app.actions, ['install'], id);
    }
    assert.equal(appOf(report, 'cursor').app.found, false);
    assert.equal(appOf(report, 'minimax').app.found, false);
    assert.equal(report.node.ok, true);
    assert.deepEqual(calls(), [], 'no app command line runs for the list');
    assert.equal(fs.existsSync(oaHome), false, 'the Open Artifacts home is not made');
    const text = await agents(['list']);
    assert.match(text.stdout, /Claude Code \[claude-code\] {2}absent/);
  });

  it('(b) installs into the four cli apps, then update --all brings them to the built runtime', T, async () => {
    for (const id of ['claude-code', 'codex', 'copilot', 'grok']) {
      const result = await agents(['install', id, '--json'], { OPEN_ARTIFACTS_AGENTS_RUNTIME: oldRuntime });
      assert.equal(result.code, 0, `${id}: ${result.stdout}${result.stderr}`);
      assert.equal(result.json.ok, true, id);
      assert.equal(result.json.app.plugin.state, 'current', id);
      assert.equal(result.json.app.plugin.version, '0.24.0', id);
    }
    assert.deepEqual(callLines(), [
      `claude plugin marketplace add ${market()} --json`,
      'claude plugin install open-artifacts@open-artifacts --json',
      `codex plugin marketplace add ${market()}`,
      'codex plugin add open-artifacts@open-artifacts --json',
      `copilot plugin marketplace add ${market()}`,
      'copilot plugin install open-artifacts@open-artifacts',
      `grok plugin install ${path.join(market(), 'grok')} --trust`,
    ]);
    assert.deepEqual(Object.keys(readJson(path.join(market(), 'installs.json')).apps).sort(), ['claude-code', 'codex', 'copilot', 'grok']);

    const listed = (await agents(['list', '--json'])).json;
    for (const id of ['claude-code', 'codex', 'copilot', 'grok']) assert.equal(appOf(listed, id).plugin.state, 'outdated', id);

    clearCalls();
    const batch = await agents(['update', '--all', '--json']);
    assert.equal(batch.code, 0, batch.stdout + batch.stderr);
    assert.deepEqual(batch.json.results.map(r => [r.app.id, r.ok, r.app.plugin.version]), [
      ['claude-code', true, version],
      ['codex', true, version],
      ['copilot', true, version],
      ['grok', true, version],
    ]);
    assert.deepEqual(callLines(), [
      'claude plugin update open-artifacts@open-artifacts --json',
      'codex plugin add open-artifacts@open-artifacts --json',
      'grok plugin uninstall open-artifacts',
      `grok plugin install ${path.join(market(), 'grok')} --trust`,
    ]);
    // What the app runs is the built skill.
    const claudePlugin = readJson(path.join(home, '.claude', 'plugins', 'installed_plugins.json')).plugins['open-artifacts@open-artifacts'][0].installPath;
    assert.equal(readJson(path.join(claudePlugin, 'skills', 'open-artifacts', 'vendor', 'runtime.json')).version, version);
    assert.equal(fs.readFileSync(path.join(claudePlugin, 'skills', 'open-artifacts', 'SKILL.md'), 'utf8'), fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8'));
    assert.equal(readJson(path.join(market(), 'copilot', 'plugin.json')).version, version);
  });

  it('(c) copies the plugin folder into Cursor and Antigravity', T, async () => {
    fs.mkdirSync(path.join(home, '.cursor'), { recursive: true });
    fs.mkdirSync(path.join(home, '.gemini', 'config'), { recursive: true });
    for (const [id, folder, manifest] of [
      ['cursor', path.join(home, '.cursor', 'plugins', 'local', 'open-artifacts'), '.cursor-plugin/plugin.json'],
      ['antigravity', path.join(home, '.gemini', 'config', 'plugins', 'open-artifacts'), 'plugin.json'],
    ]) {
      const result = await agents(['install', id, '--json']);
      assert.equal(result.code, 0, result.stdout + result.stderr);
      assert.equal(readJson(path.join(folder, manifest)).version, version);
      assert.equal(readJson(path.join(folder, '.open-artifacts-install.json')).version, version);
      assert.equal(readJson(path.join(folder, 'skills', 'open-artifacts', 'vendor', 'runtime.json')).version, version);
      assert.equal(result.json.app.plugin.source, 'managed');
    }
  });

  it('(d) uninstalls everything: the registries are empty again', T, async () => {
    clearCalls();
    for (const id of ['claude-code', 'codex', 'copilot', 'grok', 'cursor', 'antigravity']) {
      const result = await agents(['uninstall', id, '--json']);
      assert.equal(result.code, 0, `${id}: ${result.stdout}${result.stderr}`);
      assert.equal(result.json.app.plugin.state, 'absent', id);
    }
    assert.deepEqual(readJson(path.join(home, '.claude', 'plugins', 'installed_plugins.json')).plugins, {});
    assert.deepEqual(readJson(path.join(home, '.claude', 'plugins', 'known_marketplaces.json')), {});
    assert.equal(readJson(path.join(home, '.copilot', 'settings.json')).enabledPlugins['open-artifacts@open-artifacts'], false);
    assert.deepEqual(readJson(path.join(home, '.grok', 'installed-plugins', 'registry.json')).repos, {});
    assert.ok(!fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8').includes('open-artifacts'));
    assert.deepEqual(fs.readdirSync(market()).sort(), ['installs.json']);
    assert.deepEqual(readJson(path.join(market(), 'installs.json')).apps, {});
    assert.equal(fs.existsSync(path.join(home, '.cursor', 'plugins', 'local', 'open-artifacts')), false);
  });

  it('(e) migrates from the old name and removes a leftover old marketplace', T, async () => {
    // Codex: the old name from a checkout's marketplace, cached.
    const checkout = path.join(root, 'checkout', 'dist', 'plugins');
    fs.mkdirSync(path.join(checkout, '.agents', 'plugins'), { recursive: true });
    fs.writeFileSync(path.join(checkout, '.agents', 'plugins', 'marketplace.json'), JSON.stringify({ name: 'open-artifact', plugins: [{ name: 'open-artifact', source: { source: 'local', path: './codex' } }] }));
    fs.mkdirSync(path.join(checkout, 'codex'), { recursive: true });
    fs.writeFileSync(path.join(checkout, 'codex', 'plugin.json'), JSON.stringify({ name: 'open-artifact', version: '0.21.0' }));
    const fake = (app, ...args) => run(FAKE, [app, ...args], { env: { HOME: home, PATH: env.PATH } });
    assert.equal((await fake('codex', 'plugin', 'marketplace', 'add', checkout)).code, 0);
    assert.equal((await fake('codex', 'plugin', 'add', 'open-artifact@open-artifact')).code, 0);
    // Claude Code: only the old marketplace is left.
    fs.mkdirSync(path.join(checkout, '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(checkout, '.claude-plugin', 'marketplace.json'), JSON.stringify({ name: 'open-artifact', plugins: [] }));
    assert.equal((await fake('claude', 'plugin', 'marketplace', 'add', checkout)).code, 0);
    // Cursor: the old folder copied by hand.
    const oldCursor = path.join(home, '.cursor', 'plugins', 'local', 'open-artifact');
    fs.mkdirSync(path.join(oldCursor, '.cursor-plugin'), { recursive: true });
    fs.writeFileSync(path.join(oldCursor, '.cursor-plugin', 'plugin.json'), JSON.stringify({ name: 'open-artifact', version: '0.18.0' }));

    const listed = (await agents(['list', '--json'])).json;
    assert.equal(appOf(listed, 'codex').plugin.state, 'legacy');
    assert.deepEqual(appOf(listed, 'codex').actions, ['migrate', 'remove-legacy']);
    assert.equal(appOf(listed, 'claude-code').plugin.state, 'absent');
    assert.ok(appOf(listed, 'claude-code').notes.some(n => n.code === 'legacy-leftover'));
    assert.equal(appOf(listed, 'cursor').plugin.state, 'legacy');

    clearCalls();
    const codex = await agents(['migrate', 'codex', '--json']);
    assert.equal(codex.code, 0, codex.stdout + codex.stderr);
    assert.equal(codex.json.app.plugin.state, 'current');
    assert.equal(codex.json.app.plugin.legacy, null);
    assert.deepEqual(callLines(), [
      'codex plugin remove open-artifact@open-artifact --json',
      'codex plugin marketplace remove open-artifact',
      `codex plugin marketplace add ${market()}`,
      'codex plugin add open-artifacts@open-artifacts --json',
    ]);
    const claude = await agents(['remove-legacy', 'claude-code', '--json']);
    assert.equal(claude.code, 0, claude.stdout + claude.stderr);
    assert.deepEqual(readJson(path.join(home, '.claude', 'plugins', 'known_marketplaces.json')), {});
    const cursor = await agents(['migrate', 'cursor', '--json']);
    assert.equal(cursor.code, 0, cursor.stdout + cursor.stderr);
    assert.equal(fs.existsSync(oldCursor), false);
    assert.ok(fs.existsSync(path.join(home, '.cursor', 'plugins', 'local', 'open-artifacts', '.open-artifacts-install.json')));
  });

  it('(f) installs the skill globally and into projects (light, and a whole copy by default), lists and removes it', T, async () => {
    const global = path.join(home, '.agents', 'skills', 'open-artifacts');
    const installed = await agents(['skill', 'install', '--global', '--json']);
    assert.equal(installed.code, 0, installed.stdout + installed.stderr);
    assert.equal(readJson(path.join(global, 'vendor', 'runtime.json')).version, version);
    assert.ok(fs.existsSync(path.join(global, 'scripts', 'open-artifacts.mjs')));
    const project = path.join(root, 'project');
    fs.mkdirSync(project);
    const light = await agents(['skill', 'install', '--project', project, '--link', '.claude/skills', '--light', '--json']);
    assert.equal(light.code, 0, light.stdout + light.stderr);
    // .claude/skills/open-artifacts is a relative link to the copy (a junction on Windows).
    const link = path.join(project, '.claude', 'skills', 'open-artifacts');
    assert.ok(fs.lstatSync(link).isSymbolicLink(), 'no link in .claude/skills');
    assert.equal(fs.realpathSync(link), fs.realpathSync(path.join(project, '.agents', 'skills', 'open-artifacts')));
    if (process.platform !== 'win32') assert.equal(fs.readlinkSync(link), path.join('..', '..', '.agents', 'skills', 'open-artifacts'));
    assert.deepEqual(light.json.skill.links, ['.claude/skills']);
    const skillFile = fs.readFileSync(path.join(project, '.agents', 'skills', 'open-artifacts', 'SKILL.md'), 'utf8');
    assert.match(skillFile, /^generated-by: open-artifacts /m);
    assert.ok(skillFile.includes('node "$HOME/.agents/skills/open-artifacts/scripts/open-artifacts.mjs"'));
    assert.ok(!skillFile.includes(home));
    const listed = (await agents(['skill', 'list', '--json'])).json;
    assert.deepEqual(listed.skills.map(s => [s.scope, s.form, s.state]), [['global', 'full', 'current'], ['project', 'light', 'current']]);
    assert.deepEqual(listed.mcp.args, [path.join(global, 'scripts', 'open-artifacts.mjs'), 'mcp']);
    // Every global folder with the copy in it, by its place in skills; the project copy with its project.
    assert.equal(listed.skillTargets[0].id, 'default');
    assert.equal(listed.skillTargets[0].skill, 0);
    assert.ok(listed.skillTargets.slice(1).every(t => t.skill === null && t.title), JSON.stringify(listed.skillTargets));
    assert.deepEqual(listed.skills[1].project, { dir: project, display: listed.skills[1].project.display, subdir: '.agents/skills' });
    assert.deepEqual(listed.skills[1].links, ['.claude/skills']);
    assert.equal(listed.skillUpdates, 0);
    const text = await agents(['skill', 'list']);
    assert.match(text.stdout, /^ {2}~\/\.agents\/skills \(shared\) {2}current /m);
    assert.match(text.stdout, /^ {2}\S+ \(Claude Code\) {2}not installed$/m);
    assert.match(text.stdout, /^Projects:\n {2}\S+ \(\.agents\/skills, linked from \.claude\/skills\) {2}current \S+, light$/m);
    const removed = await agents(['skill', 'remove', path.join(project, '.agents', 'skills', 'open-artifacts'), '--json']);
    assert.equal(removed.code, 0, removed.stdout + removed.stderr);
    assert.equal(fs.existsSync(path.join(project, '.agents', 'skills', 'open-artifacts')), false);
    assert.throws(() => fs.lstatSync(link), /ENOENT/, 'the link is still there');
    // With no --light, a project gets a whole copy, its runtime with it.
    const whole = path.join(root, 'project-whole');
    fs.mkdirSync(whole);
    const full = await agents(['skill', 'install', '--project', whole, '--json']);
    assert.equal(full.code, 0, full.stdout + full.stderr);
    assert.equal(full.json.skill.form, 'full');
    assert.equal(readJson(path.join(whole, '.agents', 'skills', 'open-artifacts', 'vendor', 'runtime.json')).version, version);
    assert.match((await agents(['skill', 'list'])).stdout, /^Projects:\n {2}\S+ \(\.agents\/skills\) {2}current \S+, full$/m);
    const gone = await agents(['skill', 'remove', path.join(whole, '.agents', 'skills', 'open-artifacts'), '--json']);
    assert.equal(gone.code, 0, gone.stdout + gone.stderr);
    assert.equal(fs.existsSync(path.join(whole, '.agents', 'skills', 'open-artifacts')), false);
  });

  it('(g) refuses every change inside an agent session; the list and the guide still answer', T, async () => {
    clearCalls();
    const before = fs.readFileSync(path.join(market(), 'installs.json'), 'utf8');
    for (const args of [['install', 'grok'], ['uninstall', 'codex'], ['update', '--all'], ['skill', 'install', '--global']]) {
      const result = await agents(args, { CLAUDECODE: '1' });
      assert.equal(result.code, 1, args.join(' '));
      assert.match(result.stderr, /person's decision/);
      assert.match(result.stderr, new RegExp(`open-artifacts agents ${args.join(' ')}`));
    }
    assert.deepEqual(calls(), []);
    assert.equal(fs.readFileSync(path.join(market(), 'installs.json'), 'utf8'), before);
    assert.equal((await agents(['list', '--json'], { CLAUDECODE: '1' })).code, 0);
    const guide = await agents(['guide', 'dsh', '--json'], { CLAUDECODE: '1' });
    assert.equal(guide.code, 0, guide.stderr);
    assert.deepEqual(guide.json.steps.map(s => s.code), ['guide-dsh-open-plugins', 'guide-dsh-add-plugin', 'guide-restart-app', 'guide-dsh-cli', 'guide-dsh-npx']);
    assert.deepEqual(guide.json.steps.slice(-2).map(s => s.command), ['dsh plugin --profile web add dsh-open-artifacts', 'npx -p @deepseek-ai/dsh dsh plugin --profile web add dsh-open-artifacts']);
  });
  it('(h) prepare hermes: the folder, the guide, the link, doctor', T, async () => {
    fs.mkdirSync(path.join(home, '.hermes'), { recursive: true });
    const before = (await agents(['guide', 'hermes', '--json'])).json;
    assert.equal(before.steps[0].code, 'guide-prepare');
    assert.equal(before.steps[0].command, 'open-artifacts agents prepare hermes');
    assert.equal(before.steps[0].path, path.join(market(), 'hermes'));
    const listed = (await agents(['list', '--json'])).json;
    assert.deepEqual(appOf(listed, 'hermes').actions, ['guide', 'prepare']);
    assert.equal(fs.existsSync(path.join(market(), 'hermes')), false, 'the guide prepares nothing');

    const refused = await agents(['prepare', 'hermes'], { CLAUDECODE: '1' });
    assert.equal(refused.code, 1);
    assert.match(refused.stderr, /person's decision/);
    assert.match(refused.stderr, /open-artifacts agents prepare hermes/);
    assert.equal(fs.existsSync(path.join(market(), 'hermes')), false);

    const result = await agents(['prepare', 'hermes', '--json']);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    assert.equal(result.json.ok, true);
    assert.deepEqual(result.json.steps.map(step => step.label), ['step-assemble']);
    assert.deepEqual(result.json.next.map(next => next.code), ['prepared-follow-guide']);
    const folder = path.join(market(), 'hermes');
    const built = path.join(SKILL, 'vendor', 'agent-plugins', 'hermes');
    assert.equal(fs.readFileSync(path.join(folder, 'plugin.yaml'), 'utf8'), fs.readFileSync(path.join(built, 'plugin.yaml'), 'utf8'));
    assert.equal(fs.readFileSync(path.join(folder, '__init__.py'), 'utf8'), fs.readFileSync(path.join(built, '__init__.py'), 'utf8'));
    assert.equal(readJson(path.join(folder, 'skills', 'open-artifacts', 'vendor', 'runtime.json')).version, version);
    assert.equal(readJson(path.join(market(), 'installs.json')).apps.hermes.version, version);
    assert.deepEqual(callLines(), [], 'no command line runs');

    const again = await agents(['prepare', 'hermes', '--json']);
    assert.equal(again.code, 1);
    assert.equal(again.json.error.code, 'not_available');
    const after = (await agents(['guide', 'hermes', '--json'])).json;
    assert.ok(!after.steps.some(step => step.code === 'guide-prepare'));
    assert.ok(after.steps.some(step => step.command === 'hermes plugins enable open-artifacts'));

    // Linked as the guide says: the plugin the list finds is the prepared folder, current and managed.
    fs.mkdirSync(path.join(home, '.hermes', 'plugins'), { recursive: true });
    fs.symlinkSync(folder, path.join(home, '.hermes', 'plugins', 'open-artifacts'), 'dir');
    const linked = appOf((await agents(['list', '--json'])).json, 'hermes');
    assert.equal(linked.plugin.state, 'current');
    assert.equal(linked.plugin.source, 'managed');
    assert.equal(linked.plugin.version, version);
    assert.deepEqual(linked.actions, ['guide']);
    const doctor = await run(CLI, ['doctor', '--harness', 'hermes', '--json'], { cwd: root, env, timeout: 120000 });
    const finding = (doctor.json.findings ?? doctor.json.checks ?? []).find(f => f.id === 'harness-plugin');
    assert.equal(finding?.status, 'ok', doctor.stdout.slice(0, 600) + doctor.stderr);
    assert.match(finding.message, new RegExp(`Open Artifacts plugin ${version.replace(/\./g, '\\.')}`));
  });

  it('(i) finds the apps set up by hand from their files, then installs them with their command lines', T, async () => {
    // Pi: settings.json names the package, its npm folder has the version.
    writeJson(path.join(home, '.pi', 'agent', 'settings.json'), { packages: ['npm:pi-open-artifacts'] });
    writeJson(path.join(home, '.pi', 'agent', 'npm', 'node_modules', 'pi-open-artifacts', 'package.json'), { name: 'pi-open-artifacts', version });
    // OMP: the layout is inferred (dependencies of ~/.omp/plugins/package.json); one that is behind.
    writeJson(path.join(home, '.omp', 'plugins', 'package.json'), { dependencies: { 'omp-open-artifacts': '^0.1.0' } });
    writeJson(path.join(home, '.omp', 'plugins', 'node_modules', 'omp-open-artifacts', 'package.json'), { name: 'omp-open-artifacts', version: '0.1.0' });
    // Devin and ZCode: only the app's folder.
    fs.mkdirSync(path.join(home, '.config', 'devin'), { recursive: true });
    fs.mkdirSync(path.join(home, '.zcode'), { recursive: true });
    // Orca: its lock file (macOS).
    const orca = path.join(home, 'Library', 'Application Support', 'orca', 'plugins');
    writeJson(path.join(orca, 'plugins.lock.json'), { version: 1, plugins: { 'someone.open-artifact': { version: '0.20.0', source: { kind: 'git', url: 'https://github.com/someone/open-artifact-orca', ref: 'v0.20.0' } } } });
    fs.mkdirSync(path.join(orca, 'someone.open-artifact', 'abc'), { recursive: true });
    fs.writeFileSync(path.join(orca, 'someone.open-artifact', 'current'), 'abc');
    writeJson(path.join(orca, 'someone.open-artifact', 'abc', 'orca-plugin.json'), { id: 'open-artifact', version: '0.20.0' });

    const report = (await agents(['list', '--json'])).json;
    const pi = appOf(report, 'pi');
    assert.deepEqual([pi.app.by, pi.plugin.state, pi.plugin.version, pi.plugin.source], ['config', 'current', version, 'npm']);
    const omp = appOf(report, 'omp');
    assert.deepEqual([omp.plugin.state, omp.plugin.version], ['outdated', '0.1.0']);
    for (const id of ['devin', 'zcode']) {
      const app = appOf(report, id);
      assert.equal(app.app.found, true, id);
      assert.equal(app.plugin.state, 'absent', id);
      assert.ok(app.notes.some(n => n.code === 'detection-unknown'), id);
    }
    assert.deepEqual(appOf(report, 'devin').actions, ['guide', 'prepare'], 'no devin command line: only the steps by hand');
    assert.ok(appOf(report, 'devin').notes.some(n => n.code === 'cli-not-found'));
    const found = appOf(report, 'orca');
    if (process.platform === 'darwin') {
      assert.deepEqual([found.app.by, found.plugin.state, found.plugin.version, found.plugin.source], ['config', 'legacy', '0.20.0', 'git']);
      assert.deepEqual(found.actions, ['guide']);
      const guide = (await agents(['guide', 'orca', '--json'])).json;
      assert.equal(guide.steps.at(-1).command, 'orca plugin uninstall someone.open-artifact');
    } else {
      assert.equal(found.app.found, false, 'Orca is only looked for on macOS');
    }
    // update --all leaves an app without its command line alone (OMP is behind).
    const batch = await agents(['update', '--all', '--json']);
    assert.equal(batch.code, 0, batch.stdout + batch.stderr);
    assert.deepEqual(batch.json.results, []);
    assert.deepEqual(callLines(), []);

    // Their command lines: fakes on PATH, and on macOS fake .app folders with theirs inside.
    const bin = path.join(root, 'bin-by-hand');
    const script = (file, app) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE)} ${app} "$@"\n`);
      fs.chmodSync(file, 0o755);
    };
    for (const app of ['hermes', 'pi', 'omp', 'devin']) script(path.join(bin, app), app);
    const apps = path.join(root, 'Applications');
    script(path.join(apps, 'Orca.app', 'Contents', 'Resources', 'bin', 'orca'), 'orca');
    script(path.join(apps, 'DeepSeek Harness.app', 'Contents', 'Resources', 'runtime', 'cli', 'bin', 'dsh'), 'dsh');
    const withApps = { PATH: [bin, env.PATH].join(path.delimiter), OPEN_ARTIFACTS_AGENTS_APP_DIRS: apps };
    const act = async (...args) => {
      const result = await agents([...args, '--json'], withApps);
      assert.ok(result.json, result.stdout + result.stderr);
      return result;
    };

    const listed = (await act('list')).json;
    assert.deepEqual(appOf(listed, 'omp').actions, ['update', 'uninstall', 'repair', 'guide'], 'the main action is the engine’s');
    assert.deepEqual(appOf(listed, 'devin').actions, ['install', 'guide', 'prepare']);
    assert.equal(appOf(listed, 'zcode').method, 'guide', 'ZCode stays by hand');
    const updated = await act('update', '--all');
    assert.equal(updated.code, 0, updated.stdout + updated.stderr);
    assert.deepEqual(updated.json.results.map(r => [r.app.id, r.ok, r.app.plugin.version]), [['omp', true, version]]);
    assert.deepEqual(callLines(), [`omp plugin install omp-open-artifacts@${version}`]);

    // Hermes (linked by hand in (h)): uninstall, then install.
    clearCalls();
    const link = path.join(home, '.hermes', 'plugins', 'open-artifacts');
    const removed = await act('uninstall', 'hermes');
    assert.equal(removed.code, 0, removed.stdout + removed.stderr);
    assert.deepEqual(callLines(), ['hermes plugins disable open-artifacts']);
    assert.throws(() => fs.lstatSync(link), /ENOENT/);
    assert.equal(fs.existsSync(path.join(market(), 'hermes')), false);
    clearCalls();
    const hermes = await act('install', 'hermes');
    assert.equal(hermes.code, 0, hermes.stdout + hermes.stderr);
    assert.deepEqual(hermes.json.steps.map(step => step.label), ['step-assemble', 'step-link-plugin', 'step-write-skill', 'step-plugin-enable', 'step-plugin-config']);
    assert.deepEqual(callLines(), ['hermes plugins enable open-artifacts', 'hermes config set plugins.entries.open-artifacts.allow_gateway_injection true'], 'node is the real one');
    assert.equal(fs.realpathSync(link), fs.realpathSync(path.join(market(), 'hermes')));
    const skill = fs.readFileSync(path.join(home, '.hermes', 'skills', 'open-artifacts', 'SKILL.md'), 'utf8');
    assert.match(skill, new RegExp(`^generated-by: open-artifacts ${version.replace(/\./g, '\\.')}$`, 'm'));
    assert.deepEqual([hermes.json.app.plugin.state, hermes.json.app.plugin.source], ['current', 'managed']);
    assert.deepEqual(hermes.json.next.map(next => next.code), ['hermes-restart', 'hermes-grant-model']);
    assert.match(fs.readFileSync(path.join(home, '.hermes', 'config.yaml'), 'utf8'), /- open-artifacts/);

    // Pi: pinned to the built version.
    clearCalls();
    assert.equal((await act('uninstall', 'pi')).code, 0);
    const pi2 = await act('install', 'pi');
    assert.equal(pi2.code, 0, pi2.stdout + pi2.stderr);
    assert.deepEqual(callLines(), ['pi remove npm:pi-open-artifacts', `pi install npm:pi-open-artifacts@${version}`]);
    assert.equal(pi2.json.app.plugin.state, 'current');

    // OpenCode: version 1 has no such plugin command, so nothing is offered but a note; version 2 adds, replaces and removes the
    // entry in opencode.json (the fake keeps what the real one measured: another version is a second entry).
    const opencodeOld = path.join(bin, 'opencode');
    script(opencodeOld, 'opencode');
    const asOne = { ...withApps, FAKE_OPENCODE_VERSION: '1.14.2' };
    const one = (await agents(['list', '--json'], asOne)).json;
    assert.deepEqual(appOf(one, 'opencode').actions, ['guide']);
    assert.ok(appOf(one, 'opencode').notes.some(n => n.code === 'opencode-needs-v2' && n.args.version === '1.14.2'));
    const refused = await agents(['install', 'opencode', '--json'], asOne);
    assert.equal(refused.code, 1);
    assert.equal(refused.json.error.code, 'not_available');
    const opencodeConfig = path.join(home, '.config', 'opencode', 'opencode.json');
    assert.equal(fs.existsSync(opencodeConfig), false);
    clearCalls();
    const two = await act('install', 'opencode');
    assert.equal(two.code, 0, two.stdout + two.stderr);
    assert.deepEqual(callLines().filter(line => !line.endsWith('--version')), [`opencode plugin add opencode-open-artifacts@${version}`]);
    assert.deepEqual(readJson(opencodeConfig).plugins, [`opencode-open-artifacts@${version}`]);
    assert.deepEqual([two.json.app.plugin.state, two.json.app.plugin.source, two.json.app.plugin.version], ['current', 'npm', version]);
    assert.deepEqual(two.json.next.map(next => next.code), ['opencode-reload']);
    // Behind (an older pinned entry, its package in the cache): the old entry goes before the new one comes.
    writeJson(opencodeConfig, { plugins: ['opencode-open-artifacts@0.1.0'] });
    fs.rmSync(path.join(home, '.cache', 'opencode'), { recursive: true, force: true });
    writeJson(path.join(home, '.cache', 'opencode', 'npm', 'opencode-open-artifacts@0.1.0', '1', 'node_modules', 'opencode-open-artifacts', 'package.json'), { name: 'opencode-open-artifacts', version: '0.1.0' });
    assert.deepEqual([appOf((await act('list')).json, 'opencode').plugin.state, appOf((await act('list')).json, 'opencode').plugin.version], ['outdated', '0.1.0']);
    clearCalls();
    assert.equal((await act('update', 'opencode')).code, 0);
    assert.deepEqual(callLines().filter(line => !line.endsWith('--version')), ['opencode plugin remove opencode-open-artifacts@0.1.0', `opencode plugin add opencode-open-artifacts@${version}`]);
    assert.deepEqual(readJson(opencodeConfig).plugins, [`opencode-open-artifacts@${version}`]);
    clearCalls();
    assert.equal((await act('uninstall', 'opencode')).code, 0);
    assert.deepEqual(callLines().filter(line => !line.endsWith('--version')), [`opencode plugin remove opencode-open-artifacts@${version}`]);
    assert.deepEqual(readJson(opencodeConfig).plugins, []);
    fs.rmSync(opencodeOld);

    // Devin: signed out, refused and nothing kept; signed in, installed and shown from the ledger.
    clearCalls();
    const out = await act('install', 'devin');
    assert.equal(out.code, 1);
    assert.equal(out.json.error.code, 'sign_in_first');
    assert.equal(fs.existsSync(path.join(market(), 'devin')), false);
    fs.writeFileSync(path.join(home, '.config', 'devin', 'fake-signed-in'), '');
    const devin = await act('install', 'devin');
    assert.equal(devin.code, 0, devin.stdout + devin.stderr);
    assert.deepEqual(callLines().at(-1), `devin plugins install --local -y ${path.join(market(), 'devin')}`);
    assert.equal(appOf((await act('list')).json, 'devin').plugin.state, 'current');
    assert.equal(readJson(path.join(market(), 'installs.json')).apps.devin.method, 'cli');

    if (process.platform === 'darwin') {
      // Orca: its command line works only while Orca runs, so a closed Orca is opened in the background first; one
      // that cannot be opened is app_not_running; the fingerprint it asks for is the person's to give.
      clearCalls();
      const orcaDir = path.join(home, 'Library', 'Application Support', 'orca');
      fs.writeFileSync(path.join(orcaDir, 'fake-open-fails'), '');
      const closed = await act('migrate', 'orca');
      assert.equal(closed.json.error.code, 'app_not_running');
      assert.deepEqual(closed.json.steps.map((step) => [step.label, step.code]), [['step-app-open', 1], ['step-plugin-install', 1]]);
      const said = await agents(['migrate', 'orca'], withApps);
      assert.match(said.stdout, /^exit 1 +Open the app in the background\. +\S*orca open --json$/m, said.stdout);
      assert.match(said.stdout, /^Not done: Orca is not running: open it, then run again\./m, said.stdout);
      assert.equal(fs.existsSync(path.join(orcaDir, 'orca-runtime.json')), false);
      fs.rmSync(path.join(orcaDir, 'fake-open-fails'));
      clearCalls();
      const asked = await act('migrate', 'orca');
      assert.equal(asked.code, 1);
      assert.equal(asked.json.error.code, 'needs_approval');
      assert.deepEqual(callLines(), ['orca status --json', 'orca open --json', `orca plugin install openartifactsai/open-artifacts-orca@v${version} --json`]);
      assert.deepEqual(asked.json.steps.map((step) => [step.label, step.code]), [['step-app-open', 0], ['step-plugin-install', 3]]);
      assert.equal(fs.existsSync(path.join(orcaDir, 'orca-runtime.json')), true, 'Orca was not opened');
      const fingerprint = /--approve (\S+?)\.$/.exec(asked.json.error.message)[1];
      assert.equal(appOf((await act('list')).json, 'orca').plugin.state, 'legacy', 'nothing changed before the approval');
      clearCalls();
      const migrated = await act('migrate', 'orca', '--approve', fingerprint);
      assert.equal(migrated.code, 0, migrated.stdout + migrated.stderr);
      // Running now: asked, not opened again.
      assert.deepEqual(callLines(), ['orca status --json', `orca plugin install openartifactsai/open-artifacts-orca@v${version} --json --approve ${fingerprint}`, 'orca plugin uninstall someone.open-artifact --json']);
      assert.deepEqual([migrated.json.app.plugin.state, migrated.json.app.plugin.legacy], ['current', null]);

      // DeepSeek Harness: its own command line, in the desktop profile it made, whether the app is open or not.
      clearCalls();
      writeJson(path.join(home, '.dsh', 'profiles', 'desktop', 'package.json'), { name: 'dsh-profile-desktop', private: true });
      const dsh = await act('install', 'dsh');
      assert.equal(dsh.code, 0, dsh.stdout + dsh.stderr);
      assert.deepEqual(callLines(), [`dsh plugin --profile desktop add dsh-open-artifacts@${version}`]);
      assert.equal(dsh.json.app.plugin.state, 'current');
      assert.deepEqual(dsh.json.next.map(n => n.code), ['dsh-restart']);
    }

    // npm's dsh on PATH, without the app: the web profile, made on its first add (a pnpm on PATH, which it needs).
    clearCalls();
    const cliBin = path.join(root, 'bin-dsh-cli');
    script(path.join(cliBin, 'dsh'), 'dsh-cli');
    script(path.join(cliBin, 'pnpm'), 'pnpm');
    const dshHome = path.join(root, 'dsh-cli-home');
    const cliOnly = await agents(['install', 'dsh', '--json'], { PATH: [cliBin, env.PATH].join(path.delimiter), OPEN_ARTIFACTS_AGENTS_APP_DIRS: path.join(root, 'no-apps'), DSH_HOME: dshHome });
    assert.equal(cliOnly.code, 0, cliOnly.stdout + cliOnly.stderr);
    assert.deepEqual(callLines(), [`dsh-cli plugin --profile web add dsh-open-artifacts@${version}`]);
    assert.equal(cliOnly.json.app.plugin.path, path.join(dshHome, 'profiles', 'web', 'node_modules', 'dsh-open-artifacts'));
    assert.deepEqual(cliOnly.json.next, [{ code: 'dsh-profile-restart', args: { profile: 'web' } }]);
  });

  it('(j) WorkBuddy: its command line with the two variables it needs, signed out, install, list, update, uninstall', T, async () => {
    // A codebuddy on PATH is CodeBuddy Code, not WorkBuddy.
    const codebuddy = path.join(root, 'bin-codebuddy');
    fs.mkdirSync(codebuddy, { recursive: true });
    fs.writeFileSync(path.join(codebuddy, 'codebuddy'), `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE)} workbuddy "$@"\n`);
    fs.chmodSync(path.join(codebuddy, 'codebuddy'), 0o755);
    const onPath = appOf((await agents(['list', '--json'], { PATH: [codebuddy, env.PATH].join(path.delimiter) })).json, 'workbuddy');
    assert.equal(onPath.app.found, false, JSON.stringify(onPath.app));

    // The fake laid out as the real one is in the app: cli/bin/<it>, and cli/product.json naming the folder.
    const cliDir = path.join(root, 'workbuddy-cli');
    const cli = path.join(cliDir, 'bin', 'workbuddy');
    fs.mkdirSync(path.dirname(cli), { recursive: true });
    fs.writeFileSync(cli, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE)} workbuddy "$@"\n`);
    fs.chmodSync(cli, 0o755);
    writeJson(path.join(cliDir, 'product.json'), { productName: 'WorkBuddy AI', dataFolderName: '.workbuddy-e2e' });
    const config = path.join(home, '.workbuddy-e2e');
    const withCli = { OPEN_ARTIFACTS_WORKBUDDY_BIN: cli };
    const old = { ...withCli, OPEN_ARTIFACTS_AGENTS_RUNTIME: oldRuntime };

    const listed = appOf((await agents(['list', '--json'], withCli)).json, 'workbuddy');
    assert.deepEqual([listed.app.by, listed.app.cli, listed.plugin.state], ['cli', cli, 'absent']);
    assert.deepEqual(listed.actions, ['install', 'guide', 'prepare']);

    // Signed out in the app: the first command says so, and nothing is kept.
    clearCalls();
    fs.mkdirSync(config, { recursive: true });
    fs.writeFileSync(path.join(config, 'fake-signed-out'), '');
    const out = await agents(['install', 'workbuddy', '--json'], old);
    assert.equal(out.code, 1, out.stdout + out.stderr);
    assert.equal(out.json.error.code, 'app_signed_out');
    assert.deepEqual(callLines(), [`workbuddy plugin marketplace add ${market()}`]);
    assert.equal(fs.existsSync(path.join(market(), 'workbuddy')), false);
    fs.rmSync(path.join(config, 'fake-signed-out'));

    // Install (from an older runtime): the fake refuses to run without the variables, so it ran with them.
    clearCalls();
    const installed = await agents(['install', 'workbuddy', '--json'], old);
    assert.equal(installed.code, 0, installed.stdout + installed.stderr);
    assert.deepEqual(callLines(), [`workbuddy plugin marketplace add ${market()}`, 'workbuddy plugin install open-artifacts@open-artifacts --scope user']);
    assert.deepEqual([installed.json.app.plugin.state, installed.json.app.plugin.version, installed.json.app.plugin.source], ['current', '0.24.0', 'managed']);
    assert.ok(installed.json.steps.at(-1).command.startsWith(`CODEBUDDY_FORCE_LITE_WB_BUNDLE=1 CODEBUDDY_CONFIG_DIR=${config} ${cli} plugin install`), installed.json.steps.at(-1).command);
    assert.deepEqual(installed.json.next, [{ code: 'workbuddy-new-task' }]);
    assert.equal(readJson(path.join(config, 'settings.json')).enabledPlugins['open-artifacts@open-artifacts'], true);
    assert.equal(readJson(path.join(config, 'plugins', 'known_marketplaces.json'))['open-artifacts'].source.path, market());
    assert.equal(readJson(path.join(market(), '.codebuddy-plugin', 'marketplace.json')).plugins[0].source, './workbuddy');

    // Current for that runtime; the built one is newer.
    assert.equal(appOf((await agents(['list', '--json'], old)).json, 'workbuddy').plugin.state, 'current');
    const behind = appOf((await agents(['list', '--json'], withCli)).json, 'workbuddy');
    assert.equal(behind.plugin.state, 'outdated');
    assert.deepEqual(behind.actions, ['update', 'uninstall', 'repair', 'guide']);

    clearCalls();
    const updated = await agents(['update', 'workbuddy', '--json'], withCli);
    assert.equal(updated.code, 0, updated.stdout + updated.stderr);
    assert.deepEqual(callLines(), ['workbuddy plugin update open-artifacts@open-artifacts']);
    assert.deepEqual([updated.json.app.plugin.state, updated.json.app.plugin.version], ['current', version]);
    const installPath = readJson(path.join(config, 'plugins', 'installed_plugins.json')).plugins['open-artifacts@open-artifacts'][0].installPath;
    assert.equal(installPath, path.join(config, 'plugins', 'cache', 'open-artifacts', 'open-artifacts', version));
    assert.equal(readJson(path.join(installPath, 'vendor', 'runtime.json')).version, version, 'it runs the built skill, at the plugin\'s root');
    assert.equal(fs.readFileSync(path.join(installPath, 'SKILL.md'), 'utf8'), fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8'));
    assert.ok(fs.existsSync(path.join(installPath, 'scripts', 'open-artifacts.mjs')));
    assert.equal(fs.existsSync(path.join(installPath, 'skills')), false, 'no skills/ folder, whose type skills WorkBuddy would load too');
    assert.equal(fs.readFileSync(path.join(installPath, 'hooks', 'hooks.json'), 'utf8'), fs.readFileSync(path.join(SKILL, 'vendor', 'agent-plugins', 'workbuddy', 'hooks', 'hooks.json'), 'utf8'));

    clearCalls();
    const removed = await agents(['uninstall', 'workbuddy', '--json'], withCli);
    assert.equal(removed.code, 0, removed.stdout + removed.stderr);
    assert.deepEqual(callLines(), ['workbuddy plugin uninstall open-artifacts@open-artifacts', 'workbuddy plugin marketplace remove open-artifacts']);
    assert.equal(removed.json.app.plugin.state, 'absent');
    assert.deepEqual(readJson(path.join(config, 'plugins', 'installed_plugins.json')).plugins, {});
    assert.deepEqual(readJson(path.join(config, 'plugins', 'known_marketplaces.json')), {});
    assert.equal(fs.existsSync(path.join(market(), 'workbuddy')), false);
    assert.equal(fs.existsSync(path.join(market(), '.codebuddy-plugin')), false);
    assert.equal(readJson(path.join(market(), 'installs.json')).apps.workbuddy, undefined);
  });

  it('(k) Doubao Work: the ZIP to upload, the guide, and the skill Doubao copies from it', T, async () => {
    const zip = path.join(market(), 'doubao', 'open-artifacts-doubao.zip');
    if (process.platform !== 'darwin') {
      // Where Doubao Work keeps its files elsewhere is not known: it is not looked for, and nothing is made.
      const app = appOf((await agents(['list', '--json'])).json, 'doubao');
      assert.deepEqual([app.app.found, app.method, app.actions], [false, 'cli', ['guide']]);
      assert.deepEqual(app.notes.map(n => n.code), ['detection-other-system']);
      assert.equal((await agents(['prepare', 'doubao', '--json'])).json.error.code, 'not_available');
      assert.equal(fs.existsSync(zip), false);
      return;
    }
    clearCalls();
    const apps = path.join(root, 'Applications-doubao');
    fs.mkdirSync(path.join(apps, 'DoubaoWork.app', 'Contents'), { recursive: true });
    const withApp = { OPEN_ARTIFACTS_AGENTS_APP_DIRS: apps };
    const listed = appOf((await agents(['list', '--json'], withApp)).json, 'doubao');
    assert.deepEqual([listed.app.by, listed.app.bundle, listed.plugin.state, listed.actions], ['bundle', path.join(apps, 'DoubaoWork.app'), 'absent', ['guide', 'prepare']]);
    assert.deepEqual(listed.notes.map(n => n.code), ['cli-not-found'], 'no dbx here');
    const guide = (await agents(['guide', 'doubao', '--json'], withApp)).json;
    assert.deepEqual(guide.steps.map(s => s.code), ['guide-doubao-prompt', 'guide-prepare-zip', 'guide-doubao-upload', 'guide-doubao-use', 'guide-doubao-runtime', 'guide-doubao-comments']);
    assert.deepEqual([guide.steps[1].command, guide.steps[1].path, guide.steps[2].path], ['open-artifacts agents prepare doubao', zip, zip]);
    // The prompt for Doubao's agent runs the built entry with the node of its task.
    const entryCommand = `node "${CLI.replace(/(["$`\\])/g, '\\$1')}" agents install doubao`;
    assert.deepEqual(guide.steps[0].args, { command: entryCommand });
    assert.ok(guide.steps[0].command.includes(`\n\n${entryCommand}\n\n`), guide.steps[0].command);
    const guideText = (await agents(['guide', 'doubao'], withApp)).stdout;
    assert.match(guideText, /^3\. In Doubao Work, open 插件 · 技能 \(Plugins · Skills\) in the sidebar, .* and choose \S+open-artifacts-doubao\.zip\.$/m);
    assert.ok(guideText.includes(`   ${entryCommand}`), 'the text prints the prompt under its sentence');

    const refused = await agents(['prepare', 'doubao'], { ...withApp, CLAUDECODE: '1' });
    assert.equal(refused.code, 1);
    assert.match(refused.stderr, /open-artifacts agents prepare doubao/);
    assert.equal(fs.existsSync(path.join(market(), 'doubao')), false);

    const result = await agents(['prepare', 'doubao', '--json'], withApp);
    assert.equal(result.code, 0, result.stdout + result.stderr);
    assert.deepEqual(result.json.steps.map(step => step.label), ['step-zip']);
    assert.deepEqual(result.json.next, [{ code: 'prepared-zip-follow-guide', args: { path: zip, command: 'open-artifacts agents guide doubao' } }]);
    assert.deepEqual(fs.readdirSync(path.join(market(), 'doubao')), ['open-artifacts-doubao.zip'], 'the ZIP alone');
    const bytes = fs.readFileSync(zip);
    assert.deepEqual(doubaoZipProblems(bytes), []);
    assert.ok(bytes.equals(await doubaoZipBytes(path.join(SKILL, 'vendor', 'agent-plugins', 'doubao'))), 'the plugin the skill carries, zipped as it is');
    const names = zipEntries(bytes).entries.map(entry => entry.name);
    assert.ok(names.includes('skills/open-artifacts/scripts/open-artifacts.mjs'));
    assert.ok(!names.some(name => name.startsWith('skills/open-artifacts/vendor/')), 'no whole skill in it');
    assert.ok(bytes.length < 1_000_000, `${bytes.length} bytes`);
    assert.equal(readJson(path.join(market(), 'installs.json')).apps.doubao.path, zip);
    assert.deepEqual(callLines(), [], 'no command line runs');
    const prepared = appOf((await agents(['list', '--json'], withApp)).json, 'doubao');
    assert.deepEqual([prepared.plugin.state, prepared.actions], ['absent', ['guide']], 'a ZIP is not an install');
    assert.equal((await agents(['prepare', 'doubao', '--json'], withApp)).json.error.code, 'not_available');

    // Uploaded: Doubao copies the plugin's skill into its profile folder, and that is what is read.
    const skillDir = path.join(home, 'Library', 'Application Support', 'DoubaoWork', 'Default', '.doubaowork', 'agent_mode', 'workspace', '.user_skills', 'open-artifacts');
    fs.mkdirSync(skillDir, { recursive: true });
    const skillEntry = zipEntries(bytes).entries.find(entry => entry.name === 'skills/open-artifacts/SKILL.md');
    const skillText = unpackEntrySync(bytes, skillEntry, 1_000_000).toString('utf8');
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), skillText);
    const installed = appOf((await agents(['list', '--json'], withApp)).json, 'doubao');
    assert.deepEqual([installed.plugin.state, installed.plugin.version, installed.plugin.path, installed.actions], ['current', version, skillDir, ['guide']]);
    assert.deepEqual((await agents(['guide', 'doubao', '--json'], withApp)).json.steps.map(s => s.code), ['guide-doubao-prompt', 'guide-doubao-use', 'guide-doubao-runtime', 'guide-doubao-comments', 'guide-doubao-remove']);
    const doctor = await run(CLI, ['doctor', '--harness', 'doubao', '--json'], { cwd: root, env: { ...env, ...withApp }, timeout: 120000 });
    const finding = (doctor.json.findings ?? doctor.json.checks ?? []).find(f => f.id === 'harness-plugin');
    assert.equal(finding?.status, 'ok', doctor.stdout.slice(0, 600) + doctor.stderr);
    assert.match(finding.message, new RegExp(`Doubao Work's Open Artifacts plugin ${version.replace(/\./g, '\\.')}`));

    // An older one: the same ZIP, uploaded again, updates it.
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), skillText.replace(/generated-by: open-artifacts \S+/, 'generated-by: open-artifacts 0.1.0'));
    const older = appOf((await agents(['list', '--json'], withApp)).json, 'doubao');
    assert.deepEqual([older.plugin.state, older.plugin.version, older.actions], ['outdated', '0.1.0', ['guide']]);
    assert.deepEqual((await agents(['guide', 'doubao', '--json'], withApp)).json.steps.map(s => s.code), ['guide-doubao-prompt', 'guide-doubao-update', 'guide-doubao-use', 'guide-doubao-runtime', 'guide-doubao-comments', 'guide-doubao-remove']);

    // With Doubao's Dev CLI (a fake one): install and update upload the plugin as the person's own in Doubao.
    fs.rmSync(skillDir, { recursive: true, force: true });
    const dbxFile = path.join(root, 'dbx-bin', 'dbx');
    fs.mkdirSync(path.dirname(dbxFile), { recursive: true });
    fs.writeFileSync(dbxFile, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE)} dbx "$@"\n`);
    fs.chmodSync(dbxFile, 0o755);
    const withDbx = { ...withApp, OPEN_ARTIFACTS_DBX_BIN: dbxFile };
    const ready = appOf((await agents(['list', '--json'], withDbx)).json, 'doubao');
    assert.deepEqual([ready.app.cli, ready.plugin.state, ready.actions], [dbxFile, 'absent', ['install', 'guide']]);
    assert.deepEqual((await agents(['guide', 'doubao', '--json'], withDbx)).json.steps.slice(0, 2).map(s => s.code), ['guide-use-install', 'guide-doubao-prompt']);

    // Signed out: a sign-in begins; the page and its code come back, the device code is saved, never printed.
    clearCalls();
    const begun = await agents(['install', 'doubao', '--json'], withDbx);
    assert.equal(begun.code, 1);
    assert.equal(begun.json.error.code, 'doubao_sign_in');
    const device = readDbxState(home).device;
    assert.match(begun.json.error.message, new RegExp(`open https://open\\.doubao\\.com/apps-plugin/oauth/device\\?user_code=${device.user}, check that it shows ${device.user} and approve`));
    assert.ok(!begun.stdout.includes(device.code) && !begun.stderr.includes(device.code), 'the device code is not printed');
    const saved = path.join(market(), '.doubao-sign-in.json');
    assert.equal(fs.statSync(saved).mode & 0o777, 0o600);
    assert.equal(readJson(path.join(market(), 'installs.json')).apps.doubao.method, 'guide', 'the ZIP’s record, unchanged');

    // Approved on Doubao's page: the next run completes it with the saved code and uploads a new plugin.
    approveDbxSignIn(home);
    const done = await agents(['install', 'doubao'], withDbx);
    assert.equal(done.code, 0, done.stdout + done.stderr);
    assert.ok(!done.stdout.includes(device.code) && !done.stderr.includes(device.code));
    assert.match(done.stdout, /Start a new 本地电脑 \(Local computer\) task in Doubao Work/);
    assert.equal(fs.existsSync(saved), false);
    assert.ok(callLines().includes(`dbx auth login --complete ${device.code}`));
    const [id, made] = Object.entries(readDbxState(home).resources)[0];
    assert.deepEqual([made.display_name, made.version], ['Open Artifacts', '1.0.0']);
    assert.equal(JSON.parse(Buffer.from(made.files['plugin.json'], 'base64').toString('utf8')).version, version);
    const record = readJson(path.join(market(), 'installs.json')).apps.doubao;
    assert.deepEqual([record.version, record.method, record.path, record.resource], [version, 'cli', skillDir, { id, version: '1.0.0' }]);
    const uploaded = appOf((await agents(['list', '--json'], withDbx)).json, 'doubao');
    assert.deepEqual([uploaded.plugin.state, uploaded.plugin.version], ['current', version]);
    assert.ok(uploaded.notes.some(n => n.code === 'doubao-upload-pending'), 'Doubao takes it in when a task starts');
    assert.deepEqual(fs.readdirSync(market()).filter(name => name.startsWith('.doubao-upload-')), []);

    // Another computer (a ledger that knows nothing), Doubao's copy older, inside a Doubao Work task: its agent runs
    // the prompt's command, which updates the plugin found by its display name. Anything else there is refused.
    const ledger = readJson(path.join(market(), 'installs.json'));
    delete ledger.apps.doubao;
    writeJson(path.join(market(), 'installs.json'), ledger);
    fs.mkdirSync(skillDir, { recursive: true });
    fs.writeFileSync(path.join(skillDir, 'SKILL.md'), skillText.replace(/generated-by: open-artifacts \S+/, 'generated-by: open-artifacts 0.1.0'));
    const inDoubao = { ...withDbx, DOUBAO_OFFICE_AGENT_NAME: 'office', MCP_VM_CONVERSATION_ID: 'conv-1' };
    const other = await agents(['install', 'claude-code'], inDoubao);
    assert.equal(other.code, 1);
    assert.match(other.stderr, /runs inside an agent session \(doubao: DOUBAO_OFFICE_AGENT_NAME is set\)/);
    assert.equal((await agents(['prepare', 'doubao'], inDoubao)).code, 1);
    assert.equal((await agents(['update', '--all'], inDoubao)).code, 1);
    clearCalls();
    const updated = await agents(['update', 'doubao', '--json'], inDoubao);
    assert.equal(updated.code, 0, updated.stdout + updated.stderr);
    assert.ok(callLines().some(line => line.startsWith(`dbx pull --id ${id} --source personal --cwd `)), callLines().join('\n'));
    assert.equal(readDbxState(home).resources[id].version, '1.0.1');
    assert.equal(Object.keys(readDbxState(home).resources).length, 1, 'no new plugin');
    assert.deepEqual(readJson(path.join(market(), 'installs.json')).apps.doubao.resource, { id, version: '1.0.1' });
    assert.deepEqual([updated.json.app.plugin.state, updated.json.app.plugin.version], ['current', version]);
    // In another agent's session, the same command is refused, as before.
    assert.equal((await agents(['update', 'doubao'], { ...withDbx, CLAUDECODE: '1' })).code, 1);
  });

  it('(l) Kimi Work: registered in its Personal market, installed and updated there by the person', T, async () => {
    if (process.platform !== 'darwin') {
      // Where Kimi Work keeps its files elsewhere is not known: it is not looked for.
      const app = appOf((await agents(['list', '--json'])).json, 'kimi');
      assert.deepEqual([app.app.found, app.method, app.actions], [false, 'cli', ['guide']]);
      assert.deepEqual(app.notes.map(n => n.code), ['detection-other-system']);
      return;
    }
    // A `kimi` on PATH is Kimi Code's own command line, not Kimi Work's.
    const kimiCode = path.join(root, 'bin-kimi');
    fs.mkdirSync(kimiCode, { recursive: true });
    fs.writeFileSync(path.join(kimiCode, 'kimi'), `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE)} kimi-daimon "$@"\n`);
    fs.chmodSync(path.join(kimiCode, 'kimi'), 0o755);
    assert.equal(appOf((await agents(['list', '--json'], { PATH: [kimiCode, env.PATH].join(path.delimiter) })).json, 'kimi').app.found, false);

    // The fake laid out as the real one is in the app: daimon-bundle/bin/kimi-daimon, and runtime/node beside it.
    const apps = path.join(root, 'Applications-kimi');
    const resources = path.join(apps, 'Kimi.app', 'Contents', 'Resources', 'resources');
    const cli = path.join(resources, 'daimon-bundle', 'bin', 'kimi-daimon');
    const node = path.join(resources, 'runtime', 'node');
    fs.mkdirSync(path.dirname(cli), { recursive: true });
    fs.writeFileSync(cli, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE)} kimi-daimon "$@"\n`);
    fs.chmodSync(cli, 0o755);
    fs.mkdirSync(path.dirname(node), { recursive: true });
    fs.writeFileSync(node, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} "$@"\n`);
    fs.chmodSync(node, 0o755);
    const share = path.join(home, 'Library', 'Application Support', 'kimi-desktop', 'daimon-share');
    const folder = path.join(market(), 'kimi');
    const registration = () => readJson(path.join(share, 'daimon', 'plugin-market', 'personal', 'open-artifacts.json'));
    const withApp = { OPEN_ARTIFACTS_AGENTS_APP_DIRS: apps };
    const old = { ...withApp, OPEN_ARTIFACTS_AGENTS_RUNTIME: oldRuntime };

    const listed = appOf((await agents(['list', '--json'], withApp)).json, 'kimi');
    assert.deepEqual([listed.title, listed.app.by, listed.app.cli, listed.plugin.state], ['Kimi Work', 'cli', cli, 'absent']);
    assert.deepEqual(listed.actions, ['install', 'guide', 'prepare']);

    // Install (from an older runtime): registered, not installed; the fake refuses to run without a Node.js named.
    clearCalls();
    const installed = await agents(['install', 'kimi', '--json'], old);
    assert.equal(installed.code, 0, installed.stdout + installed.stderr);
    assert.deepEqual(callLines(), [`kimi-daimon kimi-plugin register-personal ${folder} --share-dir ${share} --json`]);
    assert.ok(installed.json.steps.at(-1).command.startsWith(`DAIMON_BUNDLE_NODE_BIN=${node} ${cli} kimi-plugin register-personal `), installed.json.steps.at(-1).command);
    assert.deepEqual([installed.json.app.plugin.state, installed.json.app.plugin.version, installed.json.app.plugin.source], ['current', '0.24.0', 'managed']);
    assert.ok(installed.json.app.notes.some(n => n.code === 'kimi-install-pending'));
    assert.deepEqual(installed.json.next, [{ code: 'kimi-install-in-app' }]);
    assert.deepEqual([registration().sourcePath, registration().pluginVersion], [fs.realpathSync(folder), '0.24.0']);
    const text = await agents(['list'], old);
    assert.match(text.stdout, /Kimi Work \[kimi\]/);

    // The person installs it in Plugins → Personal: current for that runtime; the built one is newer.
    clickKimiInstall(share);
    const runs = appOf((await agents(['list', '--json'], old)).json, 'kimi');
    assert.deepEqual([runs.plugin.state, runs.notes], ['current', []]);
    const behind = appOf((await agents(['list', '--json'], withApp)).json, 'kimi');
    assert.equal(behind.plugin.state, 'outdated');
    assert.deepEqual(behind.actions, ['update', 'guide'], 'no uninstall: that is done in the app');

    clearCalls();
    const updated = await agents(['update', 'kimi', '--json'], withApp);
    assert.equal(updated.code, 0, updated.stdout + updated.stderr);
    assert.deepEqual(callLines(), [`kimi-daimon kimi-plugin register-personal ${folder} --share-dir ${share} --json`]);
    assert.deepEqual([updated.json.app.plugin.state, updated.json.app.plugin.version], ['current', version]);
    assert.deepEqual(updated.json.app.notes, [{ code: 'kimi-update-pending', args: { version, installed: '0.24.0' } }]);
    assert.deepEqual(updated.json.next, [{ code: 'kimi-update-in-app' }]);
    assert.equal(registration().pluginVersion, version);

    // The person clicks Update: the copy Kimi runs is the built plugin, its skill at the root.
    const copy = clickKimiInstall(share);
    const done = appOf((await agents(['list', '--json'], withApp)).json, 'kimi');
    assert.deepEqual([done.plugin.state, done.plugin.version, done.plugin.path, done.notes], ['current', version, copy, []]);
    assert.equal(fs.readFileSync(path.join(copy, 'kimi.plugin.json'), 'utf8'), fs.readFileSync(path.join(SKILL, 'vendor', 'agent-plugins', 'kimi', 'kimi.plugin.json'), 'utf8'));
    assert.equal(readJson(path.join(copy, 'vendor', 'runtime.json')).version, version);
    assert.equal(fs.readFileSync(path.join(copy, 'SKILL.md'), 'utf8'), fs.readFileSync(path.join(SKILL, 'SKILL.md'), 'utf8'));
    assert.ok(fs.existsSync(path.join(copy, 'scripts', 'open-artifacts.mjs')));
    assert.ok(fs.existsSync(path.join(copy, 'icon.png')), 'the Personal market reads the icon at the root');
    assert.equal(fs.existsSync(path.join(copy, 'skills')), false, 'no skills/ folder: the root SKILL.md is its only skill');

    // Nothing removes it from here; the guide says how in the app.
    assert.equal((await agents(['uninstall', 'kimi', '--json'], withApp)).json.error.code, 'not_available');
    const guide = (await agents(['guide', 'kimi', '--json'], withApp)).json;
    assert.deepEqual(guide.steps.map(s => s.code), ['guide-kimi-register', 'guide-run', 'guide-kimi-install', 'guide-kimi-remove']);
    assert.ok(guide.steps[1].command.includes(`${cli} kimi-plugin register-personal`));

    // Inside a Kimi Work chat (its shell commands carry KIMI_CODE_SESSION_ID): changes are refused.
    const inKimi = await agents(['install', 'claude-code'], { ...withApp, KIMI_CODE_SESSION_ID: 'kimi-1' });
    assert.equal(inKimi.code, 1);
    assert.match(inKimi.stderr, /runs inside an agent session \(kimi: KIMI_CODE_SESSION_ID is set\)/);
  });

  it('(m) MiniMax Code (copy): the light plugin in its plugins folder, built and set aside outside it', T, async () => {
    // The fake laid out as the real one: MiniMax Code.app (looked for on macOS), and its data folder ~/.minimax.
    const apps = path.join(root, 'Applications-minimax');
    fs.mkdirSync(path.join(apps, 'MiniMax Code.app', 'Contents'), { recursive: true });
    const withApp = { OPEN_ARTIFACTS_AGENTS_APP_DIRS: apps };
    const old = { ...withApp, OPEN_ARTIFACTS_AGENTS_RUNTIME: oldRuntime };
    const data = path.join(home, '.minimax');
    const plugins = path.join(data, 'plugins');
    const folder = path.join(plugins, 'open-artifacts');
    const carried = path.join(SKILL, 'vendor', 'agent-plugins', 'minimax');
    const built = path.join(repoRoot, 'dist', 'plugins', 'minimax');
    /** The folders an install builds and sets aside, left in the data folder or in plugins/. */
    const staged = () => [data, plugins].flatMap(dir => (fs.existsSync(dir) ? fs.readdirSync(dir) : [])).filter(name => name.startsWith('.open-artifacts.'));
    const mac = process.platform === 'darwin';
    if (!mac) fs.mkdirSync(data, { recursive: true });

    const listed = appOf((await agents(['list', '--json'], withApp)).json, 'minimax');
    assert.deepEqual([listed.title, listed.method, listed.app.by, listed.plugin.state, listed.actions], ['MiniMax Code', 'copy', mac ? 'bundle' : 'config', 'absent', ['install']]);
    assert.equal(fs.existsSync(data), !mac, 'the list makes nothing');

    // Install from an older runtime: its plugin, whole (the light skill with it), and the install mark.
    clearCalls();
    const installed = await agents(['install', 'minimax', '--json'], old);
    assert.equal(installed.code, 0, installed.stdout + installed.stderr);
    assert.deepEqual(installed.json.steps.map(step => step.label), ['step-swap']);
    assert.deepEqual(installed.json.next, [{ code: 'minimax-new-session' }]);
    const plugin = installed.json.app.plugin;
    assert.deepEqual([plugin.state, plugin.version, plugin.path, plugin.source], ['current', '0.24.0', folder, 'managed']);
    assert.equal(readJson(path.join(folder, '.minimax-plugin', 'plugin.json')).version, '0.24.0');
    assert.equal(readJson(path.join(folder, '.open-artifacts-install.json')).version, '0.24.0');
    assert.deepEqual(fs.readdirSync(plugins), ['open-artifacts']);
    assert.deepEqual(staged(), []);
    assert.deepEqual(callLines(), [], 'nothing of MiniMax Code’s runs');
    assert.match((await agents(['list'], withApp)).stdout, /MiniMax Code \[minimax\]/);

    // The built runtime: outdated; update puts the built plugin in its place.
    const behind = appOf((await agents(['list', '--json'], withApp)).json, 'minimax');
    assert.deepEqual([behind.plugin.state, behind.actions], ['outdated', ['update', 'uninstall', 'repair']]);
    const updated = await agents(['update', 'minimax'], withApp);
    assert.equal(updated.code, 0, updated.stdout + updated.stderr);
    assert.match(updated.stdout, /Next: Start a new session in MiniMax Code/);
    const now = appOf((await agents(['list', '--json'], withApp)).json, 'minimax');
    assert.deepEqual([now.plugin.state, now.plugin.version, now.notes], ['current', version, []]);
    const mark = treeOf(folder).filter(line => line.startsWith('.open-artifacts-install.json '));
    assert.deepEqual(treeOf(folder), [...treeOf(carried), ...mark].sort(), 'the plugin the skill carries, byte for byte, and the mark');
    if (fs.existsSync(built)) assert.deepEqual(treeOf(carried), treeOf(built), 'which is the build’s dist/plugins/minimax');
    assert.equal(readJson(path.join(folder, '.open-artifacts-install.json')).version, version);
    assert.deepEqual(miniMaxPluginProblems(folder), [], 'MiniMax Code loads it as it is');
    assert.equal(fs.existsSync(path.join(folder, 'skills', 'open-artifacts', 'vendor')), false, 'a light plugin: no runtime in it');
    assert.deepEqual(fs.readdirSync(plugins), ['open-artifacts']);
    assert.deepEqual(staged(), []);

    const removed = await agents(['uninstall', 'minimax', '--json'], withApp);
    assert.equal(removed.code, 0, removed.stdout + removed.stderr);
    assert.equal(removed.json.app.plugin.state, 'absent');
    assert.deepEqual(removed.json.next, [{ code: 'minimax-new-session' }]);
    assert.deepEqual(fs.readdirSync(plugins), []);
    assert.deepEqual(staged(), []);
    assert.equal(readJson(path.join(market(), 'installs.json')).apps.minimax, undefined);

    // A data folder MINIMAX_DATA_DIR names (as MiniMax Code's own processes have it) is used instead.
    const moved = path.join(root, 'minimax-data');
    fs.mkdirSync(moved, { recursive: true });
    const there = await agents(['install', 'minimax', '--json'], { ...withApp, MINIMAX_DATA_DIR: moved });
    assert.equal(there.code, 0, there.stdout + there.stderr);
    assert.equal(there.json.app.plugin.path, path.join(moved, 'plugins', 'open-artifacts'));
    assert.deepEqual(fs.readdirSync(moved), ['plugins']);
    assert.deepEqual(fs.readdirSync(plugins), []);
    assert.equal((await agents(['uninstall', 'minimax', '--json'], { ...withApp, MINIMAX_DATA_DIR: moved })).code, 0);
  });
});
