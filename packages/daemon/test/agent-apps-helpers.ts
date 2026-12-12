/**
 * What the `agents` engine's tests share: a world of temporary folders (a home folder, an Open Artifacts home, a
 * runtime folder with the plugin wrappers), a context that runs the fake agent apps in process
 * (`e2e/lib/fake-agent-apps.mjs`) and records every call, and the fixtures (`fixtures/agent-apps/`) planted in it.
 */

import { tempDir } from './helpers.ts';
import { cp } from 'node:fs/promises';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { AgentsContext, DaemonControl, ExecResult } from '../src/agent-apps/context.ts';
import { doubaoSkillFile } from '../src/doubao-package.ts';

const here = dirname(fileURLToPath(import.meta.url));
export const REPO = resolve(here, '..', '..', '..');
export const FIXTURES = join(here, 'fixtures', 'agent-apps');

type FakeApp = (options: { app: string; args: readonly string[]; home: string; env: NodeJS.ProcessEnv }) => ExecResult;
const fakeModule = (await import(pathToFileURL(join(REPO, 'e2e', 'lib', 'fake-agent-apps.mjs')).href)) as { fakeAgentApp: FakeApp };

/** The wrappers a test runtime carries, and each one's manifest. */
export const WRAPPER_MANIFESTS: Record<string, string> = {
  'claude-code': join('.claude-plugin', 'plugin.json'),
  codex: 'plugin.json',
  copilot: 'plugin.json',
  grok: join('.grok-plugin', 'plugin.json'),
  cursor: join('.cursor-plugin', 'plugin.json'),
  antigravity: 'plugin.json',
  hermes: 'plugin.yaml',
  devin: 'plugin.json',
  zcode: join('.zcode-plugin', 'plugin.json'),
  workbuddy: join('.codebuddy-plugin', 'plugin.json'),
  kimi: 'kimi.plugin.json',
};

const MARKETPLACES: Record<string, (wrapper: string) => unknown> = {
  [join('.claude-plugin', 'marketplace.json')]: () => ({ name: 'open-artifacts', plugins: [{ name: 'open-artifacts', source: './claude-code' }] }),
  [join('.agents', 'plugins', 'marketplace.json')]: () => ({ name: 'open-artifacts', plugins: [{ name: 'open-artifacts', source: { source: 'local', path: './codex' } }] }),
  [join('.github', 'plugin', 'marketplace.json')]: () => ({ name: 'open-artifacts', plugins: [{ name: 'open-artifacts', source: './copilot' }] }),
  [join('.codebuddy-plugin', 'marketplace.json')]: () => ({ name: 'open-artifacts', plugins: [{ name: 'open-artifacts', source: './workbuddy' }] }),
};

export function writeJsonAt(file: string, value: unknown): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);
}

/** A plugin manifest (name and version) at `dir/manifest`. */
export function manifestAt(dir: string, manifest: string, name: string, version: string): void {
  writeJsonAt(join(dir, manifest), { name, version });
}

/** A PNG header of `side`×`side` (all the Doubao package check reads of an icon). */
function pngHeader(side: number): Buffer {
  const out = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(out, 0);
  out.writeUInt32BE(13, 8);
  out.write('IHDR', 12, 'latin1');
  out.writeUInt32BE(side, 16);
  out.writeUInt32BE(side, 20);
  return out;
}

/**
 * Doubao Work's plugin at `version`, whole as the skill build writes it (`vendor/agent-plugins/doubao/`): `plugin.json`
 * with its icon, and a light skill of its own (SKILL.md and the launcher), which the Doubao package check accepts.
 */
export function fakeDoubaoPlugin(dir: string, version: string): void {
  writeJsonAt(join(dir, 'plugin.json'), {
    name: 'open-artifacts',
    version,
    description: '在本机做幻灯片。Slides on this computer.',
    extensions: { 'com.doubao': { displayName: { zh: 'Open Artifacts', en: 'Open Artifacts' }, icon: './com.doubao/assets/plugin-icon.png' } },
  });
  mkdirSync(join(dir, 'com.doubao', 'assets'), { recursive: true });
  writeFileSync(join(dir, 'com.doubao', 'assets', 'plugin-icon.png'), pngHeader(512));
  const skill = join(dir, 'skills', 'open-artifacts');
  mkdirSync(join(skill, 'scripts'), { recursive: true });
  writeFileSync(join(skill, 'SKILL.md'), doubaoSkillFile({ body: '# Make an artifact\n\nThe light skill.\n', version }));
  writeFileSync(join(skill, 'scripts', 'open-artifacts.mjs'), '// the launcher\n');
}

/**
 * MiniMax Code's plugin at `version`, whole as the skill build writes it (`vendor/agent-plugins/minimax/`): its native
 * manifest (`.minimax-plugin/plugin.json`) with the files it names, and a light skill of its own (SKILL.md and the
 * launcher).
 */
