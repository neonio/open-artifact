/**
 * Where Open Artifacts keeps its things. Every path can be moved with an
 * environment variable, so tests and dev checkouts never touch the real
 * home folder.
 */

import { mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve, sep } from 'node:path';
import { resolveHomeDetail, type HomeResolution } from '@openartifactsai/harness-kit/legacy';
import { OpenArtifactsError } from '@openartifactsai/protocol';

/**
 * One word of a command line an agent types: as it is, or in double quotes when it has spaces or shell characters
 * (on Windows, where a path cannot hold `"` and `\` is the separator, only quoted).
 */
export function shellWord(word: string, platform: NodeJS.Platform = process.platform): string {
  if (!/[\s"'$`\\]/.test(word)) return word;
  return platform === 'win32' ? `"${word}"` : `"${word.replace(/(["$`\\])/g, '\\$1')}"`;
}

/** What {@link scriptRunner} goes by (tests pass their own). */
export interface RunnerFacts {
  execPath: string;
  /** This process is the single-file executable (`node:sea`). */
  sea: boolean;
  /** Electron runs it (its binary is not a Node.js without `ELECTRON_RUN_AS_NODE`). */
  electron: boolean;
}

/** The facts of this process. */
export const runnerFacts = (): RunnerFacts => ({
  execPath: process.execPath,
  // Asked lazily, so a Node.js without `node:sea` (none this runtime supports, but Electron's may lack it) still loads.
  sea: !!process.getBuiltinModule?.('node:sea')?.isSea(),
  electron: !!process.versions.electron,
});

/**
 * The program an agent runs this runtime's scripts with (`<it> <script> …`): `node` under a plain Node.js (or Electron),
 * else the program actually running, quoted when needed: the single-file executable has no `node` beside it, and runs a
 * script given as its first argument.
 */
export function scriptRunner(facts: RunnerFacts = runnerFacts()): string {
  if (!facts.sea && (facts.electron || /^node(\.exe)?$/i.test(facts.execPath.split(/[\\/]/).pop() ?? ''))) return 'node';
  return shellWord(facts.execPath);
}

/** Expands a leading `~` to the home folder. */
export function expandHome(path: string): string {
  if (path === '~') return homedir();
  if (path.startsWith('~/')) return join(homedir(), path.slice(2));
  return path;
}

/**
 * `~/.agents/open-artifacts`, or `$OPEN_ARTIFACTS_HOME`. A home from before 0.23 (`~/.agents/open-artifact`) is moved
 * there the first time, or used where it is when that cannot be done ({@link homeResolution}).
 */
export function openArtifactsHome(): string {
  return homeResolution().path;
}

/** How {@link openArtifactsHome} was found (found once per process): what the daemon's log and `doctor` say about it. */
export function homeResolution(): HomeResolution {
  return resolveHomeDetail();
}

/** A path with its links resolved as far as it exists (the rest as written). */
function realOrResolved(path: string): string {
  let at = resolve(path);
  const rest: string[] = [];
  for (;;) {
    try {
      return join(realpathSync(at), ...rest.reverse());
    } catch {
      const up = dirname(at);
      if (up === at) return resolve(path);
      rest.push(basename(at));
      at = up;
    }
  }
}

/**
 * Why `root` cannot be an artifact's folder, or null: the Open Artifacts home itself, a folder inside it (its records,
 * permissions, keys and logs: a page must never be served from there or write there), or a folder that holds it (a
 * page's files would include them).
 */
export function homeRootProblem(root: string, home: string = openArtifactsHome()): string | null {
  const r = realOrResolved(root);
  const h = realOrResolved(home);
  const within = (a: string, b: string): boolean => a === b || a.startsWith(b.endsWith(sep) ? b : b + sep);
  if (within(r, h)) return `${root} is inside the Open Artifacts folder (${home}), which holds its settings and keys: choose a folder outside it.`;
  if (within(h, r)) return `${root} holds the Open Artifacts folder (${home}), which holds its settings and keys: choose a folder that does not.`;
  return null;
}

