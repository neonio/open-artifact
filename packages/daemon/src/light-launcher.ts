/**
 * The launcher of a light plugin: a plugin that carries no runtime of its own, because the app it is for takes only a
 * few files (Doubao Work's personal plugins hold skills alone, in a 16 MB ZIP; MiniMax Code loads no plugin of more than
 * 1024 files, with ASCII names only). Its skill's `scripts/open-artifacts.mjs` is this module and the plugin's own
 * settings ({@link LightPlugin}), which esbuild bundles into one file for Node 22 with no dependencies
 * (`plugins/doubao/src/`, `plugins/minimax/src/`, `scripts/plugin-wrappers.mjs` `LIGHT_SKILL`). It finds a runtime on
 * this computer, or downloads the one it was built with, and runs it.
 *
 * Which runtime: the highest one here (registered in `<home>/runtimes.json`, or in `<home>/runtime/<version>/`) whose
 * version is at least {@link RUNTIME_VERSION} (the plugin was built with that version, and an older runtime may not
 * know what its skill, profile or hooks say) and whose protocols meet this build's, within the person's `runtime.pin`.
 *
 * None: it downloads exactly {@link RUNTIME_VERSION} of `@openartifactsai/cli`, never the latest, and never changes the
 * pin. That is the runtime the plugin stands for, fetched late; the person chose it when they installed the plugin, so
 * an agent session may fetch it (unlike `open-artifacts runtime update`). The registry is the one named for Open
 * Artifacts (`$OPEN_ARTIFACTS_REGISTRY`, `settings.json` `runtime.registry`), else npm's own configuration (Doubao Work
 * names a mirror through its global npmrc), then `https://registry.npmjs.org/` when that one lacks the version. The
 * download is verified (sha512) and unpacked by `runtime-download.ts`, the daemon's own installer. Refused when the
 * machine turns runtime downloads off, with how to install one by hand. A hook never downloads (`hook …`): the app
 * gives it seconds (MiniMax Code ends one after 10), so with no runtime here it ends at once, saying nothing, and the
 * session it would have registered is registered by the next hook once the runtime is here.
 *
 * Then it runs the runtime's `scripts/open-artifacts.mjs` with the same arguments, as the plugin's harness (unless one
 * is named), with the plugin's folder (`OPEN_ARTIFACTS_PLUGIN_DIR`, never taken for a workspace), and passes its exit
 * code on. The environment is this one, less the app's own credentials (the plugin's `secrets`): their values are never
 * read, only their names.
 *
 * `runtime-path` prints which runtime would run, without downloading or starting anything.
 */

import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { compareVersions, rankRuntimes, readRuntimePin, runtimeCandidates, runtimeEnv, runtimeInfo, satisfies, type RuntimeCandidate } from '@openartifactsai/harness-kit';
import { resolveHome } from '@openartifactsai/harness-kit/legacy';
import { PROTOCOL_MAX, PROTOCOL_MIN, type ProtocolRange } from '@openartifactsai/protocol';
import daemonPackage from '../package.json' with { type: 'json' };
import { DEFAULT_REGISTRY, RUNTIME_PACKAGE, fetchPackument, installVersion, machineOff, npmRegistryUrl, removeStaleStaging, withSlash, type PackageVersion } from './runtime-download.ts';

/** The runtime version this launcher was built with: the plugin's version, and the one it downloads. */
export const RUNTIME_VERSION: string = (daemonPackage as { version: string }).version;

/** The Harness API versions this build speaks: a runtime must meet them. */
export const LAUNCHER_PROTOCOLS: ProtocolRange = { min: PROTOCOL_MIN, max: PROTOCOL_MAX };

/** The read-only subcommand: which runtime runs. */
export const RUNTIME_PATH_COMMAND = 'runtime-path';

/** The runtime's subcommand an app's hooks run, which never downloads. */
export const HOOK_COMMAND = 'hook';

/** How long the tarball's download may take (a slow connection, tens of MB). */
const DOWNLOAD_TIMEOUT_MS = 15 * 60_000;

/**
 * The lines the launcher writes for the agent (stderr), in the language of the app's agent. Sizes come formatted
 * (`12 MB`), registries as their host.
 */