export function fakeMiniMaxPlugin(dir: string, version: string): void {
  writeJsonAt(join(dir, '.minimax-plugin', 'plugin.json'), {
    schemaVersion: 1,
    name: 'open-artifacts',
    displayName: 'Open Artifacts',
    version,
    description: 'Slides on this computer.',
    author: 'Open Artifacts',
    icon: 'assets/icon.png',
    category: 'Productivity',
    exampleQueries: ['Make a deck'],
    apps: [],
    mcpServers: ['open-artifacts.mcp.json'],
    skills: ['skills/open-artifacts/SKILL.md'],
    hooks: ['hooks/hooks.json'],
  });
  const launcher = './skills/open-artifacts/scripts/open-artifacts.mjs';
  writeJsonAt(join(dir, 'open-artifacts.mcp.json'), { schemaVersion: 1, mcpServers: { 'open-artifacts': { type: 'stdio', command: 'node', args: [launcher, 'mcp', '--harness', 'minimax'], timeout: 600000 } } });
  writeJsonAt(join(dir, 'hooks', 'hooks.json'), { hooks: { SessionStart: [{ hooks: [{ type: 'command', command: `node "\${MINIMAX_PLUGIN_ROOT}/${launcher.slice(2)}" hook SessionStart --harness minimax`, timeout: 10 }] }] } });
  mkdirSync(join(dir, 'assets'), { recursive: true });
  writeFileSync(join(dir, 'assets', 'icon.png'), pngHeader(512));
  writeFileSync(join(dir, 'README.md'), 'minimax\n');
  const skill = join(dir, 'skills', 'open-artifacts');
  mkdirSync(join(skill, 'scripts'), { recursive: true });
  writeFileSync(join(skill, 'SKILL.md'), '---\nname: open-artifacts\ndescription: Make artifacts.\n---\n\nThe light skill.\n');
  writeFileSync(join(skill, 'scripts', 'open-artifacts.mjs'), '// the launcher\n');
}

/** A runtime (skill) folder carrying plugin version `version`, with every wrapper (Doubao Work's and MiniMax Code's too) and marketplace file. */
export function fakeRuntime(dir: string, version: string): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), '---\nname: open-artifacts\n---\n\nThe skill.\n');
  writeJsonAt(join(dir, 'vendor', 'runtime.json'), { version });
  writeJsonAt(join(dir, 'reference', 'notes.json'), {});
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  writeFileSync(join(dir, 'scripts', 'open-artifacts.mjs'), '// the launcher\n');
  const plugins = join(dir, 'vendor', 'agent-plugins');
  for (const [wrapper, manifest] of Object.entries(WRAPPER_MANIFESTS)) {
    if (manifest.endsWith('.yaml')) {
      mkdirSync(join(plugins, wrapper), { recursive: true });
      writeFileSync(join(plugins, wrapper, manifest), `name: open-artifacts\nversion: ${version}\nkind: standalone\n`);
    } else manifestAt(join(plugins, wrapper), manifest, 'open-artifacts', version);
    writeFileSync(join(plugins, wrapper, 'README.md'), `${wrapper}\n`);
  }
  fakeDoubaoPlugin(join(plugins, 'doubao'), version);
  fakeMiniMaxPlugin(join(plugins, 'minimax'), version);
  for (const [file, make] of Object.entries(MARKETPLACES)) writeJsonAt(join(plugins, 'marketplace', file), make(file));
  return dir;
}

/** One call to an app's command line. */
export interface Call {
  app: string;
  args: string[];
  /** The environment it ran with. */
  env: NodeJS.ProcessEnv;
}

/** A daemon stub: alive or not, its command line, and what was done to it. */
export interface FakeDaemon extends DaemonControl {
  alive: { pid: number; version: string; startedAt: string } | null;
  line: string | null;
  done: string[];
}

export function fakeDaemon(): FakeDaemon {
  const daemon: FakeDaemon = {
    alive: null,
    line: null,
    done: [],
    state: () => daemon.alive,
    stop: async () => {
      daemon.done.push('stop');
      daemon.alive = null;
    },
    ensure: async () => void daemon.done.push('ensure'),
    commandLine: async () => daemon.line,
  };
  return daemon;
}

/** A test world. */
export interface World {
  userHome: string;
  home: string;
  runtimeDir: string;
  /** `<home>/agent-plugins`. */
  market: string;
  /** Another local folder (a checkout's `dist/plugins`). */
  other: string;
  calls: Call[];
  daemon: FakeDaemon;
  ctx: AgentsContext;
  /** Makes app `program`'s command line findable (an empty file in the world's bin folder). */
  install(program: string): string;
  /** Plants fixture `name` (`claude/installed`) in the home folder. */
  plant(name: string): void;
  /** A new context with `version` carried (a runtime of that version). */
  withVersion(version: string): AgentsContext;
}