/** Well-known files and folders under {@link openArtifactsHome}. */
export const files = {
  daemon: (): string => join(openArtifactsHome(), 'daemon.json'),
  lock: (): string => join(openArtifactsHome(), 'daemon.lock'),
  settings: (): string => join(openArtifactsHome(), 'settings.json'),
  artifacts: (): string => join(openArtifactsHome(), 'artifacts'),
  /** The library's folders, all in one file so a move or a delete that changes several lands at once (`folders.ts`). */
  folders: (): string => join(openArtifactsHome(), 'folders.json'),
  inbox: (): string => join(openArtifactsHome(), 'inbox'),
  /** What MCP clients took through the Events extension, a log per session key (`mcp-event-log.ts`). */
  mcpEvents: (): string => join(openArtifactsHome(), 'mcp-events'),
  /** The request ledger: where what pages sent to the agent stands, a file per artifact (`requests.ts`). */
  requests: (): string => join(openArtifactsHome(), 'requests'),
  harnesses: (): string => join(openArtifactsHome(), 'harnesses'),
  sessions: (): string => join(openArtifactsHome(), 'sessions.json'),
  logs: (): string => join(openArtifactsHome(), 'logs'),
  /** The daemon's log (runtime installs and switches are written there too). */
  daemonLog: (): string => join(openArtifactsHome(), 'logs', 'daemon.log'),
  trash: (): string => join(openArtifactsHome(), 'trash'),
  thumbnails: (): string => join(openArtifactsHome(), 'thumbnails'),
  servers: (): string => join(openArtifactsHome(), 'servers'),
  /** Cloud remotes and their tokens (`remotes.json`, mode 0600). */
  remotes: (): string => join(openArtifactsHome(), 'remotes.json'),
  /** The share service's device tokens, by endpoint (mode 0600; `web-share.ts`). */
  shareAccounts: (): string => join(openArtifactsHome(), 'share-accounts.json'),
  /** First shares created at the share service and not committed yet: deleted at the next start (`web-share.ts`). */
  sharePending: (): string => join(openArtifactsHome(), 'share-pending.json'),
  /** Shares that ended without this computer stopping them (taken down, stopped elsewhere), by artifact (`web-share.ts`). */
  shareEnded: (): string => join(openArtifactsHome(), 'share-ended.json'),
  /** What each site offers, as last read from it (`sites.ts`): kept a day, so a restart or an offline start still knows. */
  siteOffers: (): string => join(openArtifactsHome(), 'site-offers.json'),
  /** Install-time cloud presets for machines that cannot set environment variables (`preset.json`, read at start). */
  preset: (): string => join(openArtifactsHome(), 'preset.json'),
  /** The installed types (`types install`): `$OPEN_ARTIFACTS_INSTALLED_TYPES`, else `<home>/types`. */
  installedTypes: (): string => resolve(expandHome(process.env.OPEN_ARTIFACTS_INSTALLED_TYPES || join(openArtifactsHome(), 'types'))),
  /** Where each installed type came from (`types.json`, {@link InstalledTypesIndex}). */
  typesIndex: (): string => join(openArtifactsHome(), 'types.json'),
  /** Packages read for an install the person has not confirmed yet (the home page's preview), by sha256. */
  typesStaging: (): string => join(openArtifactsHome(), 'types-staging'),
  /** The agent apps' plugins the `agents` command installed, as the marketplace folder they come from (`agent-apps/`). */
  agentPlugins: (): string => agentPluginsOf(openArtifactsHome()),
  /** What the `agents` command installed, and where (`installs.json`). */
  agentInstalls: (): string => agentInstallsOf(openArtifactsHome()),
};

/** `<home>/agent-plugins`: the plugins the `agents` command assembled, laid out as a marketplace folder. */
export function agentPluginsOf(home: string): string {
  return join(home, 'agent-plugins');
}

/** `<home>/agent-plugins/installs.json`: what the `agents` command installed (apps and skill folders), and when. */
export function agentInstallsOf(home: string): string {
  return join(agentPluginsOf(home), 'installs.json');
}

/** Creates a folder (and its parents) and returns it. */
export function ensureDir(dir: string, mode?: number): string {
  mkdirSync(dir, { recursive: true, ...(mode ? { mode } : {}) });
  return dir;
}

/** Writes a file through a temporary one, so a reader never sees half of it. */
export function writeFileAtomic(file: string, data: string | Uint8Array, mode?: number): void {
  ensureDir(dirname(file));
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, data, mode ? { mode } : undefined);
  renameSync(tmp, file);
}

/** Reads a JSON file, or returns `fallback` when it is missing or broken. */
export function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

/** Writes a JSON file atomically, pretty-printed. */
export function writeJson(file: string, value: unknown, mode?: number): void {
  writeFileAtomic(file, `${JSON.stringify(value, null, 2)}\n`, mode);
}

/**
 * Whether two folder paths point to the same location (resolving symlinks when present, and case on Windows). On
 * Windows a path written with the `\\?\` prefix (as Codex writes the folders it registers) is the path without it:
 * Node's `realpathSync` keeps the prefix.
 */
export function samePath(a: string, b: string): boolean {
  const normalize = (dir: string): string => {
    let full = resolve(process.platform === 'win32' ? dir.replace(/^\\\\\?\\UNC\\/i, '\\\\').replace(/^\\\\\?\\(?=[A-Za-z]:)/, '') : dir);
    try {
      full = realpathSync(full);
    } catch {
      /* folder may not exist yet */
    }
    return process.platform === 'win32' ? full.toLowerCase() : full;
  };
  return normalize(a) === normalize(b);
}

/** Whether the file at `full` (it exists) is still under `root` once links are followed. */
export function realInside(root: string, full: string): boolean {
  try {
    const real = realpathSync(full);
    const realRoot = realpathSync(root);
    return real === realRoot || real.startsWith(realRoot + sep);
  } catch {
    return false;
  }
}

/** A path under `root` that does not leave it. Throws `bad_path` on `..` and absolute paths. */
export function inside(root: string, rel: unknown): string {
  if (typeof rel !== 'string' || !rel || rel.includes('\0')) throw new OpenArtifactsError('bad_path', `Not a usable path: ${JSON.stringify(rel)}`);
  const clean = rel.replace(/\\/g, '/').replace(/^\/+/, '');
  const full = resolve(root, clean);
  if (full !== root && !full.startsWith(root + sep)) throw new OpenArtifactsError('bad_path', `${rel} leaves the artifact folder.`);
  return full;
}
