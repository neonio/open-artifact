/**
 * The names Open Artifacts had before 0.23, when it was "Open Artifact", where they still turn up on a person's
 * machine: environment variables (`OPEN_ARTIFACT_*`, set by adapters, plugins, launchers and shell profiles written for
 * 0.22 and older), the home folder (`~/.agents/open-artifact`, where every install before 0.23 keeps its library) and
 * the folder new artifacts go to (`~/OpenArtifact`). The new names are the only ones written; the old ones are read
 * here, and only here, so they can go away together once no install uses them.
 *
 * Every process entry point that reads our variables calls {@link adoptLegacyEnv} first, so the rest of the code reads
 * the new names only. A child process gets both spellings ({@link withLegacyEnv}): it may be a runtime, a type server
 * or a tool of an older version. The home is found with {@link resolveHome}, which moves an old home to the new place
 * once.
 */

import { lstatSync, mkdtempSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, rmdirSync, statSync, symlinkSync, type BigIntStats } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

/** The prefix of our environment variables. */
export const ENV_PREFIX = 'OPEN_ARTIFACTS_';
/** The prefix before 0.23: adapters, launchers and shell profiles written for 0.22 and older still set it. */
export const LEGACY_ENV_PREFIX = 'OPEN_ARTIFACT_';

/** The Open Artifacts home when none is named. */
export const DEFAULT_HOME = '~/.agents/open-artifacts';
/**
 * The home before 0.23. An old install's library is there until a new version moves it ({@link resolveHome}); an old
 * adapter names it explicitly, and an old runtime uses it when none is named.
 */
export const LEGACY_HOME = '~/.agents/open-artifact';

/** The person's Open Artifacts folder (`homeWorkspace`) when nothing is saved. */
export const DEFAULT_HOME_WORKSPACE = '~/OpenArtifacts';
/** That folder before 0.23: a person who already has it keeps it ({@link defaultHomeWorkspace}). */
export const LEGACY_HOME_WORKSPACE = '~/OpenArtifact';

/** The old name of one of our variables (`OPEN_ARTIFACTS_HOME` → `OPEN_ARTIFACT_HOME`); `undefined` for any other name. */
export function legacyEnvName(name: string): string | undefined {
  return name.startsWith(ENV_PREFIX) ? LEGACY_ENV_PREFIX + name.slice(ENV_PREFIX.length) : undefined;
}

/** The value of one of our variables in `env` that may not have adopted the old names: the new name's, else the old one's. */
export function envValue(env: NodeJS.ProcessEnv | undefined, name: string): string | undefined {
  if (!env) return undefined;
  if (env[name] !== undefined) return env[name];
  const legacy = legacyEnvName(name);
  return legacy ? env[legacy] : undefined;
}

/**
 * Gives every old variable that is set its new name, when the new name is not set (`''` counts as set: it is how a
 * variable is cleared for a child). Changes `env` in place and returns the new names it set. Call it first thing in a
 * process entry point, before any module reads a variable (an ES module reads its imports first: put the call in a
 * module of its own and import that first).
 */
export function adoptLegacyEnv(env: NodeJS.ProcessEnv = process.env): string[] {
  const adopted: string[] = [];
  for (const key of Object.keys(env)) {
    if (!key.startsWith(LEGACY_ENV_PREFIX) || env[key] === undefined) continue;
    const name = ENV_PREFIX + key.slice(LEGACY_ENV_PREFIX.length);
    if (env[name] !== undefined) continue;
    env[name] = env[key];
    adopted.push(name);
  }
  return adopted;
}

/**
 * The environment for a child process: a copy of `env` in which each of our variables also has its old name, for a
 * runtime, type server or tool of a version before 0.23. The new names decide: an old name whose new one is not set is
 * dropped (so a variable deleted for the child, by its new name, is gone in both spellings). Adopt the old names of
 * the source first (`adoptLegacyEnv` on a copy) when it may have only those.
 */
