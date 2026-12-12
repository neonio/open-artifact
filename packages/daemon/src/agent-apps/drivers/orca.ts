/**
 * Orca: its plugins are listed in `~/Library/Application Support/orca/plugins/plugins.lock.json`
 * (`{ "version": 1, "plugins": { "<publisher>.<id>": { "version", "source": { "kind", "url", "ref" }, … } } }`); each
 * is a folder `plugins/<key>/<content hash>/` with an `orca-plugin.json`, the hash named by `plugins/<key>/current`.
 * Ours is the key ending in `.open-artifacts` (before 0.23, `.open-artifact`), installed from the repository
 * `openartifactsai/open-artifacts-orca` (each release is tagged `v<version>`).
 *
 * The command line inside the app (`Orca.app/Contents/Resources/bin/orca`) does it, and only while Orca runs (else
 * `runtime_unavailable`): it only asks the running app, which fetches, checks and approves the plugin itself. So an
 * action first asks `orca status --json`, which answers whether Orca runs or not (not a step: it changes nothing); when
 * it says Orca is not running, `orca open --json` opens it in the background (`open -g`: the app in front stays in
 * front) and waits for it, at most 15 s. That step's failure is tolerated: the next one then finds Orca still closed,
 * `app_not_running`, and the person opens it. An install or an update runs `orca plugin install
 * openartifactsai/open-artifacts-orca@v<version carried here> --json` (pinned, so Orca installs exactly this release over
 * an older one); an uninstall `orca plugin uninstall <key> --json`. A plugin that runs code needs the person's approval,
 * bound to that plugin, version, files and access: the first install exits 3 with `approval_required` and the
 * fingerprint, before anything is written, which is `needs_approval`; the person runs it again with `--approve
 * <fingerprint>` (`ActionOptions.approve`). An update that asks for nothing new keeps its approval. Read from Orca's
 * own command line (its `--help` and its code); the install itself was not run here.
 *
 * Installed from another repository (another publisher's key, or a local folder) is another source: an install replaces
 * it only with `--replace`, and uninstalls it once ours is in (so an approval still to give, or a failed install, leaves
 * it as it was). macOS only: where Orca keeps its folder on other systems is not known here, so there it is never found.
 */

import { join, posix } from 'node:path';
import type { AgentsContext, ExecResult } from '../context.ts';
import { nothingFound, type AgentDriver, type Detection, type FoundPlugin, type StepIo } from '../driver.ts';
import type { AgentPluginSource } from '../contract.ts';
import { AgentsError } from '../errors.ts';
import { LEGACY_NAME, PLUGIN_NAME, present, readJsonFile, readText, record, text } from '../files.ts';
import { childEnv } from '../programs.ts';
import { engineStep, runStep } from './shared.ts';

const TITLE = 'Orca';
/** The repository the plugin is installed from. */
const SOURCE = 'openartifactsai/open-artifacts-orca';
const SOURCE_URL = `https://github.com/${SOURCE}`;

const configDir = (ctx: AgentsContext): string | null => (ctx.platform === 'darwin' ? join(ctx.userHome, 'Library', 'Application Support', 'orca') : null);

/** The repository at the version carried here. */
const pinned = (ctx: AgentsContext): string => `${SOURCE}@v${ctx.version}`;

/** Whether a git address is the plugin's repository. */
const ours = (url: string | null): boolean => !!url && url.trim().toLowerCase().replace(/\.git$/, '').replace(/\/+$/, '') === SOURCE_URL.toLowerCase();

/** One plugin of the lock file. */
interface Locked {
  key: string;
  entry: Record<string, unknown>;
  kind: string | null;
  url: string | null;
}

/** The lock file's plugins named `name` (`<publisher>.<name>`), the one from the plugin's repository first. */
function lockedAs(ctx: AgentsContext, name: string): Locked[] {
  const dir = configDir(ctx);
  if (!dir) return [];
  const plugins = record(record(readJsonFile(join(dir, 'plugins', 'plugins.lock.json')))?.plugins) ?? {};
  const out: Locked[] = [];
  for (const [key, value] of Object.entries(plugins)) {
    const entry = record(value);
    if (!entry || (key !== name && !key.endsWith(`.${name}`))) continue;
    const source = record(entry.source);
    out.push({ key, entry, kind: text(source?.kind), url: text(source?.url) });
  }
  return out.sort((a, b) => Number(ours(b.url)) - Number(ours(a.url)));
}

