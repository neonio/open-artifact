/**
 * Kimi Work (`Kimi.app`, Moonshot AI's desktop agent app): its agent is Kimi Code, run by the app's daemon ("daimon"),
 * and its plugins are Kimi Code plugins (`kimi.plugin.json` at the plugin's root). A local plugin reaches it through the
 * app's Personal plugin market: a folder registered there is listed under Plugins → Personal, and the person installs it
 * there (Kimi copies the folder) or, once the folder says another version, updates it there. Kimi reads the folder's
 * version each time it lists it, so the managed folder (`<home>/agent-plugins/kimi`) registered once is what each update
 * of this runtime offers; nothing installs or updates it without the person's click.
 *
 * Its command line is inside the `.app`: `Contents/Resources/resources/daimon-bundle/bin/kimi-daimon`, a shell script
 * that runs the daemon's Node.js entry with the Node.js named by `--node` or `DAIMON_BUNDLE_NODE_BIN`, which the app
 * carries as `Contents/Resources/resources/runtime/node` (`programEnv`). Nothing named so is on PATH, and a `kimi` there
 * is Kimi Code's own command line (another home folder): only the one inside the app is Kimi Work's
 * (`programInPlacesOnly`), unless `OPEN_ARTIFACTS_KIMI_BIN` names another. `kimi-plugin register-personal <folder>
 * --share-dir <share> --json` (measured with Kimi.app 3.2.31) registers a folder (its real path) in the Personal market
 * without installing it, needs no sign-in, does not talk to the running app, and prints `{"ok": true, "id", …}`; refused,
 * it prints `{"ok": false, "error"}` (in Chinese) and exits 1. Registering the name again from another folder replaces
 * that registration. There is no command that uninstalls or unregisters a plugin: removing it is a step by hand (the
 * Personal tab's Uninstall, then Delete, which removes the registration and leaves the folder).
 *
 * Its files are in its share folder: `$KIMI_SHARE_DIR`, else the one the app's `daimon-storage.json` names
 * (`shareDir`), else `~/Library/Application Support/kimi-desktop/daimon-share`. Two are read:
 *
 *   daimon/plugin-market/personal/open-artifacts.json            the registration: `sourcePath`, `pluginVersion`
 *   daimon/runtime/kimi-code/home/plugins/installed.json         `plugins[]`: the install (`id`, `root`, `enabled`)
 *
 * The install's copy (`root`) says the version it runs (its `kimi.plugin.json`). Its source is the registered folder's:
 * `managed` when that is the managed folder. An install with no registration came from elsewhere (`kimi-plugin install`,
 * a GitHub link): Kimi refuses to register the name while it is there (`kimi-installed-elsewhere`), so the person removes
 * it in the app first. A registered folder whose version Kimi has not installed yet (none installed, or another one) is
 * what the person is about to install or update to: it is reported at the folder's version with `pending`, and a note
 * says what to click (`kimi-install-pending`, `kimi-update-pending`), as Doubao Work's upload is until a task starts.
 *
 * Its plugin carries the skill at its root (`SKILL.md`, `scripts/`, `vendor/` beside `kimi.plugin.json`): a plugin
 * whose manifest names no `skills` has its root `SKILL.md` as its only skill. Its MCP server and hooks run in the
 * installed copy's folder. macOS only: where Kimi Work keeps its files on other systems is not known here, so there it
 * is not looked for (`detection-other-system`).
 */

import { dirname, isAbsolute, join, posix, resolve } from 'node:path';
import { agentText, type AgentGuide } from '../contract.ts';
import type { AgentsContext, ExecResult } from '../context.ts';
import { nothingFound, type AgentDriver, type Detection, type RunOptions, type StepIo } from '../driver.ts';
import { AgentsError } from '../errors.ts';
import { PLUGIN_NAME, readJsonFile, readPluginFolder, record, text } from '../files.ts';
import { commandLine, findProgram } from '../programs.ts';
import { engineStep, folderSource, managedRoot, pluginAt, prepareSteps, preparedFolder } from './shared.ts';

