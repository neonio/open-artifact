/**
 * Finding an agent app's command line, and `node`, the way a person's terminal would: an app started from the Finder
 * does not get the terminal's PATH. In order, the first that exists:
 *
 *   1. `OPEN_ARTIFACTS_<PROGRAM>_BIN` (as the profiles' `generate.command` already read: CLAUDE, CODEX, COPILOT, …);
 *   2. this process's PATH;
 *   3. the login shell's PATH (not on Windows; read at most once, `context.ts`);
 *   4. the usual places: /opt/homebrew/bin, /usr/local/bin, ~/.local/bin, ~/.bun/bin, ~/.npm-global/bin, and the app's
 *      own places (inside its `.app`).
 *
 * An app whose own command line is only the one inside its `.app` (`placesOnly`: Orca) skips 2 to 4 but its own places;
 * one whose own command line is the best of several (`placesFirst`: DeepSeek Harness, whose `.app` carries one and npm
 * another) looks at its own places before 2 to 4.
 *
 * On Windows, in each folder `<program>.exe`, else `<program>.cmd` (PATHEXT's order). A `.cmd` is npm's (or pnpm's,
 * Yarn's) command shim: it is run as the Node.js script or `.exe` it wraps, never through `cmd.exe` (`shims.ts`). The
 * usual places there: ~/.local/bin (Claude Code's installer, uv), %APPDATA%\npm, %PNPM_HOME% (else
 * %LOCALAPPDATA%\pnpm), ~/.bun/bin, %LOCALAPPDATA%\Microsoft\WinGet\Links, Scoop's shims, %NVM_SYMLINK% and
 * %ProgramFiles%\nodejs (where nvm-windows and the Node.js installer put `node.exe`, and npm's commands with nvm).
 */

import { posix, win32 } from 'node:path';
import { compareVersions } from '@openartifactsai/harness-kit';
import { shellWord } from '../paths.ts';
import type { AgentsContext } from './context.ts';

/** The oldest Node.js the plugins run on. */
export const NODE_MIN = '22.18.0';

/** The variable that names a program's path (`claude` → `OPEN_ARTIFACTS_CLAUDE_BIN`). */
export const programVariable = (program: string): string => `OPEN_ARTIFACTS_${program.toUpperCase().replace(/[^A-Z0-9]/g, '_')}_BIN`;

/**
 * A variable of the context's environment. On Windows its name in any case, as Windows reads it: a copy of the
 * environment is a plain object, and a shell may have named it `PROGRAMFILES` or `Path`.
 */
function envValue(ctx: AgentsContext, name: string): string | undefined {
  if (ctx.platform !== 'win32' || ctx.env[name] !== undefined) return ctx.env[name];
  const key = Object.keys(ctx.env).find((each) => each.toUpperCase() === name.toUpperCase());
  return key === undefined ? undefined : ctx.env[key];
}

/** The PATH the engine runs programs with: this process's, then the login shell's, then the usual places (no repeats). */
export function mergedPath(ctx: AgentsContext): string {
  const { delimiter } = ctx.platform === 'win32' ? win32 : posix;
  const dirs: string[] = [];
  const add = (list: string | null | undefined): void => {
    for (const dir of String(list ?? '').split(delimiter)) if (dir && !dirs.includes(dir)) dirs.push(dir);
  };
  add(envValue(ctx, 'PATH') ?? ctx.env.Path);
  add(ctx.loginPath());
  for (const dir of usualDirs(ctx)) if (!dirs.includes(dir)) dirs.push(dir);
  return dirs.join(delimiter);
}

/** The usual places command lines are installed to. */
function usualDirs(ctx: AgentsContext): string[] {
  if (ctx.platform === 'win32') return windowsDirs(ctx);
  const { join } = posix;
  return [...ctx.binDirs, join(ctx.userHome, '.local', 'bin'), join(ctx.userHome, '.bun', 'bin'), join(ctx.userHome, '.npm-global', 'bin')];
}

