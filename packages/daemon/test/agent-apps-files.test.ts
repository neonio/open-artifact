/**
 * The `agents` engine's parts: finding a program (env, PATH, login shell, usual places, inside an app), the folder swap
 * and its rollback, the daemon's folder from its command line, the TOML the apps keep, the codes, a plugin that carries
 * the skill at its root (WorkBuddy's), and that a plugin assembled here is the same, byte for byte, as the build's
 * `dist/plugins/<name>/`.
 */

import { fakeRuntime, filesUnder, REPO, world, writeJsonAt } from './agent-apps-helpers.ts';
import { tempDir } from './helpers.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { cp } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { AGENT_CODES, agentText } from '../src/agent-apps/contract.ts';
import type { AgentsContext } from '../src/agent-apps/context.ts';
import { runtimeOfCommandLine } from '../src/agent-apps/daemon-use.ts';
import { assemblePlugin, readPluginFolder, removeFolder, replaceFolder } from '../src/agent-apps/files.ts';
import { findProgram, mergedPath, programVariable } from '../src/agent-apps/programs.ts';
import { AGENT_DRIVERS } from '../src/agent-apps/registry.ts';
import { readToml, tomlTable } from '../src/agent-apps/toml.ts';

const exe = (name: string): string => (process.platform === 'win32' ? `${name}.exe` : name);
const touch = (file: string): string => {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, '');
  return file;
};

test('findProgram: the env override, then PATH, then the login shell, then the usual places, then the app’s own', () => {
  const w = world();
  const dir = (name: string): string => join(w.userHome, name);
  const inPath = touch(join(dir('path'), exe('claude')));
  const inLogin = touch(join(dir('login'), exe('claude')));
  const usualDir = dir('usual');
  const usual = touch(join(usualDir, exe('claude')));
  const named = touch(join(dir('named'), exe('claude')));
  const place = touch(join(dir('app'), exe('claude')));
  const ctx = (env: NodeJS.ProcessEnv, login: string | null = null): AgentsContext => ({ ...w.ctx, env, binDirs: [usualDir], loginPath: () => login });
  assert.equal(findProgram(ctx({ PATH: dir('path'), [programVariable('claude')]: named }, dir('login')), 'claude'), named);
  assert.equal(findProgram(ctx({ [programVariable('claude')]: 'relative/claude' }), 'claude'), null, 'an override must be absolute');
  assert.equal(findProgram(ctx({ PATH: dir('path') }, dir('login')), 'claude'), inPath);
  assert.equal(findProgram(ctx({ PATH: '' }, dir('login')), 'claude'), inLogin);
  assert.equal(findProgram(ctx({ PATH: '' }), 'claude'), usual);
  rmSync(usual);
  assert.equal(findProgram(ctx({ PATH: '' }), 'claude', [place]), place);
  assert.equal(findProgram(ctx({ PATH: '' }), 'claude'), null);
  assert.equal(programVariable('claude'), 'OPEN_ARTIFACTS_CLAUDE_BIN');
});

test('findProgram on Windows: in each folder an .exe, else npm’s .cmd; mergedPath keeps the order without repeats', () => {
  const w = world();
  const files = new Set<string>();
  const ctx: AgentsContext = { ...w.ctx, platform: 'win32', userHome: 'C:\\Users\\me', env: { Path: 'C:\\first;"C:\\Program Files\\second"' }, binDirs: [], exists: (path) => files.has(path) };
  assert.equal(findProgram(ctx, 'grok'), null);
  files.add('C:\\Program Files\\second\\grok.exe');
  assert.equal(findProgram(ctx, 'grok'), 'C:\\Program Files\\second\\grok.exe', 'a quoted PATH folder');
  files.add('C:\\first\\grok.cmd');
  assert.equal(findProgram(ctx, 'grok'), 'C:\\first\\grok.cmd', 'an earlier folder’s .cmd before a later folder’s .exe');
  files.add('C:\\first\\grok.exe');
  assert.equal(findProgram(ctx, 'grok'), 'C:\\first\\grok.exe', 'the .exe before the .cmd in one folder');
  assert.equal(findProgram(ctx, 'grok.ps1'), null);
  const posix: AgentsContext = { ...w.ctx, platform: 'linux', userHome: '/home/me', env: { PATH: '/a:/b' }, loginPath: () => '/b:/c', binDirs: ['/c', '/d'] };
  assert.equal(mergedPath(posix), '/a:/b:/c:/d:/home/me/.local/bin:/home/me/.bun/bin:/home/me/.npm-global/bin');
});