export function withLegacyEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) if (!key.startsWith(LEGACY_ENV_PREFIX)) out[key] = value;
  for (const [key, value] of Object.entries(out)) {
    const legacy = legacyEnvName(key);
    if (legacy && value !== undefined) out[legacy] = value;
  }
  return out;
}

/** The home named in `env` (`OPEN_ARTIFACTS_HOME`, else the old `OPEN_ARTIFACT_HOME`); `undefined` when neither is set. */
export function homeFromEnv(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env.OPEN_ARTIFACTS_HOME || env.OPEN_ARTIFACT_HOME || undefined;
}

/** `path` with a leading `~` (`~/`, or `~\` on Windows) as the folder `userHome`. */
export function expandUserHome(path: string, userHome: string = homedir()): string {
  if (path === '~') return userHome;
  if (path.startsWith('~/') || (process.platform === 'win32' && path.startsWith('~\\'))) return join(userHome, path.slice(2));
  return path;
}

/** How {@link resolveHome} chose the home. */
export type HomeChoice =
  /** A home other than the two default ones was named: used as it is. */
  | 'explicit'
  /** The default home: it was there, or no home was (it is made when needed). */
  | 'new'
  /** The old home became available at the default place just now, with a link to the library at the old path. */
  | 'moved'
  /** The old home and the new one are both folders: the old one is used, nothing is moved. */
  | 'both'
  /** The old home could not be moved: it is used this time, and the move is tried again by the next process. */
  | 'move-failed';

/** What {@link resolveHomeDetail} found. */
export interface HomeResolution {
  /** The home folder, absolute. */
  path: string;
  choice: HomeChoice;
  /** The default home and the old one, absolute. */
  defaultPath: string;
  legacyPath: string;
  /** One line for the daemon's log and for `open-artifacts doctor` when the old home is involved. */
  note?: string;
  /** For `both` and `move-failed`: what the person can do. */
  fix?: string;
}

/** Options of {@link resolveHome}. */
export interface ResolveHomeOptions {
  /** The home asked for (a `--home` argument, a host's option). Left out: `OPEN_ARTIFACTS_HOME` of `env` (or its old name). */
  home?: string;
  env?: NodeJS.ProcessEnv;
  /** The person's home folder (`~`). Default `os.homedir()`. */
  userHome?: string;
  /** `false`: look again instead of using what this process found before (tests). */
  cache?: boolean;
}

const resolved = new Map<string, HomeResolution>();
const RENAME_RETRY_DELAY_MS = 20;
const RENAME_RETRIES = 50;
const RENAME_CONTENTION_ERRORS = new Set(['EBUSY', 'EEXIST', 'ENOENT', 'ENOTEMPTY']);

/** Whether two paths are the same folder by name (case aside on Windows, whose folder names ignore it). */
function samePath(a: string, b: string): boolean {
  const left = resolve(a);
  const right = resolve(b);
  return process.platform === 'win32' ? left.toLowerCase() === right.toLowerCase() : left === right;
}

function lstatOrNull(path: string): BigIntStats | null {
  try {
    return lstatSync(path, { bigint: true });
  } catch {
    return null;
  }
}

function statOrNull(path: string): BigIntStats | null {
  try {
    return statSync(path, { bigint: true });
  } catch {
    return null;
  }
}

function isDirectory(path: string): boolean {
  return statOrNull(path)?.isDirectory() ?? false;
}