/** The usual places on Windows (see the file's comment): from the environment where it names them, else under `~`. */
function windowsDirs(ctx: AgentsContext): string[] {
  const { join, isAbsolute } = win32;
  const named = (name: string): string | null => {
    const value = envValue(ctx, name)?.trim();
    return value && isAbsolute(value) ? value : null;
  };
  const home = ctx.userHome;
  const appData = named('APPDATA') ?? join(home, 'AppData', 'Roaming');
  const localAppData = named('LOCALAPPDATA') ?? join(home, 'AppData', 'Local');
  const programFiles = named('ProgramFiles');
  const nvm = named('NVM_SYMLINK');
  return [
    ...ctx.binDirs,
    join(home, '.local', 'bin'),
    join(appData, 'npm'),
    named('PNPM_HOME') ?? join(localAppData, 'pnpm'),
    join(home, '.bun', 'bin'),
    join(localAppData, 'Microsoft', 'WinGet', 'Links'),
    join(named('SCOOP') ?? join(home, 'scoop'), 'shims'),
    ...(nvm ? [nvm] : []),
    ...(programFiles ? [join(programFiles, 'nodejs')] : []),
  ];
}

/**
 * Where `program` is (absolute), or `null`. `places` are the app's own places, looked at last (`placesFirst`: first;
 * `placesOnly`: the only ones). The login shell is asked only when nothing earlier has it.
 */
export function findProgram(ctx: AgentsContext, program: string, places: readonly string[] = [], options: { placesOnly?: boolean; placesFirst?: boolean } = {}): string | null {
  const path = ctx.platform === 'win32' ? win32 : posix;
  const named = envValue(ctx, programVariable(program))?.trim();
  if (named) return path.isAbsolute(named) && ctx.exists(named) ? named : null;
  const own = places.find((candidate) => ctx.exists(candidate)) ?? null;
  if (options.placesOnly || (options.placesFirst && own)) return own;
  const files = ctx.platform === 'win32' ? [`${program}.exe`, `${program}.cmd`] : [program];
  const inDir = (dir: string): string | null => {
    if (!dir || !path.isAbsolute(dir)) return null;
    for (const file of files) {
      const candidate = path.join(dir, file);
      if (ctx.exists(candidate)) return candidate;
    }
    return null;
  };
  const inDirs = (dirs: readonly string[]): string | null => {
    for (const dir of dirs) {
      const found = inDir(dir);
      if (found) return found;
    }
    return null;
  };
  // A Windows PATH may quote a folder ("C:\Program Files\x").
  const unquote = (dir: string): string => (ctx.platform === 'win32' ? dir.trim().replace(/^"(.*)"$/, '$1') : dir);
  const list = (value: string | null | undefined): string[] => String(value ?? '').split(path.delimiter).map(unquote);
  return (
    inDirs(list(envValue(ctx, 'PATH') ?? ctx.env.Path)) ??
    inDirs(list(ctx.loginPath())) ??
    inDirs(usualDirs(ctx)) ??
    own
  );
}

/** The `.app` of an app among the context's app folders (macOS), or `null`. */
export function findBundle(ctx: AgentsContext, names: readonly string[]): string | null {
  if (ctx.platform !== 'darwin') return null;
  for (const dir of ctx.appDirs) {
    for (const name of names) {
      const candidate = posix.join(dir, name);
      if (ctx.exists(candidate)) return candidate;
    }
  }
  return null;
}

/** The environment a program is run with: this process's, with the merged PATH (so `#!/usr/bin/env node` finds node). */
export function childEnv(ctx: AgentsContext): NodeJS.ProcessEnv {
  const env = { ...ctx.env };
  const merged = mergedPath(ctx);
  if (ctx.platform === 'win32' && env.Path !== undefined && env.PATH === undefined) env.Path = merged;
  else env.PATH = merged;
  return env;
}

/**
 * A command as one line to copy, its words quoted for `platform`, with the variables `env` set for it first
 * (`NAME=value …`; on Windows, `set "NAME=value" && …`).
 */
export function commandLine(file: string, args: readonly string[], platform: NodeJS.Platform, env: Record<string, string> = {}): string {
  const set = Object.entries(env).map(([name, value]) => (platform === 'win32' ? `set "${name}=${value}" && ` : `${name}=${shellWord(value, platform)} `));
  return set.join('') + [file, ...args].map((word) => shellWord(word, platform)).join(' ');
}

/** `node`: where it is, its version, and whether it is new enough. */
export async function probeNode(ctx: AgentsContext): Promise<{ path: string | null; version: string | null; ok: boolean }> {
  const path = findProgram(ctx, 'node');
  if (!path) return { path: null, version: null, ok: false };
  const run = await ctx.exec(path, ['--version'], { env: childEnv(ctx), timeoutMs: 3000 });
  const version = run.code === 0 ? (/v?(\d+\.\d+\.\d+)/.exec(run.stdout)?.[1] ?? null) : null;
  return { path, version, ok: !!version && compareVersions(version, NODE_MIN) >= 0 };
}