test('findProgram on Windows: the usual places, from the environment where it names them, else under the home folder', () => {
  const w = world();
  const files = new Set<string>();
  const base: AgentsContext = { ...w.ctx, platform: 'win32', userHome: 'C:\\Users\\me', loginPath: () => null, binDirs: ['C:\\sys'], exists: (path) => files.has(path) };
  const bare: AgentsContext = { ...base, env: { Path: 'C:\\a;C:\\sys' } };
  assert.equal(
    mergedPath(bare),
    [
      'C:\\a',
      'C:\\sys',
      'C:\\Users\\me\\.local\\bin',
      'C:\\Users\\me\\AppData\\Roaming\\npm',
      'C:\\Users\\me\\AppData\\Local\\pnpm',
      'C:\\Users\\me\\.bun\\bin',
      'C:\\Users\\me\\AppData\\Local\\Microsoft\\WinGet\\Links',
      'C:\\Users\\me\\scoop\\shims',
    ].join(';'),
  );
  const named: AgentsContext = {
    ...base,
    binDirs: [],
    env: { Path: '', APPDATA: 'D:\\Roaming', LOCALAPPDATA: 'D:\\Local', PNPM_HOME: 'D:\\pnpm', SCOOP: 'D:\\scoop', NVM_SYMLINK: 'C:\\nvm4w\\nodejs', ProgramFiles: 'C:\\Program Files' },
  };
  assert.equal(
    mergedPath(named),
    ['C:\\Users\\me\\.local\\bin', 'D:\\Roaming\\npm', 'D:\\pnpm', 'C:\\Users\\me\\.bun\\bin', 'D:\\Local\\Microsoft\\WinGet\\Links', 'D:\\scoop\\shims', 'C:\\nvm4w\\nodejs', 'C:\\Program Files\\nodejs'].join(';'),
  );
  assert.equal(mergedPath({ ...named, env: { Path: '', APPDATA: 'Roaming' } }).split(';')[1], 'C:\\Users\\me\\AppData\\Roaming\\npm', 'a folder that is not absolute is not taken');
  assert.equal(
    mergedPath({ ...named, env: { path: 'C:\\a', appdata: 'D:\\Roaming', PROGRAMFILES: 'C:\\Program Files' } }),
    ['C:\\a', 'C:\\Users\\me\\.local\\bin', 'D:\\Roaming\\npm', 'C:\\Users\\me\\AppData\\Local\\pnpm', 'C:\\Users\\me\\.bun\\bin', 'C:\\Users\\me\\AppData\\Local\\Microsoft\\WinGet\\Links', 'C:\\Users\\me\\scoop\\shims', 'C:\\Program Files\\nodejs'].join(';'),
    'Windows reads a variable’s name in any case (a copy of the environment from Git Bash has PROGRAMFILES)',
  );
  files.add('D:\\Roaming\\npm\\codex.cmd');
  files.add('C:\\Users\\me\\.local\\bin\\claude.exe');
  files.add('C:\\Program Files\\nodejs\\node.exe');
  assert.equal(findProgram(named, 'codex'), 'D:\\Roaming\\npm\\codex.cmd', 'npm install -g, with nothing on the PATH');
  assert.equal(findProgram(named, 'claude'), 'C:\\Users\\me\\.local\\bin\\claude.exe', 'Claude Code’s own installer');
  assert.equal(findProgram(named, 'node'), 'C:\\Program Files\\nodejs\\node.exe');
  assert.equal(findProgram({ ...named, env: { ...named.env, [programVariable('codex')]: 'C:\\x\\codex.cmd' } }, 'codex'), null, 'an override that is not there');
  files.add('C:\\x\\codex.cmd');
  assert.equal(findProgram({ ...named, env: { ...named.env, [programVariable('codex')]: 'C:\\x\\codex.cmd' } }, 'codex'), 'C:\\x\\codex.cmd');
});

test('replaceFolder: the new folder takes the place; rollback puts the old back; a failed build leaves it alone', async () => {
  const w = world();
  const target = join(w.userHome, 'plugins', 'open-artifacts');
  touch(join(target, 'old.txt'));
  const swap = await replaceFolder(w.ctx, target, async (dir) => void touch(join(dir, 'new.txt')));
  assert.deepEqual(filesUnder(target), ['new.txt']);
  swap.rollback();
  assert.deepEqual(filesUnder(target), ['old.txt']);
  assert.deepEqual(filesUnder(join(target, '..')), ['open-artifacts/old.txt'], 'no sibling is left');
  await assert.rejects(replaceFolder(w.ctx, target, async (dir) => {
    touch(join(dir, 'half.txt'));
    throw new Error('copy failed');
  }));
  assert.deepEqual(filesUnder(join(target, '..')), ['open-artifacts/old.txt']);
  const kept = await replaceFolder(w.ctx, target, async (dir) => void touch(join(dir, 'new.txt')));
  kept.commit();
  assert.deepEqual(filesUnder(join(target, '..')), ['open-artifacts/new.txt']);
  const removed = removeFolder(w.ctx, target);
  assert.equal(existsSync(target), false);
  removed.rollback();
  assert.deepEqual(filesUnder(target), ['new.txt']);
});