export interface LauncherWords {
  /** Why a registry was passed over: it does not have `version`. */
  lacks(host: string, version: string): string;
  /** Why a registry was passed over: it could not be reached, or answered 404. */
  failed(host: string, message: string): string;
  /** One registry was passed over (`miss`, one of the two above): the next one is tried. */
  next(miss: string, host: string): string;
  /** The error when no registry has the version (`spec` is `@openartifactsai/cli@<version>`). */
  notFound(spec: string, misses: readonly string[]): string;
  /** The download starts (`size` when the registry says it). */
  downloading(version: string, size: string | null, host: string): string;
  /** How far it got: `percent` of `total`, or `received` alone when the size is not known. */
  progress(percent: number | null, received: string, total: string | null): string;
  /** It is in place. */
  installed(version: string, dir: string): string;
  /** How the person installs a runtime by hand (ends the lines that refuse). */
  byHand(version: string): string;
  /** The person's pin keeps out `version` and every newer one. */
  pinBlocks(pin: string, version: string): string;
  /** No runtime here, and the computer turns downloads off (`off` says where). */
  off(version: string, off: string, byHand: string): string;
  /** The download failed. */
  downloadFailed(version: string, message: string, byHand: string): string;
  /** What was downloaded is no runtime this launcher may run (`found`: its version, `null` when it says none). */
  unusable(dir: string, found: { version: string | null } | null, byHand: string): string;
  /** The runtime's entry could not be started. */
  cannotStart(bin: string, message: string): string;
}

/** The lines in English. */
export const ENGLISH_WORDS: LauncherWords = {
  lacks: (host, version) => `${host} does not have ${version} yet`,
  failed: (host, message) => `${host}: ${message}`,
  next: (miss, host) => `open-artifacts: ${miss}; downloading from ${host} instead.`,
  notFound: (spec, misses) => `${spec} was not found (${misses.join('; ')})`,
  downloading: (version, size, host) => `open-artifacts: first use: downloading the Open Artifacts runtime ${version} (${size ? `about ${size}, ` : ''}from ${host})…`,
  progress: (percent, received, total) => (percent !== null && total ? `open-artifacts: downloaded ${percent}% (${received} of ${total})` : `open-artifacts: downloaded ${received}`),
  installed: (version, dir) => `open-artifacts: the Open Artifacts runtime ${version} is installed (sha512 checked): ${dir}`,
  byHand: (version) =>
    `To install one by hand, the person installs Open Artifacts Desktop (https://github.com/openartifactsai/open-artifacts/releases) ` +
    `or runs npm install -g ${RUNTIME_PACKAGE}@${version} in a terminal, then open-artifacts daemon restart.`,
  pinBlocks: (pin, version) =>
    `open-artifacts: runtime.pin in settings.json (${pin}) keeps out ${version} and every newer version, and this plugin needs ${version} or newer. ` +
    `Ask the person to run open-artifacts runtime pin --clear in a terminal (or to pin a range that takes in ${version}).`,
  off: (version, off, byHand) => `open-artifacts: there is no Open Artifacts runtime ${version} or newer on this computer, and this computer turns runtime downloads off (${off}). ${byHand}`,
  downloadFailed: (version, message, byHand) =>
    `open-artifacts: the Open Artifacts runtime ${version} could not be downloaded: ${message}. Nothing half-downloaded is left: the next command downloads it again. ${byHand}`,
  unusable: (dir, found, byHand) =>
    `open-artifacts: the downloaded runtime ${dir}${found ? ` (${found.version ?? 'version unknown'})` : ''} cannot run here (its version or protocols do not fit). ${byHand}`,
  cannotStart: (bin, message) => `open-artifacts: cannot start ${bin}: ${message}`,
};

/** What makes one light plugin's launcher: everything else is the same for every app. */
export interface LightPlugin {
  /** The harness the runtime runs as, unless one is named (`OPEN_ARTIFACTS_HARNESS`). */
  harness: string;
  /** The names of the app's own credentials: never read, never passed on to the runtime. */
  secrets: readonly RegExp[];
  /** The lines written for the agent. */
  words: LauncherWords;
  /** The plugin's folder (`OPEN_ARTIFACTS_PLUGIN_DIR`), from its skill's folder (the one holding `scripts/`). */
  pluginDir(skillDir: string): string;
}

/** What {@link findRuntime} found. */
export interface RuntimeChoice {
  /** The runtime to run, or `null`. */
  chosen: RuntimeCandidate | null;
  /** Every runtime here (any version), for {@link childEnv}. */
  candidates: RuntimeCandidate[];
  /** The person's pin, when they set one. */
  pin: string | null;
  /** Whether the pin keeps out every version from `version` on (so downloading `version` would not do either). */
  pinBlocks: boolean;
}

/**
 * The runtime to run for a plugin built with `version`: the highest one in `home` at `version` or later whose
 * protocols meet `protocols`, within the person's pin.
 */
export function findRuntime(home: string, options: { version?: string; protocols?: ProtocolRange } = {}): RuntimeChoice {
  const version = options.version ?? RUNTIME_VERSION;
  const candidates = runtimeCandidates(home);
  const pin = readRuntimePin(home);
  const recent = candidates.filter((c) => compareVersions(c.version, version) >= 0);
  const allowed = pin ? recent.filter((c) => satisfies(c.version, pin)) : recent;
  const chosen = rankRuntimes(allowed, { protocols: options.protocols ?? LAUNCHER_PROTOCOLS })[0] ?? null;
  return { chosen, candidates, pin, pinBlocks: !chosen && !!pin && !satisfies(version, pin) };
}

