/**
 * Finding Node.js to start the daemon with. OpenCode is a Bun-compiled program: `process.execPath` is OpenCode itself,
 * which cannot run the daemon's script, so the kit's own start (which runs `process.execPath`) is replaced by
 * {@link spawnDaemon}, given to `createHarness({ daemon: { spawn } })`. It is only called when no daemon runs: one that
 * Open Artifacts Desktop or another app started is used as it is.
 *
 * Where Node is looked for, first found first: `$OPEN_ARTIFACTS_NODE`, this process when it is Node itself, `PATH`,
 * the person's login shell (an app started from the Dock or a launcher does not have the shell's `PATH`), then the
 * usual places Node is installed in. Each is asked its version: it must be 22.18 or later.
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import type { DaemonStart } from '@openartifactsai/harness-kit';

/** The oldest Node.js the daemon runs on. */
export const NODE_MIN = { major: 22, minor: 18, patch: 0 } as const;

/** What {@link spawnDaemon} throws when there is no Node.js to start the daemon with. */
export const NO_NODE_MESSAGE =
  'Open Artifacts needs Node.js 22.18 or later to start its daemon, and none was found. Install Node.js, or set OPEN_ARTIFACTS_NODE to it.';

/** How long a candidate (or the login shell) may take to answer, ms. */
const ASK_TIMEOUT_MS = 3000;

/** Options of {@link findNode}: the computer it looks at, replaceable for tests. */
export interface FindNodeOptions {
  /** Default `process.env`. */
  env?: NodeJS.ProcessEnv;
  /** Default `process.platform`. */
  platform?: NodeJS.Platform;
  /** The home folder (default `os.homedir()`). */
  home?: string;
  /**
   * This process's executable when it is Node itself (default: `process.execPath` unless the process is Bun, as
   * OpenCode is); `null`: none.
   */
  self?: string | null;
  /** Runs a program and answers what it printed, or `null` when it failed or took too long. */
  run?: (file: string, args: string[], timeoutMs: number) => string | null;
  /** Whether a file is there (default `fs.existsSync`). */
  exists?: (path: string) => boolean;
}

/** The version a `node --version` printed, when it is one Open Artifacts runs on. */
export function nodeVersionOk(output: string | null | undefined): boolean {
  const match = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(output ?? '').trim());
  if (!match) return false;
  const [major, minor, patch] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (major !== NODE_MIN.major) return major > NODE_MIN.major;
  if (minor !== NODE_MIN.minor) return minor > NODE_MIN.minor;
  return patch >= NODE_MIN.patch;
}

const defaultRun = (file: string, args: string[], timeoutMs: number): string | null => {
  try {
    return execFileSync(file, args, { encoding: 'utf8', timeout: timeoutMs, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  } catch {
    return null;
  }
};

/** Node's version folders under `dir` (`v22.18.0`, …), newest first. */
function versionFolders(dir: string): string[] {
  try {
    const parse = (name: string): number[] => (/^v?(\d+)\.(\d+)\.(\d+)/.exec(name) ?? []).slice(1).map(Number);
    return readdirSync(dir)
      .filter((name) => parse(name).length === 3)
      .sort((a, b) => {
        const [x, y] = [parse(a), parse(b)];
        return y[0]! - x[0]! || y[1]! - x[1]! || y[2]! - x[2]!;
      });
  } catch {
    return [];
  }
}

/**
 * The places Node may be, in the order they are tried (the login shell's answer is not among them: {@link findNode}
 * asks it between `PATH` and these).
 */
export function nodeCandidates(options: FindNodeOptions = {}): { first: string[]; usual: string[] } {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const home = options.home ?? homedir();
  const windows = platform === 'win32';
  const exe = windows ? 'node.exe' : 'node';
  const self = options.self !== undefined ? options.self : process.versions.bun ? null : process.execPath;

  const first: string[] = [];
  if (env.OPEN_ARTIFACTS_NODE) first.push(env.OPEN_ARTIFACTS_NODE);
  if (self) first.push(self);
  const pathVar = env.PATH ?? env.Path ?? '';
  for (const dir of pathVar.split(windows ? ';' : ':')) if (dir) first.push(join(dir, exe));

  const usual: string[] = [];
  if (windows) {
    for (const root of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs')]) {
      if (root) usual.push(join(root, 'nodejs', exe));
    }
    if (env.APPDATA) for (const version of versionFolders(join(env.APPDATA, 'nvm'))) usual.push(join(env.APPDATA, 'nvm', version, exe));
  } else {
    usual.push('/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node', join(home, '.volta', 'bin', 'node'), join(home, '.local', 'bin', 'node'));
    const nvm = join(env.NVM_DIR || join(home, '.nvm'), 'versions', 'node');
    for (const version of versionFolders(nvm)) usual.push(join(nvm, version, 'bin', 'node'));
    for (const shims of [join(home, '.local', 'share', 'mise', 'shims'), join(home, '.asdf', 'shims')]) usual.push(join(shims, 'node'));
  }
  return { first, usual };
}

/** The `node` the person's login shell finds (macOS and Linux), or `null`. */
function loginShellNode(options: FindNodeOptions, run: NonNullable<FindNodeOptions['run']>): string | null {
  const env = options.env ?? process.env;
  if ((options.platform ?? process.platform) === 'win32' || !env.SHELL) return null;
  const output = run(env.SHELL, ['-ilc', 'command -v node'], ASK_TIMEOUT_MS);
  // A login shell may print more than the answer (a greeting): the last line that is a path.
  const lines = String(output ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('/'));
  return lines.at(-1) ?? null;
}

/** The first Node.js 22.18 or later found (see the file's comment), or `null`. */
export function findNode(options: FindNodeOptions = {}): string | null {
  const run = options.run ?? defaultRun;
  const exists = options.exists ?? existsSync;
  const asked = new Set<string>();
  const usable = (path: string | null): boolean => {
    if (!path || asked.has(path)) return false;
    asked.add(path);
    return exists(path) && nodeVersionOk(run(path, ['--version'], ASK_TIMEOUT_MS));
  };
  const { first, usual } = nodeCandidates(options);
  for (const path of first) if (usable(path)) return path;
  const fromShell = loginShellNode(options, run);
  if (usable(fromShell)) return fromShell;
  for (const path of usual) if (usable(path)) return path;
  return null;
}

/**
 * Starts the daemon as the kit would (`node <bin> daemon run`, detached, its output appended to `start.logFile`), with
 * the Node.js {@link findNode} finds. Throws {@link NO_NODE_MESSAGE} when there is none.
 */
export function spawnDaemon(start: DaemonStart, node: string | null = findNode()): ChildProcess {
  if (!node) throw new Error(NO_NODE_MESSAGE);
  mkdirSync(dirname(start.logFile), { recursive: true });
  const fd = openSync(start.logFile, 'a');
  try {
    const child = spawn(node, [start.bin, ...start.args], { detached: true, stdio: ['ignore', fd, fd], env: start.env, windowsHide: true });
    child.on('error', () => undefined);
    child.unref();
    return child;
  } finally {
    closeSync(fd);
  }
}