test('replaceFolder and removeFolder with aside: the new folder is built and the old one set aside there, never beside it', async () => {
  const w = world();
  const data = join(w.userHome, '.minimax');
  const plugins = join(data, 'plugins');
  const target = join(plugins, 'open-artifacts');
  touch(join(target, 'old.txt'));
  const listed = (dir: string): string[] => readdirSync(dir).sort();
  const during: string[][] = [];
  const swap = await replaceFolder(
    w.ctx,
    target,
    async (dir) => {
      touch(join(dir, 'new.txt'));
      during.push(listed(plugins), listed(data));
    },
    { aside: data },
  );
  assert.deepEqual(during[0], ['open-artifacts'], 'nothing beside it while it is built');
  assert.match(during[1]!.join(), /^\.open-artifacts\.next-\w+,plugins$/);
  assert.deepEqual(listed(plugins), ['open-artifacts']);
  assert.match(listed(data).join(), /^\.open-artifacts\.old-\w+,plugins$/, 'the old one waits in the data folder');
  swap.rollback();
  assert.deepEqual(filesUnder(data), ['plugins/open-artifacts/old.txt']);
  // A failed build leaves nothing there either.
  await assert.rejects(replaceFolder(w.ctx, target, async () => Promise.reject(new Error('copy failed')), { aside: data }));
  assert.deepEqual(filesUnder(data), ['plugins/open-artifacts/old.txt']);
  (await replaceFolder(w.ctx, target, async (dir) => void touch(join(dir, 'new.txt')), { aside: data })).commit();
  assert.deepEqual(filesUnder(data), ['plugins/open-artifacts/new.txt']);

  const removed = removeFolder(w.ctx, target, { aside: data });
  assert.deepEqual(listed(plugins), []);
  assert.match(listed(data).join(), /^\.open-artifacts\.old-\w+,plugins$/);
  removed.rollback();
  assert.deepEqual(filesUnder(data), ['plugins/open-artifacts/new.txt']);
  removeFolder(w.ctx, target, { aside: data }).commit();
  assert.deepEqual(listed(data), ['plugins']);
  // The aside folder is made when it is not there.
  const elsewhere = join(w.userHome, 'aside', 'here');
  (await replaceFolder(w.ctx, target, async (dir) => void touch(join(dir, 'x.txt')), { aside: elsewhere })).commit();
  assert.deepEqual([filesUnder(plugins), listed(elsewhere)], [['open-artifacts/x.txt'], []]);
});

test('the daemon’s runtime from its command line, a path with spaces included', () => {
  const dir = tempDir('open-artifacts-runtime ');
  const bundle = touch(join(dir, 'my skills', 'open-artifacts', 'vendor', 'open-artifacts.mjs'));
  assert.equal(runtimeOfCommandLine(`/usr/bin/node ${bundle} daemon run --port 4801`), join(dir, 'my skills', 'open-artifacts'));
  assert.equal(runtimeOfCommandLine('/usr/bin/node /nowhere/vendor/open-artifacts.mjs daemon run'), null);
  assert.equal(runtimeOfCommandLine('node server.js'), null);
});

test('readToml reads the tables Codex and Grok keep', () => {
  const tables = readToml('[marketplaces.open-artifacts]\nsource_type = "local"\nsource = "C:\\\\Users\\\\me\\\\plugins" # where\n\n[plugins."open-artifacts@open-artifacts"]\nenabled = true\n[plugins]\nenabled = ["a", \'b\']\n');
  assert.deepEqual(tomlTable(tables, 'marketplaces', 'open-artifacts'), { source_type: 'local', source: 'C:\\Users\\me\\plugins' });
  assert.deepEqual(tomlTable(tables, 'plugins', 'open-artifacts@open-artifacts'), { enabled: true });
  assert.deepEqual(tomlTable(tables, 'plugins'), { enabled: ['a', 'b'] });
});

test('every code has an English sentence; arguments fill it', () => {
  for (const [code, text] of Object.entries(AGENT_CODES)) assert.ok(text.length > 5, code);
  assert.equal(agentText({ code: 'app-not-found', args: { title: 'Cursor' } }), 'Cursor was not found on this computer.');
  const ids = AGENT_DRIVERS.map((driver) => driver.id);
  assert.deepEqual(ids, ['claude-code', 'codex', 'copilot', 'grok', 'workbuddy', 'cursor', 'antigravity', 'hermes', 'devin', 'pi', 'omp', 'opencode', 'dsh', 'orca', 'zcode', 'doubao', 'kimi', 'minimax']);
});