/** A JSON file's content, or `null`. */
function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

/**
 * The registries to download from, in order: the one named for Open Artifacts (`$OPEN_ARTIFACTS_REGISTRY`, then
 * `settings.json` `runtime.registry`) alone; otherwise npm's configured one, then `https://registry.npmjs.org/` when it
 * is another.
 */
export function registriesFor(env: NodeJS.ProcessEnv, home: string): string[] {
  const saved = (readJson(join(home, 'settings.json')) as { runtime?: { registry?: unknown } } | null)?.runtime?.registry;
  const named = env.OPEN_ARTIFACTS_REGISTRY || (typeof saved === 'string' && saved ? saved : '');
  const first = withSlash(npmRegistryUrl(env, named || null));
  return named || first === DEFAULT_REGISTRY ? [first] : [first, DEFAULT_REGISTRY];
}

/** An error's message. */
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** An error's code (`OpenArtifactsError`'s), or `''`. */
const codeOf = (error: unknown): string => String((error as { code?: unknown } | null)?.code ?? '');

/** Megabytes, rounded. */
const mb = (bytes: number): string => `${Math.max(1, Math.round(bytes / 1_000_000))} MB`;

/** The host of a registry address, for messages. */
const hostOf = (registry: string): string => {
  try {
    return new URL(registry).host;
  } catch {
    return registry;
  }
};

/** What {@link downloadRuntime} takes. */
export interface DownloadOptions {
  home: string;
  version?: string;
  registries: readonly string[];
  /** One line for the agent to read (stderr). */
  say: (line: string) => void;
  timeoutMs?: number;
  /** The language of the lines (default {@link ENGLISH_WORDS}). */
  words?: LauncherWords;
}

/**
 * Downloads `version` into `<home>/runtime/<version>/` from the first registry that has it (a registry that cannot be
 * reached, answers 404 or lacks the version gives way to the next; a download that fails its checks does not) and
 * returns the folder. Writes how it goes through `say`. Throws when none has it or the install fails.
 */
export async function downloadRuntime(options: DownloadOptions): Promise<string> {
  const version = options.version ?? RUNTIME_VERSION;
  const words = options.words ?? ENGLISH_WORDS;
  const { home, say } = options;
  removeStaleStaging(home, version);
  let manifest: PackageVersion | undefined;
  let registry = '';
  const misses: string[] = [];
  for (const [i, address] of options.registries.entries()) {
    const next = options.registries[i + 1];
    try {
      manifest = (await fetchPackument(address)).versions?.[version];
      if (manifest) {
        registry = address;
        break;
      }
      misses.push(words.lacks(hostOf(address), version));
    } catch (error) {
      const code = codeOf(error);
      if (code !== 'not_found' && code !== 'download_failed') throw error;
      misses.push(words.failed(hostOf(address), messageOf(error)));
    }
    if (next) say(words.next(misses.at(-1)!, hostOf(next)));
  }
  if (!manifest) throw new Error(words.notFound(`${RUNTIME_PACKAGE}@${version}`, misses));
  let shown = -1;
  const dir = await installVersion(manifest, registry, {
    home,
    timeoutMs: options.timeoutMs ?? DOWNLOAD_TIMEOUT_MS,
    progress: (received, total) => {
      if (shown < 0) {
        say(words.downloading(version, total ? mb(total) : null, hostOf(registry)));
        shown = 0;
        return;
      }
      // Every tenth of the way (every 10 MB when the size is not known).
      const step = total ? Math.floor((received / total) * 10) : Math.floor(received / 10_000_000);
      if (step <= shown) return;
      shown = step;
      say(total ? words.progress(step * 10, mb(received), mb(total)) : words.progress(null, mb(received), null));
    },
  });
  say(words.installed(version, dir));
  return dir;
}

/**
 * The environment for the runtime: this one without the app's credentials and without variables that point into
 * another runtime's folder, as the plugin's harness unless one is named, with the plugin's folder.
 */
export function childEnv(plugin: LightPlugin, env: NodeJS.ProcessEnv, chosen: RuntimeCandidate, candidates: readonly RuntimeCandidate[], skillDir: string): NodeJS.ProcessEnv {
  const out = runtimeEnv(env, chosen, candidates);
  for (const name of Object.keys(out)) if (plugin.secrets.some((secret) => secret.test(name))) delete out[name];
  out.OPEN_ARTIFACTS_HARNESS ||= env.OPEN_ARTIFACT_HARNESS || plugin.harness;
  out.OPEN_ARTIFACTS_PLUGIN_DIR = plugin.pluginDir(skillDir);
  return out;
}