const exe = (name: string): string => (process.platform === 'win32' ? `${name}.exe` : name);

/** Where `file` really is (a link followed), else `file`. */
function realOf(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    return file;
  }
}

/** A fresh world: the apps' command lines are absent until `install`ed; nothing of the real computer is read. */
export function world(options: { version?: string; programs?: string[]; overrides?: Partial<AgentsContext> } = {}): World {
  const root = tempDir('open-artifacts-agents-');
  const userHome = join(root, 'home');
  const home = join(root, 'oa-home');
  const bin = join(root, 'bin');
  const other = join(root, 'checkout', 'dist', 'plugins');
  mkdirSync(userHome, { recursive: true });
  mkdirSync(bin, { recursive: true });
  const calls: Call[] = [];
  const daemon = fakeDaemon();
  let clock = Date.parse('2026-12-05T10:00:00Z');
  const make = (version: string): AgentsContext => {
    const runtimeDir = join(root, `runtime-${version}`);
    if (!existsSync(runtimeDir)) fakeRuntime(runtimeDir, version);
    return {
      userHome,
      home,
      env: { PATH: '' },
      platform: process.platform,
      runtimeDir,
      version,
      appDirs: [],
      binDirs: [bin],
      loginPath: () => null,
      exists: existsSync,
      exec: async (file, args, { env }) => {
        let app = file.split(/[\\/]/).pop()!.replace(/\.(?:exe|cmd)$/i, '');
        // DeepSeek Harness's command line is the app's own inside it (or linked to it there); elsewhere it is npm's.
        if (app === 'dsh' && !/[\\/]resources[\\/]runtime[\\/]cli[\\/]bin[\\/]dsh(?:\.cmd)?$/i.test(realOf(file))) app = 'dsh-cli';
        // WorkBuddy's is CodeBuddy Code's `codebuddy`, inside its `.app`.
        if (app === 'codebuddy' && /[\\/]WorkBuddy[^\\/]*\.app[\\/]/.test(file)) app = 'workbuddy';
        calls.push({ app, args: [...args], env });
        return fakeModule.fakeAgentApp({ app, args, home: userHome, env });
      },
      copyTree: (from, to) => cp(from, to, { recursive: true, verbatimSymlinks: true, errorOnExist: true, force: false }),
      daemon,
      profiles: () => [],
      now: () => new Date((clock += 1000)),
      ...options.overrides,
    };
  };
  const ctx = make(options.version ?? '0.25.0');
  const w: World = {
    userHome,
    home,
    runtimeDir: ctx.runtimeDir!,
    market: join(home, 'agent-plugins'),
    other,
    calls,
    daemon,
    ctx,
    install(program) {
      const file = join(bin, exe(program));
      writeFileSync(file, '');
      return file;
    },
    plant(name) {
      plantFixture(name, userHome, { HOME: userHome, MARKET: join(home, 'agent-plugins'), OTHER: other });
    },
    withVersion: (version) => make(version),
  };
  for (const program of options.programs ?? []) w.install(program);
  return w;
}

/**
 * Copies fixture `name` into `dest`, expanding paths rooted at `<HOME>`, `<MARKET>` and `<OTHER>` with native separators
 * before escaping them for JSON and TOML. A folder named `_node_modules` is planted as `node_modules` (git ignores it).
 */
export function plantFixture(name: string, dest: string, vars: Record<string, string>): void {
  const from = join(FIXTURES, name);
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const path = join(dir, entry);
      if (statSync(path).isDirectory()) {
        walk(path);
        continue;
      }
      const to = join(dest, ...relative(from, path).split(sep).map((part) => (part === '_node_modules' ? 'node_modules' : part)));
      mkdirSync(dirname(to), { recursive: true });
      const text = readFileSync(path, 'utf8').replace(/<([A-Z]+)>(\/[^"\r\n]*)?/g, (placeholder, key: string, suffix?: string) => {
        const root = vars[key];
        if (root === undefined) return placeholder;
        return JSON.stringify(suffix ? join(root, suffix) : root).slice(1, -1);
      });
      writeFileSync(to, text);
    }
  };
  walk(from);
}

/** Whether this process may make symbolic links (Windows without developer mode may not). */
export const canSymlink: boolean = (() => {
  const dir = tempDir('open-artifacts-link-');
  try {
    mkdirSync(join(dir, 'a'));
    symlinkSync(join(dir, 'a'), join(dir, 'b'), 'dir');
    return true;
  } catch {
    return false;
  }
})();

/** Every file under `dir` (relative, `/`-separated), sorted. */
export function filesUnder(dir: string): string[] {
  const out: string[] = [];
  const walk = (at: string): void => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name);
      if (entry.isDirectory()) walk(path);
      else out.push(relative(dir, path).split(/[\\/]/).join('/'));
    }
  };
  walk(dir);
  return out.sort();
}