test('a plugin that carries the skill at its root: assembled beside its own files, its version read there; a clash refused', async () => {
  const w = world();
  const runtime = fakeRuntime(join(w.userHome, 'runtime'), '0.26.0');
  const ctx: AgentsContext = { ...w.ctx, runtimeDir: runtime, copyTree: (from, to) => cp(from, to, { recursive: true, verbatimSymlinks: true, errorOnExist: true, force: false }) };
  const driver = AGENT_DRIVERS.find((d) => d.id === 'workbuddy')!;
  assert.equal(driver.skillAt, '.');
  assert.equal(AGENT_DRIVERS.find((d) => d.id === 'kimi')!.skillAt, '.', 'Kimi Work’s too');
  assert.ok(AGENT_DRIVERS.filter((d) => d.id !== 'workbuddy' && d.id !== 'kimi').every((d) => d.skillAt === undefined), 'every other plugin carries it in skills/');

  const root = join(w.userHome, 'assembled', 'workbuddy');
  await assemblePlugin(ctx, 'workbuddy', root, driver.skillAt);
  assert.deepEqual(filesUnder(root).filter((file) => !file.startsWith('vendor/')), ['.codebuddy-plugin/plugin.json', 'README.md', 'SKILL.md', 'reference/notes.json', 'scripts/open-artifacts.mjs']);
  assert.equal(existsSync(join(root, 'skills')), false);
  const manifest = join('.codebuddy-plugin', 'plugin.json');
  assert.deepEqual(readPluginFolder(root, manifest, '.'), { name: 'open-artifacts', version: '0.26.0', runtime: '0.26.0', readable: true });
  assert.equal(readPluginFolder(root, manifest).runtime, null, 'not in skills/');
  const nested = join(w.userHome, 'assembled', 'claude-code');
  await assemblePlugin(ctx, 'claude-code', nested);
  assert.ok(existsSync(join(nested, 'skills', 'open-artifacts', 'SKILL.md')));
  assert.equal(readPluginFolder(nested, join('.claude-plugin', 'plugin.json')).runtime, '0.26.0');

  // Plugin files where the skill goes: refused, not merged.
  writeJsonAt(join(runtime, 'vendor', 'agent-plugins', 'workbuddy', 'scripts', 'hook.json'), {});
  await assert.rejects(assemblePlugin(ctx, 'workbuddy', join(w.userHome, 'assembled', 'clash'), '.'), /already have scripts, where the skill goes/);
});

/** Every file's path and sha256. */
function digest(dir: string): string[] {
  return filesUnder(dir).map((file) => `${file} ${createHash('sha256').update(readFileSync(join(dir, file))).digest('hex')}`);
}

const SKILL = join(REPO, 'skills', 'open-artifacts');
const built = ['claude-code', 'minimax'].every((name) => existsSync(join(SKILL, 'vendor', 'agent-plugins', name)) && existsSync(join(REPO, 'dist', 'plugins', name)));

test('a plugin assembled from the skill is dist/plugins/<name>/, byte for byte', { skip: !built && 'needs npm run build, node scripts/build-skill.mjs and node scripts/build-plugins.mjs (with MiniMax Code’s plugin)' }, async () => {
  const w = world();
  const ctx: AgentsContext = { ...w.ctx, runtimeDir: SKILL, copyTree: (from, to) => cp(from, to, { recursive: true, verbatimSymlinks: true, errorOnExist: true, force: false }) };
  for (const name of ['claude-code', 'cursor', 'workbuddy', 'kimi', 'minimax']) {
    const dest = join(w.userHome, 'assembled', name);
    await assemblePlugin(ctx, name, dest, AGENT_DRIVERS.find((driver) => driver.wrapper === name)?.skillAt);
    assert.deepEqual(digest(dest), digest(join(REPO, 'dist', 'plugins', name)), name);
  }
  // WorkBuddy's and Kimi Work's carry the skill at their root, and no skills/ folder.
  for (const name of ['workbuddy', 'kimi']) {
    assert.ok(existsSync(join(REPO, 'dist', 'plugins', name, 'SKILL.md')), name);
    assert.equal(existsSync(join(REPO, 'dist', 'plugins', name, 'skills')), false, name);
  }
  // MiniMax Code's is a light plugin: its wrapper is the whole plugin, with no runtime (no vendor/ in its skill).
  assert.equal(existsSync(join(REPO, 'dist', 'plugins', 'minimax', 'skills', 'open-artifacts', 'vendor')), false);
});