/** What {@link launch} takes besides the plugin and the arguments. */
export interface MainOptions {
  env?: NodeJS.ProcessEnv;
  /** The skill's folder (the one holding `scripts/`). */
  skillDir: string;
  /** Where lines for the agent go (default stderr) and the `runtime-path` answer (default stdout). */
  say?: (line: string) => void;
  out?: (text: string) => void;
}

/** The runtime to run, downloading it when none is here: its entry and the candidates, or an exit code. */
async function runtimeToRun(found: RuntimeChoice, home: string, env: NodeJS.ProcessEnv, words: LauncherWords, say: (line: string) => void): Promise<{ chosen: RuntimeCandidate; candidates: RuntimeCandidate[] } | number> {
  if (found.chosen) return { chosen: found.chosen, candidates: found.candidates };
  if (found.pinBlocks) {
    say(words.pinBlocks(found.pin!, RUNTIME_VERSION));
    return 1;
  }
  const byHand = words.byHand(RUNTIME_VERSION);
  const off = machineOff(env);
  if (off) {
    say(words.off(RUNTIME_VERSION, off, byHand));
    return 1;
  }
  let dir: string;
  try {
    dir = await downloadRuntime({ home, registries: registriesFor(env, home), say, words });
  } catch (error) {
    say(words.downloadFailed(RUNTIME_VERSION, messageOf(error), byHand));
    return 1;
  }
  const again = findRuntime(home);
  if (again.chosen) return { chosen: again.chosen, candidates: again.candidates };
  const info = runtimeInfo(dir);
  say(words.unusable(dir, info ? { version: info.version } : null, byHand));
  return 1;
}

/** Runs `bin` with Node, passing stdio, signals and the exit code through. */
function run(bin: string, args: readonly string[], env: NodeJS.ProcessEnv, words: LauncherWords): Promise<number> {
  return new Promise((resolveExit) => {
    const child = spawn(process.execPath, [bin, ...args], { stdio: 'inherit', env });
    const forward = (signal: NodeJS.Signals): void => {
      child.kill(signal);
    };
    const signals = (['SIGINT', 'SIGTERM', 'SIGHUP'] as const).filter((signal) => process.platform !== 'win32' || signal !== 'SIGHUP');
    for (const signal of signals) process.on(signal, forward);
    const done = (code: number): void => {
      for (const signal of signals) process.off(signal, forward);
      resolveExit(code);
    };
    child.on('error', (error) => {
      process.stderr.write(`${words.cannotStart(bin, error.message)}\n`);
      done(1);
    });
    child.on('exit', (code, signal) => done(code ?? (signal ? 128 + signalNumber(signal) : 1)));
  });
}

/** A signal's number, for the exit code of a child it ended (128 + n, as a shell says it). */
function signalNumber(signal: NodeJS.Signals): number {
  const numbers: Partial<Record<NodeJS.Signals, number>> = { SIGHUP: 1, SIGINT: 2, SIGKILL: 9, SIGTERM: 15 };
  return numbers[signal] ?? 1;
}

/**
 * The launcher of `plugin`: `runtime-path`, or the runtime's command line with these arguments (a `hook` with no
 * runtime here ends at once, with code 0). Resolves to the exit code.
 */
export async function launch(plugin: LightPlugin, args: readonly string[], options: MainOptions): Promise<number> {
  const env = options.env ?? process.env;
  const say = options.say ?? ((line: string) => void process.stderr.write(`${line}\n`));
  const out = options.out ?? ((text: string) => void process.stdout.write(text));
  const home = resolveHome({ env });
  const found = findRuntime(home);
  if (args[0] === RUNTIME_PATH_COMMAND) {
    const off = machineOff(env);
    const answer = {
      runtime: found.chosen?.dir ?? null,
      entry: found.chosen?.bin ?? null,
      version: found.chosen?.version ?? null,
      source: found.chosen?.source ?? null,
      required: RUNTIME_VERSION,
      home,
      pin: found.pin,
      ...(found.chosen ? {} : { download: found.pinBlocks ? 'refused: the pin keeps it out' : off ? `off (${off})` : `on first use: ${registriesFor(env, home).join(', then ')}` }),
    };
    out(`${JSON.stringify(answer, null, 2)}\n`);
    return 0;
  }
  if (!found.chosen && args[0] === HOOK_COMMAND) return 0;
  const picked = await runtimeToRun(found, home, env, plugin.words, say);
  if (typeof picked === 'number') return picked;
  return run(picked.chosen.bin, args, childEnv(plugin, env, picked.chosen, picked.candidates, options.skillDir), plugin.words);
}