function realOrNull(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

function errorText(error: unknown): string {
  return (error as NodeJS.ErrnoException)?.code ?? (error as Error)?.message ?? String(error);
}

/** A link at `at` to the folder `target` (a junction on Windows, which needs no privilege). */
function linkFolder(target: string, at: string): void {
  if (process.platform !== 'win32') {
    symlinkSync(target, at, 'dir');
    return;
  }
  // Windows creates a regular directory before turning it into a junction. Publish the finished junction in one
  // rename so another start cannot mistake the directory for a separate legacy home.
  const staging = mkdtempSync(join(dirname(at), '.open-artifact-move-'));
  try {
    const junction = join(staging, 'link');
    symlinkSync(target, junction, 'junction');
    renameSync(junction, at);
  } finally {
    try {
      rmSync(staging, { recursive: true, force: true });
    } catch {
      // Cleanup cannot change whether the junction was published.
    }
  }
}

/**
 * Makes the library available at the new path and keeps the old path working for older versions. Returns `null`
 * on success. If installing the compatibility link fails after a rename, it tries to move the library back.
 */
function moveHome(legacy: string, target: string, copyLink: boolean): { error: string; stage: 'move' | 'rolled-back' | 'rollback-failed' } | null {
  try {
    if (copyLink) {
      // Rename can replace an existing symlink on POSIX. Create the new link exclusively so another process's
      // completed move cannot be replaced. The paths are siblings, so relative link targets still work.
      linkFolder(readlinkSync(legacy), target);
      return null;
    }
    renameSync(legacy, target);
  } catch (error) {
    return { error: errorText(error), stage: 'move' };
  }
  try {
    linkFolder(target, legacy);
    return null;
  } catch (first) {
    // A process of an older version made the old folder again between the two steps. An empty one gives way.
    try {
      const at = lstatSync(legacy);
      if (at.isDirectory() && !at.isSymbolicLink() && readdirSync(legacy).length === 0) {
        rmdirSync(legacy);
        linkFolder(target, legacy);
        return null;
      }
    } catch {
      /* moved back below */
    }
    try {
      renameSync(target, legacy);
      return { error: errorText(first), stage: 'rolled-back' };
    } catch {
      return { error: errorText(first), stage: 'rollback-failed' };
    }
  }
}

function defaults(userHome: string): { defaultPath: string; legacyPath: string } {
  return { defaultPath: resolve(expandUserHome(DEFAULT_HOME, userHome)), legacyPath: resolve(expandUserHome(LEGACY_HOME, userHome)) };
}

/** The home named, when it is not one of the two default places; `null` otherwise. */
function explicitHome(given: string | undefined, userHome: string): HomeResolution | null {
  if (!given) return null;
  const base = defaults(userHome);
  const path = resolve(expandUserHome(given, userHome));
  // Either default named explicitly (an older adapter names the old one; a parent process passes on what it found)
  // is the default: every process then settles on the same folder.
  if (samePath(path, base.defaultPath) || samePath(path, base.legacyPath)) return null;
  return { path, choice: 'explicit', ...base };
}

function decide(userHome: string, migrate: boolean, retriesLeft = RENAME_RETRIES): HomeResolution {
  const base = defaults(userHome);
  const { defaultPath, legacyPath } = base;
  const current = statOrNull(defaultPath);
  const old = lstatOrNull(legacyPath);
  const oldIsFolder = !!old && old.isDirectory() && !old.isSymbolicLink();
  // A link at the old place that leads to a folder (the person's own) also counts as the old home.
  const oldLeadsToFolder = !!old && old.isSymbolicLink() && isDirectory(legacyPath);
  if (current?.isDirectory()) {
    if (oldIsFolder) {
      // During a concurrent rename, both lookups can briefly see the same directory under different names.
      if (old.ino !== 0n && old.dev === current.dev && old.ino === current.ino) return { path: defaultPath, choice: 'new', ...base };
      const realDefault = realOrNull(defaultPath);
      if (realDefault && realDefault === realOrNull(legacyPath)) return { path: defaultPath, choice: 'new', ...base };
      return {
        path: legacyPath,
        choice: 'both',
        ...base,
        note: `Both ${legacyPath} (the home before 0.23) and ${defaultPath} exist: using ${legacyPath} and moving nothing.`,
        fix: `Keep one of them: move what you need from ${defaultPath} into ${legacyPath} and delete ${defaultPath} (it is then moved there on the next start), or delete ${legacyPath} to use ${defaultPath}.`,
      };
    }
    return { path: defaultPath, choice: 'new', ...base };
  }
  if (!oldIsFolder && !oldLeadsToFolder) return { path: defaultPath, choice: 'new', ...base };
  if (!migrate) return { path: legacyPath, choice: 'move-failed', ...base, note: `Using the home ${legacyPath} (the home before 0.23).` };
  const copyLink = oldLeadsToFolder && process.platform !== 'win32';
  const failed = moveHome(legacyPath, defaultPath, copyLink);
  if (!failed) {
    const note = copyLink
      ? `The home ${defaultPath} now links to the same folder as ${legacyPath}.`
      : `Moved the home ${legacyPath} to ${defaultPath}; ${legacyPath} now links to it.`;
    return { path: defaultPath, choice: 'moved', ...base, note };
  }
  if (failed.stage === 'rollback-failed') {
    return {
      path: defaultPath,
      choice: 'moved',
      ...base,
      note: `Moved the home ${legacyPath} to ${defaultPath}, but could not leave a link at ${legacyPath} (${failed.error}): versions before 0.23 use ${legacyPath}.`,
    };
  }
  // Windows can refuse a competing rename before the destination becomes visible. Recheck both paths after a short
  // wait. If the old home stays locked, fall back as usual once the retry budget is spent.
  if (failed.stage === 'move' && retriesLeft > 0 && RENAME_CONTENTION_ERRORS.has(failed.error)) {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, RENAME_RETRY_DELAY_MS);
    return decide(userHome, true, retriesLeft - 1);
  }
  // Another process may have moved it meanwhile (the default is there now): look again, without moving.
  if (isDirectory(defaultPath)) return decide(userHome, false);
  return {
    path: legacyPath,
    choice: 'move-failed',
    ...base,
    note: `Could not move the home ${legacyPath} to ${defaultPath} (${failed.error}): using ${legacyPath}; the move is tried again on the next start.`,
    fix: `Quit every app that uses Open Artifacts (its daemon: open-artifacts daemon stop), then start again.`,
  };
}