const TITLE = 'Kimi Work';
/** The name its command line is known by here (`OPEN_ARTIFACTS_KIMI_BIN`): the script itself is `kimi-daimon`. */
const PROGRAM = 'kimi';
const BUNDLES = ['Kimi.app'];
/** The command line inside the `.app`, and the Node.js it runs with (`runtime/node`, beside `daimon-bundle/`). */
const CLI = ['Contents', 'Resources', 'resources', 'daimon-bundle', 'bin', 'kimi-daimon'];
const MANIFEST = 'kimi.plugin.json';
/** Where its plugin carries the skill: the plugin's root. */
const SKILL_AT = '.';
const WRAPPER = 'kimi';
/** The market a folder is registered in: the one Plugins → Personal lists. */
const MARKET = 'personal';
/** How much of what Kimi said a refusal carries. */
const DETAIL_CHARS = 800;

/** The command line inside each `Kimi.app` in the app folders (macOS). */
const places = (ctx: AgentsContext): string[] => (ctx.platform === 'darwin' ? ctx.appDirs.flatMap((dir) => BUNDLES.map((bundle) => posix.join(dir, bundle, ...CLI))) : []);

/** The command line the engine runs, as `engine.ts` finds it, or `null`. */
const cliOf = (ctx: AgentsContext): string | null => findProgram(ctx, PROGRAM, places(ctx), { placesOnly: true });

/** The app's own folder (Electron's `userData`), on macOS. */
const configDir = (ctx: AgentsContext): string | null => (ctx.platform === 'darwin' ? join(ctx.userHome, 'Library', 'Application Support', 'kimi-desktop') : null);

/** Its share folder: `$KIMI_SHARE_DIR`, else the one `daimon-storage.json` names, else `daimon-share` (`null`: not macOS). */
function shareDirOf(ctx: AgentsContext): string | null {
  const config = configDir(ctx);
  if (!config) return null;
  const named = ctx.env.KIMI_SHARE_DIR;
  if (named && isAbsolute(named)) return named;
  const stored = text(record(readJsonFile(join(config, 'daimon-storage.json')))?.shareDir);
  if (stored && isAbsolute(stored)) return stored;
  return join(config, 'daimon-share');
}

/** The Node.js the app carries for its command line, when the command line found is the app's. */
function programEnv(ctx: AgentsContext): Record<string, string> {
  const cli = cliOf(ctx);
  const node = cli ? resolve(dirname(cli), '..', '..', 'runtime', 'node') : null;
  return node && ctx.exists(node) ? { DAIMON_BUNDLE_NODE_BIN: node } : {};
}

/** Kimi's registration of the plugin in its Personal market: the folder (its real path) and the version it read then. */
function registrationOf(share: string): { path: string; version: string | null } | null {
  const entry = record(readJsonFile(join(share, 'daimon', 'plugin-market', MARKET, `${PLUGIN_NAME}.json`)));
  const path = text(entry?.sourcePath);
  return path ? { path, version: text(entry?.pluginVersion) } : null;
}

/** Kimi's install of the plugin: its copy, where it was installed from, and whether it is on. */
function installOf(share: string): { root: string; from: string | null; enabled: boolean } | null {
  const plugins = record(readJsonFile(join(share, 'daimon', 'runtime', 'kimi-code', 'home', 'plugins', 'installed.json')))?.plugins;
  const entry = Array.isArray(plugins) ? plugins.map(record).find((plugin) => plugin?.id === PLUGIN_NAME) : null;
  const root = text(entry?.root);
  return root ? { root, from: text(entry?.originalSource), enabled: entry?.enabled !== false } : null;
}

const read = (dir: string) => readPluginFolder(dir, MANIFEST, SKILL_AT);

function detect(ctx: AgentsContext): Detection {
  const detection = nothingFound();
  const share = shareDirOf(ctx);
  if (!share) {
    detection.notes.push({ code: 'detection-other-system', args: { title: TITLE } });
    return detection;
  }
  const registered = registrationOf(share);
  const installed = installOf(share);
  // An install comes from the folder registered for it; with none, from elsewhere.
  const source = registered ? folderSource(ctx, registered.path, WRAPPER) : 'directory';
  if (installed) {
    const found = pluginAt(installed.root, MANIFEST, source, null, read);
    detection.current = installed.enabled ? found : { ...found, disabled: true };
    if (!registered) detection.notes.push({ code: 'kimi-installed-elsewhere', args: { path: installed.from ?? installed.root } });
  }
  if (registered) {
    // What Kimi offers for the registered folder (its version now, as Kimi reads it): to install, or to update to when
    // the version installed is another.
    const offered = pluginAt(registered.path, MANIFEST, source, registered.version, read);
    const shown = detection.current;
    if (!shown) {
      detection.current = { ...offered, pending: true };
      if (offered.version && !offered.problem) detection.notes.push({ code: 'kimi-install-pending', args: { version: offered.version } });
    } else if (offered.version && !offered.problem && !offered.dev && shown.version && !shown.problem && offered.version !== shown.version) {
      detection.current = { ...offered, path: shown.path, pending: true, ...(shown.disabled ? { disabled: true } : {}) };
      detection.notes.push({ code: 'kimi-update-pending', args: { version: offered.version, installed: shown.version } });
    }
  }
  return detection;
}