function sourceOf(kind: string | null): AgentPluginSource {
  if (kind === 'git') return 'git';
  if (kind === 'local-path' || kind === 'directory' || kind === 'dir' || kind === 'local') return 'directory';
  return 'unknown';
}

function found(ctx: AgentsContext, item: Locked | undefined): FoundPlugin | null {
  if (!item) return null;
  const { key, entry } = item;
  const version = text(entry.version);
  const source = sourceOf(item.kind);
  const folder = join(configDir(ctx)!, 'plugins', key);
  const hash = readText(join(folder, 'current'))?.trim();
  const current = hash ? join(folder, hash) : null;
  if (!current || !present(current)) return { version, path: folder, source, problem: { code: 'broken-folder-missing', args: { path: current ?? folder } } };
  const manifest = record(readJsonFile(join(current, 'orca-plugin.json')));
  if (!manifest) return { version, path: current, source, problem: { code: 'broken-manifest-unreadable', args: { path: join(current, 'orca-plugin.json') } } };
  const said = text(manifest.version);
  return { version: version ?? said, path: current, source, ...(version && said && version !== said ? { problem: { code: 'broken-version-mismatch' as const, args: { manifest: said, runtime: version } } } : {}) };
}

function detect(ctx: AgentsContext): Detection {
  const detection = nothingFound();
  const [current] = lockedAs(ctx, PLUGIN_NAME);
  detection.current = found(ctx, current);
  detection.legacy = found(ctx, lockedAs(ctx, LEGACY_NAME)[0]);
  // From another repository, at any version: an install of ours replaces it.
  if (current?.kind === 'git' && !ours(current.url)) detection.conflict = { path: current.url ?? current.key, source: 'git' };
  return detection;
}

/** What Orca's `--json` answer says went wrong (`{ ok: false, error: { code, message, data } }`), or `null`. */
function errorOf(run: ExecResult): Record<string, unknown> | null {
  const start = run.stdout.indexOf('{');
  if (start < 0) return null;
  try {
    const answer = record(JSON.parse(run.stdout.slice(start)));
    return answer?.ok === false ? record(answer.error) : null;
  } catch {
    return null;
  }
}

/** What a plugin asks for, in Orca's words: how it runs, and its capabilities. */
function accessOf(data: Record<string, unknown> | null): string {
  const grants = record(data?.grants);
  const capabilities = Array.isArray(grants?.capabilities) ? grants.capabilities.map((item) => text(record(item)?.kind)).filter((kind): kind is string => !!kind) : [];
  const execution = text(grants?.execution) ?? 'unknown';
  return capabilities.length ? `${execution}: ${capabilities.join(', ')}` : execution;
}

/** Orca not running, or asking for the person's approval, as the engine's errors. */
const checked =
  (io: StepIo) =>
  (run: ExecResult): AgentsError | null => {
    if (run.code === 0) return null;
    const error = errorOf(run);
    const code = text(error?.code);
    if (code === 'runtime_unavailable') return new AgentsError('app_not_running', { title: TITLE }, 'Open Orca, then run again.');
    if (code === 'approval_required' || code === 'approval_stale') {
      const data = record(error?.data);
      const fingerprint = text(data?.approvalFingerprint);
      if (fingerprint) return new AgentsError('needs_approval', { title: TITLE, access: accessOf(data), fingerprint }, `open-artifacts agents ${io.action} orca --approve ${fingerprint}`);
    }
    return null;
  };

/** How long `orca status --json` may take (it answers in well under a second, running or not). */
const STATUS_TIMEOUT_MS = 15_000;

/**
 * What `orca status --json` says of Orca's runtime: `false` when it is not running, `true` when it is, `null` when the
 * answer cannot be read (an Orca too old to say, a command line that failed).
 */
export function orcaReachable(run: ExecResult): boolean | null {
  const start = run.stdout.indexOf('{');
  if (run.code !== 0 || start < 0) return null;
  try {
    const answer = record(JSON.parse(run.stdout.slice(start)));
    const reachable = record(record(answer?.result)?.runtime)?.reachable;
    return answer?.ok === true && typeof reachable === 'boolean' ? reachable : null;
  } catch {
    return null;
  }
}