/**
 * The Open Artifacts home, and how it was chosen (see {@link resolveHome}).
 */
export function resolveHomeDetail(options: ResolveHomeOptions = {}): HomeResolution {
  const userHome = options.userHome ?? homedir();
  const given = options.home || homeFromEnv(options.env ?? process.env);
  const explicit = explicitHome(given, userHome);
  if (explicit) return explicit;
  // The default home is looked at once per process: a home that could not be moved is tried again by the next one.
  const key = resolve(userHome);
  if (options.cache !== false) {
    const known = resolved.get(key);
    if (known) return known;
  }
  const found = decide(userHome, true);
  resolved.set(key, found);
  return found;
}

/**
 * The Open Artifacts home folder (absolute):
 * - a home named (`home`, else `OPEN_ARTIFACTS_HOME`, else the old `OPEN_ARTIFACT_HOME`) is used as it is, unless it is
 *   one of the two default places, which counts as none named;
 * - the default `~/.agents/open-artifacts` when it exists, except when the old `~/.agents/open-artifact` is a folder
 *   too (not a link): then the old one, and nothing is moved (the daemon's log and `doctor` say so);
 * - the old home when only it exists is moved to the default place, and a link (a junction on Windows) left where it
 *   was. An existing POSIX symlink is copied to the new path. When the move fails, the old home is used this time
 *   and the next process tries again;
 * - neither: the default.
 *
 * Found once per process (the same answer every time); safe when several processes start at once.
 */
export function resolveHome(options: ResolveHomeOptions = {}): string {
  return resolveHomeDetail(options).path;
}

/**
 * The person's Open Artifacts folder when nothing is saved: `~/OpenArtifacts`, or the old `~/OpenArtifact` when only
 * that one exists (as a `~` path, like the setting).
 */
export function defaultHomeWorkspace(userHome: string = homedir()): string {
  if (lstatOrNull(join(userHome, 'OpenArtifacts'))) return DEFAULT_HOME_WORKSPACE;
  return isDirectory(join(userHome, 'OpenArtifact')) ? LEGACY_HOME_WORKSPACE : DEFAULT_HOME_WORKSPACE;
}