/** The words that register `folder` in the Personal market of the app whose share folder is `share`. */
const registerArgs = (folder: string, share: string): string[] => ['kimi-plugin', 'register-personal', folder, '--share-dir', share, '--json'];

/** The JSON object the command line printed (its log goes to stderr), or `null`. */
function answerOf(run: ExecResult): Record<string, unknown> | null {
  const out = run.stdout ?? '';
  const start = out.indexOf('{');
  const end = out.lastIndexOf('}');
  if (start < 0 || end < start) return null;
  try {
    return record(JSON.parse(out.slice(start, end + 1)));
  } catch {
    return null;
  }
}

/** Registered: `{"ok": true}`; refused, what Kimi said (`kimi_refused`); anything else, a failed step. */
const REGISTERED: RunOptions = {
  check(run, command, label) {
    const answer = answerOf(run);
    if (answer?.ok === true) return null;
    const said = text(answer?.error)?.trim().replace(/\s*\n\s*/g, ' ');
    if (said) return new AgentsError('kimi_refused', { detail: said.length > DETAIL_CHARS ? `${said.slice(0, DETAIL_CHARS)}…` : said });
    return new AgentsError('step_failed', { label: agentText({ code: label }), command });
  },
};

/** Registers the managed folder (install and update alike), then says what the person clicks in the app. */
async function register(io: StepIo): Promise<void> {
  const share = shareDirOf(io.ctx);
  // A command line named by its variable on another system: where the app keeps its files there is not known.
  if (!share) throw new AgentsError('not_available', { action: io.action, title: TITLE, state: 'absent' });
  const elsewhere = installOf(share);
  if (elsewhere && !registrationOf(share)) throw new AgentsError('kimi_installed_elsewhere', { path: elsewhere.from ?? elsewhere.root });
  await io.run('step-kimi-register', registerArgs(io.plugin, share), REGISTERED);
  const installed = installOf(share);
  const version = installed ? read(installed.root).version : null;
  if (!installed) io.next({ code: 'kimi-install-in-app' });
  else if (version !== read(io.plugin).version) io.next({ code: 'kimi-update-in-app' });
}

export const kimi: AgentDriver = {
  id: 'kimi',
  title: TITLE,
  method: 'cli',
  program: PROGRAM,
  programPlaces: places,
  programInPlacesOnly: true,
  programEnv,
  installUpdates: true,
  bundles: BUNDLES,
  configDir,
  wrapper: WRAPPER,
  skillAt: SKILL_AT,
  prepare: { manifest: MANIFEST },
  byHand: true,
  detect,
  cli: {
    install: register,
    update: register,
  },
  guide: (ctx, status) => {
    const folder = join(managedRoot(ctx), WRAPPER);
    const steps: AgentGuide['steps'] = [...engineStep(kimi.id, status), ...(status.actions.includes('prepare') ? prepareSteps(kimi.id, preparedFolder(ctx, kimi)) : [])];
    // Registering is only done with the command line inside the app, on macOS (where its place is known).
    const share = shareDirOf(ctx);
    if (share) {
      const cli = cliOf(ctx) ?? posix.join(ctx.appDirs[0] ?? '/Applications', BUNDLES[0]!, ...CLI);
      const command = commandLine(cli, registerArgs(folder, share), ctx.platform, programEnv(ctx));
      steps.push({ code: 'guide-kimi-register', args: { path: folder }, path: folder }, { code: 'guide-run', args: { command }, command });
    }
    steps.push({ code: 'guide-kimi-install' });
    if (status.plugin.state !== 'absent') steps.push({ code: 'guide-kimi-remove' });
    return steps;
  },
};