/** The actions that have asked whether Orca runs, and opened it if not: once each. */
const opening = new WeakMap<StepIo, Promise<void>>();

/**
 * Opens Orca in the background when `orca status --json` says it is not running (an answer it cannot read opens
 * nothing: the step that needs Orca says what is wrong). The open step's failure is tolerated, for the same reason.
 */
function openOrca(io: StepIo): Promise<void> {
  let asked = opening.get(io);
  if (!asked) {
    asked = (async () => {
      const status = await io.ctx.exec(io.cli, ['status', '--json'], { env: childEnv(io.ctx), timeoutMs: STATUS_TIMEOUT_MS });
      if (orcaReachable(status) === false) await io.run('step-app-open', ['open', '--json'], { tolerate: true });
    })();
    opening.set(io, asked);
  }
  return asked;
}

/** Installs the release carried here; with `--replace`, another repository's plugin of that name goes once it is in. */
async function install(io: StepIo, label: 'step-plugin-install' | 'step-plugin-update'): Promise<void> {
  const others = lockedAs(io.ctx, PLUGIN_NAME).filter((item) => !ours(item.url));
  await openOrca(io);
  await io.run(label, ['plugin', 'install', pinned(io.ctx), '--json', ...(io.approve ? ['--approve', io.approve] : [])], { check: checked(io) });
  if (io.replace) for (const other of others) await io.run('step-plugin-uninstall', ['plugin', 'uninstall', other.key, '--json'], { check: checked(io) });
}

async function removeLegacy(io: StepIo): Promise<void> {
  const [legacy] = lockedAs(io.ctx, LEGACY_NAME);
  if (!legacy) return;
  await openOrca(io);
  await io.run('step-legacy-uninstall', ['plugin', 'uninstall', legacy.key, '--json'], { tolerate: true, check: checked(io) });
}

export const orca: AgentDriver = {
  id: 'orca',
  title: TITLE,
  method: 'cli',
  program: 'orca',
  programPlaces: (ctx) => (ctx.platform === 'darwin' ? ctx.appDirs.map((dir) => posix.join(dir, 'Orca.app', 'Contents', 'Resources', 'bin', 'orca')) : []),
  programInPlacesOnly: true,
  bundles: ['Orca.app'],
  configDir,
  installs: 'git',
  byHand: true,
  detect,
  cli: {
    install: (io) => install(io, 'step-plugin-install'),
    update: (io) => install(io, 'step-plugin-update'),
    async uninstall(io) {
      const keys = lockedAs(io.ctx, PLUGIN_NAME);
      if (keys.length) await openOrca(io);
      for (const { key } of keys) {
        await io.run('step-plugin-uninstall', ['plugin', 'uninstall', key, '--json'], { tolerate: true, check: checked(io) });
      }
    },
    removeLegacy,
    // Installing again puts it back without an uninstall, which would need a new approval.
    repair: (io) => install(io, 'step-plugin-install'),
    async migrate(io) {
      // The new one first: its approval may stop the action, and the old one then stays.
      await install(io, 'step-plugin-install');
      await removeLegacy(io).catch(() => undefined);
    },
  },
  guide: (ctx, status) => {
    const { state } = status.plugin;
    const steps: ReturnType<AgentDriver['guide']> = [...engineStep(orca.id, status)];
    const [current] = lockedAs(ctx, PLUGIN_NAME);
    const [legacy] = lockedAs(ctx, LEGACY_NAME);
    const install = state === 'absent' || state === 'legacy' || state === 'broken';
    steps.push(install ? { code: 'guide-orca-add-plugin', args: { source: SOURCE } } : { code: 'guide-orca-update-plugin', args: { plugin: current?.key ?? PLUGIN_NAME } });
    steps.push({ code: 'guide-orca-running' }, runStep(['orca', 'plugin', 'install', pinned(ctx)], ctx.platform), { code: 'guide-orca-approve' });
    if (legacy) {
      const remove = runStep(['orca', 'plugin', 'uninstall', legacy.key], ctx.platform);
      steps.push({ code: 'guide-orca-remove-legacy', args: { plugin: legacy.key, command: remove.command ?? '' }, ...(remove.command ? { command: remove.command } : {}) });
    }
    return steps;
  },
};
