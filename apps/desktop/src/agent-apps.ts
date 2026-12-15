import type { AgentMethod, AgentPluginSource, AgentPluginState } from './agent-contract.ts';
import { errorInfo, objectOf } from './errors.ts';
import type { DaemonProfile } from './profile.ts';
import type { CliOptions, CliResult } from './service.ts';
import type { Log } from './types.ts';
/**
 * Agent plugins (the window's page of that name, from the sidebar's row), in the main process: the agent apps on this
 * computer and the Open Artifacts plugin in each, the copies of the skill for other agents, and the person's Install,
 * Update, Migrate, Repair, Uninstall… All of it is the carried command line's `open-artifacts agents … --json`
 * (`service.ts`'s `runCli`, with this app's executable as Node); nothing here knows an app's own files.
 *
 * - The page never names a path or a command: it names an app by id, an action from that app's `actions`, a skill
 *   target by id, an installed copy of the skill by its place in the report it was shown (with the report's
 *   `generation`), and a result's step by the result's id. Every argument is checked against the last report.
 *   "Add Projects…" and "Add Folder…" ask for the folders here (`pickMany`, `pick`).
 * - Several projects at once, Update All of the skill's copies, and Update All of the apps' plugins are a queue: one
 *   command line at a time (its entry in `busy` names the one under way, `queue` how far it is), a failure does not
 *   stop the rest, each result is kept, and the list is read again at the end (`batch` names the results). A copy the
 *   daemon runs from (or an app's install from elsewhere) comes back asking: the person is asked once for all of them,
 *   then those run again. The apps' queue is what `open-artifacts agents update --all` does (the apps whose plugin is
 *   older and that take `update`: never a move to the new name, which is asked about on its own row); an app that asks
 *   for the person's approval (Orca) is left to its own row, as its fingerprint is its own. One queue runs at a time.
 * - What needs the person's yes is decided here, from the report: uninstall, migrate, remove-legacy and removing a
 *   copy of the skill; replacing an install that came from elsewhere (the `replaces-other-source` note: `--replace`);
 *   an action on a plugin the daemon runs from (`daemon-in-use`: `--restart-daemon`). The page is answered with a
 *   question and a ticket; only the ticket's confirmation runs it, with the flags the question named. An action that
 *   comes back `needs_replace` or `daemon_in_use` (the computer changed since the list) is asked about the same way,
 *   and so is one that comes back `needs_approval` (Orca asks the person to approve what the plugin may do): it runs
 *   again with `--approve` and the fingerprint the question showed.
 * - Actions run side by side, one per app and one per folder of the skill (`busy` lists them): another on the same app
 *   or folder is refused while one runs, and a queue runs alone among the skill's actions (the apps' still run). The
 *   engine keeps its ledger under a lock, so they lose nothing of each other's. The list is read when the page asks (it
 *   is then "opened" for this run), when the window comes back to the front (at most every {@link FOCUS_MS}, only once
 *   it was opened, and not while an action runs), and after every action (a read already under way is followed by
 *   another, so the list shows what the action did).
 * - What the page is sent is picked field by field from the command line's JSON.
 * - An app given a ZIP to upload (Doubao Work): Download the ZIP runs `prepare` when it is offered, then copies the ZIP
 *   into the downloads folder as `<name>-<version>.zip` (replacing one of that name) and shows it in the Finder; Copy
 *   the prompt copies, in this app's words (`prompt`), the message its guide gives to paste into the app, which has the
 *   app's own agent install the plugin. A sign-in its install asks for (`doubao_sign_in`) is opened from the result,
 *   here, and only when its page is Doubao's (`https://open.doubao.com/…`).
 */
import { randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync } from 'node:fs';
import { basename, join, sep } from 'node:path';
import { AGENT_CODES, DEFAULT_PROJECT_DIR, errorArgs, MAX_PROJECT_LINKS, MCP_FORMATS, mcpText, projectDirOf, type McpFormat } from './agent-contract.ts';
import { errorLine, jsonOf, runCli } from './service.ts';

/** The longest an action may take (an app's own command line may download), ms. */
export const ACTION_TIMEOUT_MS = 5 * 60_000;
/** The window coming back to the front reads the list again at most this often, ms. */
export const FOCUS_MS = 30_000;
/** Where the plugins' setup pages are, by app id. */
const DOCS = 'https://github.com/openartifactsai/open-artifacts/tree/main/plugins';
const NODE_DOWNLOAD = 'https://nodejs.org/en/download';

const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/i;
const ACTION = /^[a-z][a-z-]{0,31}$/;
const CODE = /^[a-z][a-z0-9_-]{0,63}$/i;
const ARG = /^[a-z][a-z0-9_]{0,31}$/i;
const STATES: readonly AgentPluginState[] = ['absent', 'current', 'outdated', 'newer', 'legacy', 'broken', 'dev'];
const SOURCES: readonly AgentPluginSource[] = ['managed', 'directory', 'git', 'npm', 'copy', 'unknown'];
const METHODS: readonly AgentMethod[] = ['cli', 'copy', 'guide'];
const SKILL_STATES = ['current', 'outdated', 'newer', 'legacy', 'dev'] as const;
/** The actions that put the carried plugin in place (an install from elsewhere is replaced by them). */
const INSTALLING = ['install', 'update', 'repair', 'migrate'];
/** The most projects one "Add Projects…" installs into. */
const MAX_PROJECTS = 50;
/** The actions asked about before they run. */
const ASKED = ['uninstall', 'migrate', 'remove-legacy'] as const;

/** A sentence for the person: a code of the engine's and its arguments (the page words it). */
export interface AgentNote {
  code: string;
  args: Record<string, string>;
}
export interface AgentAppView {
  id: string;
  title: string;
  method: AgentMethod;
  app: { found: boolean; by: 'cli' | 'bundle' | 'config' | null; cli: string | null; bundle: string | null };
  plugin: {
    state: AgentPluginState;
    version: string | null;
    path: string | null;
    source: AgentPluginSource | null;
    legacy: { version: string | null; path: string | null } | null;
  };
  /** The actions offered, the first the main one (`guide`: the Steps dialog). */
  actions: string[];
  notes: AgentNote[];
  /** What `prepare` makes for it (a folder, or a ZIP to upload), as it is now; null: nothing. */
  prepared: { path: string; state: 'missing' | 'current' | 'outdated' | 'newer' | 'broken'; version: string | null; zip: boolean } | null;
}
export interface SkillView {
  path: string;
  form: 'full' | 'light';
  scope: 'global' | 'project';
  version: string | null;
  state: (typeof SKILL_STATES)[number];
  managed: boolean;
  /** `path` as `~/…` when it is under the home folder. */
  display: string;
  /** A project copy's project folder (and as `~/…`) and the skills folder in it. */
  project: { dir: string; display: string; subdir: string } | null;
  /** A project copy's other skills folders that are links to it (project-relative). */
  links: string[];
}
/** A folder a whole copy of the skill can go to. */
export interface SkillTargetView {
  id: string;
  dir: string;
  label: string;
  display: string;
  /** The agent the folder belongs to (`null`: `~/.agents/skills`, read by many). */
  title: string | null;
  /** The copy in it: its index in `skills`, or null. */
  skill: number | null;
}
export interface AgentsReportView {
  version: string;
  node: { path: string | null; version: string | null; ok: boolean };
  apps: AgentAppView[];
  skills: SkillView[];
  skillTargets: SkillTargetView[];
  /** The MCP server entry to paste (`json`, and the command it runs), once a global copy is installed. */
  mcp: { json: string; command: string; args: string[] } | null;
}
export interface AgentStepView {
  label: string;
  command: string | null;
  code: number | null;
  tail: string;
}
/** How an action went. `id` names it when the page copies a step's command. */
export interface AgentResultView {
  id: number;
  group: 'apps' | 'skills';
  /**
   * The row it is shown under: `app:<id>`, `target:<id>` (a global folder's), or `copy:<path>` (any other copy's); and
   * the part of the page whose heading it goes under when that row is not there (a copy removed, an install that failed).
   */
  row: string;
  section: 'apps' | 'globals' | 'projects';
  /** The app's title, or the skill's folder. */
  subject: string;
  action: string;
  ok: boolean;
  steps: AgentStepView[];
  next: AgentNote[];
  /** Why it stopped: the engine's code when it said one (`null`: the command line itself failed), and its English. */
  error: { code: string | null; message: string } | null;
  /** The plugin's or the skill's version and folder afterwards. */
  version: string | null;
  path: string | null;
  at: string;
}
export interface AgentGuideView {
  id: string;
  title: string;
  steps: { code: string; args: Record<string, string>; command: string | null; path: string | null }[];
}
/** What a question asks about: an app's action, or a copy of the skill's. */
export type AgentsSubject =
  | { kind: 'app'; id: string; title: string; action: string }
  | { kind: 'skill'; path: string; action: 'install' | 'update' | 'remove' }
  | { kind: 'skills'; count: number; action: 'install' | 'update' }
  | { kind: 'apps'; count: number; action: 'update' };
export type ConfirmCode = 'uninstall' | 'migrate' | 'remove-legacy' | 'remove-skill' | 'replace' | 'restart' | 'approve';
/** A question for the person; `retry`: the action ran and came back asking for it. */
export interface AgentsConfirm {
  ticket: string;
  subject: AgentsSubject;
  reasons: { code: ConfirmCode; args: Record<string, string> }[];
  retry: boolean;
}
export type AgentsBusy =
  | { kind: 'app'; id: string; action: string }
  | { kind: 'skill'; path: string; action: 'update' | 'remove' }
  /** `path`: the folder it goes into (a global folder, or a project), and as `~/…`. */
  | { kind: 'skill-install'; action: 'global' | 'project'; path: string; display: string };
/**
 * A queue under way: several projects (`projects`), Update All of the skill's copies (`update-all`) or of the apps'
 * plugins (`update-apps`), and how many are done.
 */
export interface AgentsQueue {
  kind: 'projects' | 'update-all' | 'update-apps';
  done: number;
  total: number;
}
export interface AgentsView {
  report: AgentsReportView | null;
  /** Counts the reports read: a copy of the skill is named by its place in one. */
  generation: number;
  reading: boolean;
  /** Why the list could not be read, the last time. */
  failure: string | null;
  /** The actions under way, oldest first. */
  busy: AgentsBusy[];
  /** The last result for each app and each copy of the skill, newest last. */
  results: AgentResultView[];
  /** The newest result's id. */
  last: number | null;
  /** The apps with a plugin to update or migrate (the notice, the sidebar's dot). */
  updatable: number;
  /** The copies of the skill older than the one carried here (the sidebar's dot, Update All). */
  skillUpdates: number;
  /** The apps whose plugin Update All brings up to date: older, and offered `update` (a move to the new name is not). */
  appUpdates: number;
  queue: AgentsQueue | null;
  /** The last queue's results, by id (in `results` while each is its folder's last). */
  batch: { kind: AgentsQueue['kind']; results: number[] } | null;
  /** The ZIP each app was last given to upload, as saved in the downloads folder (Download the ZIP), by app id. */
  zips: Record<string, string>;
}
/** What the page asks. */
export type AgentsRequest =
  | { act: 'run'; id: string; action: string }
  | { act: 'guide'; id: string }
  | { act: 'confirm'; ticket: string }
  | { act: 'skill-global'; target: string }
  /** `subdir`: the skills folder the copy goes in; `links`: the ones that link to it. */
  | { act: 'skill-project'; subdir: string; links: string[] }
  | { act: 'skill'; index: number; generation: number; action: 'update' | 'remove' }
  | { act: 'skill-update-all'; generation: number }
  /** Update every app's older plugin (`generation`: the list the person saw). */
  | { act: 'apps-update-all'; generation: number }
  | { act: 'reveal'; what: 'app'; id: string }
  | { act: 'reveal'; what: 'skill'; index: number; generation: number }
  | { act: 'reveal'; what: 'guide'; id: string; index: number }
  /** The ZIP last saved for the app (Download the ZIP). */
  | { act: 'reveal'; what: 'zip'; id: string }
  /** Download the ZIP: `prepare` when it is offered, then the ZIP copied to the downloads folder and shown. */
  | { act: 'zip'; id: string }
  /** `node`: the entry names Node by its full path (the one the list found). */
  | { act: 'copy'; what: 'mcp'; format?: McpFormat; node?: boolean }
  | { act: 'copy'; what: 'guide'; id: string; index: number }
  | { act: 'copy'; what: 'step'; result: number; index: number }
  /** The message to paste into the app, which has its own agent install the plugin, in this app's words. */
  | { act: 'copy'; what: 'prompt'; id: string }
  | { act: 'link'; to: 'node' }
  | { act: 'link'; to: 'app'; id: string }
  /** The sign-in page the app's last result asks the person to open (`doubao_sign_in`). */
  | { act: 'link'; to: 'sign-in'; id: string };
export type AgentsAnswer =
  | { kind: 'done'; result: AgentResultView }
  | { kind: 'confirm'; confirm: AgentsConfirm }
  | { kind: 'guide'; guide: AgentGuideView }
  | { kind: 'batch'; results: AgentResultView[] }
  /** The ZIP saved (`path`), and how `prepare` went when it ran first. */
  | { kind: 'saved'; id: string; path: string; result: AgentResultView | null }
  | { kind: 'cancelled' }
  | { kind: 'ok' };

export interface AgentAppsOptions {
  runtimeDir: string;
  profile: DaemonProfile;
  /** The environment the command line starts from (the daemon's is made from it). */
  env?: NodeJS.ProcessEnv;
  cli?: (options: CliOptions) => Promise<CliResult>;
  /** A folder the person picks (the system's dialog; a test's own in test mode), or null. */
  pick?: (purpose: 'project' | 'global') => Promise<string | null>;
  /** Folders the person picks, several at once (none: cancelled); `pick`'s one when not given. */
  pickMany?: (purpose: 'project') => Promise<string[]>;
  reveal?: (path: string) => boolean;
  copy?: (text: string) => boolean;
  openExternal?: (url: string) => boolean;
  /** The folder Download the ZIP saves into (the system's downloads folder; a test's own in test mode). */
  downloads?: () => string;
  /** The prompt of app `id`'s guide in this app's words, running `command` (null: the guide's English). */
  prompt?: (id: string, command: string) => string | null;
  onChange?: (view: AgentsView) => void;
  log?: Log;
  now?: () => number;
}

/** A refusal with a code the page has words for (`agents.error.<code>`). */
export class AgentsRefusal extends Error {
  code: string;
  constructor(code: 'unknown' | 'not-offered' | 'stale' | 'busy' | 'no-path' | 'no-ticket', message: string) {
    super(message);
    this.code = `agents_${code}`;
  }
}

const str = (value: unknown, max = 4096): string | null => (typeof value === 'string' ? value.slice(0, max) : null);
const pick = <T extends string>(value: unknown, choices: readonly T[]): T | null => (choices.includes(value as T) ? (value as T) : null);
/** The end of a step's output, as much as a person reads. */
const tailOf = (value: unknown) => (typeof value === 'string' ? value.slice(-4000) : '');

function argsOf(value: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, arg] of Object.entries(objectOf(value)).slice(0, 20)) if (ARG.test(key) && typeof arg === 'string') out[key] = arg.slice(0, 2000);
  return out;
}

export function noteOf(value: unknown): AgentNote | null {
  const note = objectOf(value);
  const code = str(note.code, 64);
  return code && CODE.test(code) ? { code, args: argsOf(note.args) } : null;
}
const notesOf = (value: unknown) => (Array.isArray(value) ? value.slice(0, 40).map(noteOf).filter((note): note is AgentNote => note !== null) : []);
const PREPARED_STATES = ['missing', 'current', 'outdated', 'newer', 'broken'] as const;

/** The only pages a sign-in an action asks for may open. */
const SIGN_IN_HOST = 'open.doubao.com';

/**
 * The sign-in page a `doubao_sign_in` error names, read back from its English, when it is an `https://open.doubao.com/`
 * page (nothing else is opened); and the code the page shows.
 */
export function signInOf(message: string): { url: string; code: string } | null {
  const args = errorArgs(AGENT_CODES.doubao_sign_in, message);
  if (!args?.url || !args.code || !/^[A-Za-z0-9-]{1,40}$/.test(args.code)) return null;
  try {
    const url = new URL(args.url);
    if (url.protocol !== 'https:' || url.hostname !== SIGN_IN_HOST || url.port || url.username || url.password) return null;
    return { url: url.href, code: args.code };
  } catch {
    return null;
  }
}

export function appOf(value: unknown): AgentAppView | null {
  const app = objectOf(value);
  const id = str(app.id, 64);
  if (!id || !ID.test(id)) return null;
  const found = objectOf(app.app);
  const plugin = objectOf(app.plugin);
  const legacy = plugin.legacy && typeof plugin.legacy === 'object' ? objectOf(plugin.legacy) : null;
  return {
    id,
    title: str(app.title, 100) || id,
    method: pick(app.method, METHODS) ?? 'guide',
    app: {
      found: found.found === true,
      by: pick(found.by, ['cli', 'bundle', 'config'] as const),
      cli: str(found.cli),
      bundle: str(found.bundle),
    },
    plugin: {
      state: pick(plugin.state, STATES) ?? 'broken',
      version: str(plugin.version, 64),
      path: str(plugin.path),
      source: pick(plugin.source, SOURCES),
      legacy: legacy ? { version: str(legacy.version, 64), path: str(legacy.path) } : null,
    },
    actions: (Array.isArray(app.actions) ? app.actions : []).filter((a): a is string => typeof a === 'string' && ACTION.test(a)).slice(0, 12),
    notes: notesOf(app.notes),
    prepared: preparedOf(app.prepared),
  };
}

function preparedOf(value: unknown): AgentAppView['prepared'] {
  if (!value || typeof value !== 'object') return null;
  const prepared = objectOf(value);
  const path = str(prepared.path);
  const state = pick(prepared.state, PREPARED_STATES);
  return path && state ? { path, state, version: str(prepared.version, 64), zip: prepared.zip === true } : null;
}

export function skillOf(value: unknown): SkillView | null {
  const skill = objectOf(value);
  const path = str(skill.path);
  if (!path) return null;
  const scope = skill.scope === 'project' ? 'project' : 'global';
  const project = scope === 'project' && skill.project && typeof skill.project === 'object' ? objectOf(skill.project) : null;
  const dir = project ? str(project.dir) : null;
  return {
    path,
    form: skill.form === 'light' ? 'light' : 'full',
    scope,
    version: str(skill.version, 64),
    state: pick(skill.state, SKILL_STATES) ?? 'outdated',
    managed: skill.managed === true,
    display: str(skill.display) || path,
    project: project && dir ? { dir, display: str(project.display) || dir, subdir: str(project.subdir, 300) ?? '' } : null,
    links: [...new Set((Array.isArray(skill.links) ? skill.links : []).slice(0, 40).map(projectDirOf).filter((link): link is string => !!link))],
  };
}

/** A copy older than the one carried here, which Update brings to it (never a link). */
export const skillUpdatable = (skill: SkillView) => skill.state === 'outdated' || skill.state === 'legacy';

/** `agents list --json`, as the page is sent it (null: not a report). */
export function reportOf(value: unknown): AgentsReportView | null {
  const report = objectOf(value);
  if (typeof report.version !== 'string' || !Array.isArray(report.apps)) return null;
  const node = objectOf(report.node);
  const entry = report.mcp && typeof report.mcp === 'object' ? objectOf(report.mcp) : null;
  const json = entry ? str(entry.json, 8000) : null;
  const command = entry ? str(entry.command, 4096) : null;
  const args = entry && Array.isArray(entry.args) && entry.args.length <= 20 && entry.args.every((arg) => typeof arg === 'string') ? entry.args.map((arg) => String(arg).slice(0, 4096)) : null;
  // A copy is named by its place in the list as the command line printed it: one that is not read leaves a hole.
  const read = (Array.isArray(report.skills) ? report.skills : []).slice(0, 200).map(skillOf);
  const kept = read.flatMap((skill, i) => (skill ? [i] : []));
  const skills = read.filter((skill): skill is SkillView => skill !== null);
  return {
    version: report.version.slice(0, 64),
    node: { path: str(node.path), version: str(node.version, 64), ok: node.ok === true },
    apps: report.apps.slice(0, 64).map(appOf).filter((app): app is AgentAppView => app !== null),
    skills,
    skillTargets: (Array.isArray(report.skillTargets) ? report.skillTargets : [])
      .slice(0, 64)
      .map(objectOf)
      .map((target) => {
        const dir = str(target.dir) ?? '';
        const at = Number.isInteger(target.skill) ? kept.indexOf(target.skill as number) : -1;
        return { id: str(target.id, 64) ?? '', dir, label: str(target.label, 300) ?? '', display: str(target.display) || dir, title: str(target.title, 100), skill: at >= 0 ? at : null };
      })
      .filter((target) => ID.test(target.id) && target.dir),
    mcp: json && command && args ? { json, command, args } : null,
  };
}

export function guideOf(value: unknown, app: AgentAppView): AgentGuideView | null {
  const guide = objectOf(value);
  if (!Array.isArray(guide.steps)) return null;
  return {
    id: app.id,
    title: app.title,
    steps: guide.steps.slice(0, 40).flatMap((value) => {
      const note = noteOf(value);
      if (!note) return [];
      const step = objectOf(value);
      return [{ ...note, command: str(step.command), path: str(step.path) }];
    }),
  };
}

/** The apps with an update or a move to the new name to make here (not a guide app's: those are the person's). */
export function updatable(report: AgentsReportView | null) {
  return (report?.apps ?? []).filter((app) => (app.plugin.state === 'outdated' || app.plugin.state === 'legacy') && !!app.actions[0] && app.actions[0] !== 'guide').length;
}

/**
 * Whether the notice "n agent apps have a plugin update" is due: on the first run of a new version of this app (`seen`
 * is the version the notice was last decided for), when there is one. Answers how many (0: none, or not due).
 */
export function noticeDue(seen: string, version: string, report: AgentsReportView | null) {
  return seen === version || !report ? 0 : updatable(report);
}

/** The environment the engine runs with: in test mode it never looks at this computer's apps or login shell. */
export function agentsEnv(env: NodeJS.ProcessEnv, testMode: boolean): NodeJS.ProcessEnv {
  if (!testMode) return env;
  return {
    ...env,
    OPEN_ARTIFACTS_AGENTS_APP_DIRS: env.OPEN_ARTIFACTS_AGENTS_APP_DIRS ?? '',
    OPEN_ARTIFACTS_AGENTS_BIN_DIRS: env.OPEN_ARTIFACTS_AGENTS_BIN_DIRS ?? '',
    OPEN_ARTIFACTS_AGENTS_LOGIN_SHELL: 'off',
  };
}

/**
 * The apps Update All brings up to date: the plugin is older than the one carried here and the app is offered `update`,
 * as `agents update --all` does. A move to the new name (`migrate`) is asked about on its own row, and an app set up by
 * hand (`guide`) is the person's.
 */
export const appUpdatable = (app: AgentAppView) => app.method !== 'guide' && app.plugin.state === 'outdated' && app.actions.includes('update');
export function appUpdates(report: AgentsReportView | null) {
  return (report?.apps ?? []).filter(appUpdatable).length;
}

/** The copies of the skill to update (the sidebar's dot, Update All). */
export function skillUpdates(report: AgentsReportView | null) {
  return (report?.skills ?? []).filter(skillUpdatable).length;
}

/** A job: what one action runs (`place`: the folder an install goes into); a queue runs its jobs in turn. */
type One =
  | { kind: 'app'; app: AgentAppView; action: string }
  /** `target`: the listed global folder's id (null: one the person picked). */
  | { kind: 'skill-install'; global: true; dir: string | null; place: string; target: string | null }
  | { kind: 'skill-install'; global: false; project: string; subdir: string; links: string[]; place: string }
  | { kind: 'skill'; skill: SkillView; action: 'update' | 'remove' };
/** `before`: the results of the queue's first run, when this one runs again what came back asking. */
type Queue = { kind: 'queue'; queue: AgentsQueue['kind']; jobs: One[]; before: number[] };
type Job = One | Queue;
type Reason = AgentsConfirm['reasons'][number];
interface Flags {
  confirmed: boolean;
  replace: boolean;
  restartDaemon: boolean;
  /** The fingerprint the person approved (`--approve`), for an app that asks for one (Orca); else `null`. */
  approve: string | null;
}
const NO_FLAGS: Flags = { confirmed: false, replace: false, restartDaemon: false, approve: null };
/** An action under way: what the page is told (`busy`), and the apps and folders it holds (`keys`). */
interface Running {
  busy: AgentsBusy;
  keys: string[];
  /** One of the skill's (a queue's are all). */
  skill: boolean;
  queue: boolean;
}
/** The questions kept waiting for a yes (several actions may each be asking). */
const MAX_PENDING = 8;

export class AgentApps {
  runtimeDir: string;
  profile: DaemonProfile;
  env: NodeJS.ProcessEnv;
  cli: NonNullable<AgentAppsOptions['cli']>;
  pickFolder: NonNullable<AgentAppsOptions['pick']>;
  pickFolders: NonNullable<AgentAppsOptions['pickMany']>;
  reveal: NonNullable<AgentAppsOptions['reveal']>;
  copy: NonNullable<AgentAppsOptions['copy']>;
  openExternal: NonNullable<AgentAppsOptions['openExternal']>;
  downloads: NonNullable<AgentAppsOptions['downloads']>;
  prompt: NonNullable<AgentAppsOptions['prompt']>;
  onChange: NonNullable<AgentAppsOptions['onChange']>;
  log: Log;
  now: () => number;
  report: AgentsReportView | null = null;
  generation = 0;
  reading: Promise<void> | null = null;
  readAt = 0;
  failure: string | null = null;
  running: Running[] = [];
  queue: AgentsQueue | null = null;
  batch: AgentsView['batch'] = null;
  results = new Map<string, AgentResultView>();
  lastResult: number | null = null;
  resultCount = 0;
  guides = new Map<string, AgentGuideView>();
  /** The ZIP last saved for each app (Download the ZIP). */
  zips = new Map<string, string>();
  /** The questions asked, waiting for the person's yes, by ticket (the newest last). */
  pending = new Map<string, { job: Job; flags: Flags; reasons: AgentsConfirm['reasons'] }>();
  /** A read asked for while one was under way: it runs once that one is done. */
  reread: Promise<void> | null = null;
  /** The page was opened this run: the window coming to the front reads the list again. */
  opened = false;
  closed = false;
  abort = new AbortController();
  constructor({
    runtimeDir,
    profile,
    env = process.env,
    cli = runCli,
    pick: pickFolder = async () => null,
    pickMany,
    reveal = () => false,
    copy = () => false,
    openExternal = () => false,
    downloads = () => join(env.HOME ?? '', 'Downloads'),
    prompt = () => null,
    onChange = () => {},
    log = () => {},
    now = Date.now,
  }: AgentAppsOptions) {
    this.runtimeDir = runtimeDir;
    this.profile = profile;
    this.env = env;
    this.cli = cli;
    this.pickFolder = pickFolder;
    this.pickFolders = pickMany ?? (async (purpose) => [await pickFolder(purpose)].filter((dir): dir is string => !!dir));
    this.reveal = reveal;
    this.copy = copy;
    this.openExternal = openExternal;
    this.downloads = downloads;
    this.prompt = prompt;
    this.onChange = onChange;
    this.log = log;
    this.now = now;
  }

  view(): AgentsView {
    return {
      report: this.report,
      generation: this.generation,
      reading: !!this.reading || !!this.reread,
      failure: this.failure,
      busy: this.running.map((run) => run.busy),
      results: [...this.results.values()].sort((a, b) => a.id - b.id),
      last: this.lastResult,
      updatable: updatable(this.report),
      skillUpdates: skillUpdates(this.report),
      appUpdates: appUpdates(this.report),
      queue: this.queue,
      batch: this.batch,
      zips: Object.fromEntries(this.zips),
    };
  }

  changed() {
    if (!this.closed) this.onChange(this.view());
  }

  /** The carried command line: `args`, its exit code and output (never throws on a non-zero exit). */
  run(args: string[], timeoutMs?: number) {
    return this.cli({ runtimeDir: this.runtimeDir, profile: this.profile, env: this.env, args, signal: this.abort.signal, ...(timeoutMs ? { timeoutMs } : {}) });
  }

  /**
   * Reads the list again, one read at a time: a read asked for during one is that one, or (`after`: an action is done,
   * and the read under way may have begun before it) one more read once it is done.
   */
  refresh(after = false): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (this.reading && after) {
      this.reread ??= this.reading.then(() => {
        this.reread = null;
        return this.refresh();
      });
      return this.reread;
    }
    if (this.reading) return this.reading;
    this.reading = (async () => {
      try {
        const { code, stdout, stderr } = await this.run(['agents', 'list', '--json']);
        const report = reportOf(jsonOf(stdout));
        if (!report) throw new Error(errorLine(stderr) || `agents list exited ${code}`);
        this.report = report;
        this.generation += 1;
        this.failure = null;
        this.log(`agents: ${report.apps.filter((app) => app.app.found).length} app(s) found, ${report.skills.length} skill copy(ies), ${updatable(report)} to update, ${skillUpdates(report)} skill copy(ies) to update`);
      } catch (error) {
        this.failure = String(errorInfo(error).message ?? error);
        this.log(`agents: list failed: ${this.failure}`);
      }
    })().finally(() => {
      this.readAt = this.now();
      this.reading = null;
      this.changed();
    });
    // Re-detect uses this flag to avoid joining a read that predates the click.
    this.changed();
    return this.reading;
  }

  /** The page is on screen: the list is read now, and again when the window comes back to the front. */
  async open() {
    this.opened = true;
    if (!this.running.length) await this.refresh();
    return this.view();
  }

  /** The window came back to the front. */
  focused() {
    if (this.opened && !this.running.length && !this.reading && this.now() - this.readAt >= FOCUS_MS) void this.refresh();
  }

  app(id: unknown) {
    const app = typeof id === 'string' ? this.report?.apps.find((a) => a.id === id) : undefined;
    if (!app) throw new AgentsRefusal('unknown', `no agent app ${String(id).slice(0, 64)}`);
    return app;
  }

  skill(index: unknown, generation: unknown) {
    if (generation !== this.generation) throw new AgentsRefusal('stale', 'the list changed since it was shown');
    const skill = Number.isInteger(index) ? this.report?.skills[index as number] : undefined;
    if (!skill) throw new AgentsRefusal('unknown', 'no such copy of the skill');
    return skill;
  }

  /** What the person is asked before `job` runs with `flags` (none: it may run). */
  questions(job: Job, flags: Flags): Reason[] {
    const reasons: Reason[] = [];
    if (job.kind === 'app') {
      const { app, action } = job;
      const asked = pick(action, ASKED);
      if (asked && !flags.confirmed) reasons.push({ code: asked, args: { title: app.title } });
      const elsewhere = app.notes.find((note) => note.code === 'replaces-other-source');
      if (elsewhere && INSTALLING.includes(action) && !flags.replace) reasons.push({ code: 'replace', args: { title: app.title, ...elsewhere.args } });
      const inUse = app.notes.find((note) => note.code === 'daemon-in-use');
      if (inUse && !flags.restartDaemon) reasons.push({ code: 'restart', args: inUse.args });
    } else if (job.kind === 'skill' && job.action === 'remove' && !flags.confirmed) reasons.push({ code: 'remove-skill', args: { path: job.skill.path } });
    return reasons;
  }

  subject(job: Job): AgentsSubject {
    if (job.kind === 'app') return { kind: 'app', id: job.app.id, title: job.app.title, action: job.action };
    if (job.kind === 'skill') return { kind: 'skill', path: job.skill.path, action: job.action };
    if (job.kind === 'queue') return job.queue === 'update-apps' ? { kind: 'apps', count: job.jobs.length, action: 'update' } : { kind: 'skills', count: job.jobs.length, action: job.queue === 'projects' ? 'install' : 'update' };
    return { kind: 'skill', path: job.place, action: 'install' };
  }

  ask(job: Job, flags: Flags, reasons: Reason[], retry: boolean): AgentsAnswer {
    const ticket = randomUUID();
    // A newer question about the same app or folder puts away the one before.
    const keys = this.jobKeys(job);
    for (const [other, waiting] of this.pending) if (this.jobKeys(waiting.job).some((key) => keys.includes(key))) this.pending.delete(other);
    this.pending.set(ticket, { job, flags, reasons });
    for (const old of [...this.pending.keys()].slice(0, Math.max(0, this.pending.size - MAX_PENDING))) this.pending.delete(old);
    this.log(`agents: asking about ${JSON.stringify(this.subject(job))}: ${reasons.map((r) => r.code).join(', ')}`);
    return { kind: 'confirm', confirm: { ticket, subject: this.subject(job), reasons, retry } };
  }

  /** The command line's arguments for a job. */
  argsOf(job: One, flags: Flags) {
    const restart = flags.restartDaemon ? ['--restart-daemon'] : [];
    if (job.kind === 'app') {
      const approve = flags.approve ? ['--approve', flags.approve] : [];
      return ['agents', job.action, job.app.id, ...(flags.replace ? ['--replace'] : []), ...restart, ...approve, '--json'];
    }
    if (job.kind === 'skill') return ['agents', 'skill', job.action, job.skill.path, ...restart, '--json'];
    if (job.global) return ['agents', 'skill', 'install', '--global', ...(job.dir ? ['--dir', job.dir] : []), ...restart, '--json'];
    return [
      'agents',
      'skill',
      'install',
      '--project',
      job.project,
      ...(job.subdir !== DEFAULT_PROJECT_DIR ? ['--subdir', job.subdir] : []),
      ...job.links.flatMap((link) => ['--link', link]),
      // A whole copy, with its runtime: a project's copy does not lean on the global one.
      '--full',
      ...restart,
      '--json',
    ];
  }

  busyOf(job: One): AgentsBusy {
    if (job.kind === 'app') return { kind: 'app', id: job.app.id, action: job.action };
    if (job.kind === 'skill') return { kind: 'skill', path: job.skill.path, action: job.action };
    return { kind: 'skill-install', action: job.global ? 'global' : 'project', path: job.place, display: this.shown(job.place) };
  }

  /** `path` as `~/…` when it is under the home folder the command line is given (on Windows after `\` or `/`). */
  shown(path: string) {
    const home = this.env.HOME?.replace(/[\\/]+$/, '');
    if (!home || (path !== this.env.HOME && path !== home && ![sep, '/'].some((s) => path.startsWith(`${home}${s}`)))) return path;
    return `~${path.slice(home.length).split(sep).join('/')}`;
  }

  /** The apps and folders a job works on: no other job on one of them runs meanwhile. */
  keysOf(job: One): string[] {
    if (job.kind === 'app') return [`app:${job.app.id}`];
    if (job.kind === 'skill') return [`copy:${job.skill.path}`, ...(job.skill.project ? [`project:${job.skill.project.dir}`] : [])];
    return job.global ? [`copy:${join(job.place, 'open-artifacts')}`] : [`project:${job.place}`];
  }

  /** The keys of a job, a queue's included (`queue`). */
  jobKeys(job: Job): string[] {
    return job.kind === 'queue' ? ['queue'] : this.keysOf(job);
  }

  /**
   * Refuses `job` while it would work on what an action under way works on. One queue runs at a time; the skill's queue
   * runs alone among the skill's actions, and the apps' holds every app it updates (the other apps' and the skill's
   * actions still run).
   */
  free(job: Job) {
    if (job.kind === 'queue') {
      if (this.anyQueueRuns()) throw new AgentsRefusal('busy', 'several are being done already');
      if (job.queue !== 'update-apps') {
        if (this.running.some((run) => run.skill)) throw new AgentsRefusal('busy', 'the skill has an action under way');
        return;
      }
      const keys = job.jobs.flatMap((one) => this.keysOf(one));
      if (this.running.some((run) => run.keys.some((key) => keys.includes(key)))) throw new AgentsRefusal('busy', 'an action is under way there');
      return;
    }
    if (job.kind !== 'app' && this.queueRuns()) throw new AgentsRefusal('busy', 'the skill has an action under way');
    const keys = this.keysOf(job);
    if (this.running.some((run) => run.keys.some((key) => keys.includes(key)))) throw new AgentsRefusal('busy', 'an action is under way there');
  }

  /** Whether the skill's queue runs (the skill's actions wait for it). */
  queueRuns() {
    return this.running.some((run) => run.queue && run.skill);
  }

  /** Whether any queue runs (another waits for it). */
  anyQueueRuns() {
    return this.running.some((run) => run.queue);
  }

  /** Runs a job (asking first when it needs the person's yes), keeps its result, and reads the list again. */
  async start(job: Job, flags: Flags): Promise<AgentsAnswer> {
    this.free(job);
    const reasons = this.questions(job, flags);
    if (reasons.length) return this.ask(job, flags, reasons, false);
    if (job.kind === 'queue') return this.runQueue(job, flags);
    const run: Running = { busy: this.busyOf(job), keys: this.keysOf(job), skill: job.kind !== 'app', queue: false };
    this.running.push(run);
    this.changed();
    let answer: AgentsAnswer;
    try {
      const { result, again } = await this.runOne(job, flags);
      answer = again ? this.ask(job, flags, [again], true) : { kind: 'done', result: result! };
    } finally {
      this.running = this.running.filter((other) => other !== run);
    }
    await this.refresh(true);
    return answer;
  }

  /**
   * Runs one job: its result, or the question it came back asking (then no result is kept). In a queue (`queued`) an
   * app that asks for approval is not asked about: the approval is bound to that app's plugin (its fingerprint), so it
   * is kept as not done, and the person approves it on its own row.
   */
  async runOne(job: One, flags: Flags, queued = false): Promise<{ result: AgentResultView | null; again: Reason | null }> {
    const args = this.argsOf(job, flags);
    let out: CliResult;
    try {
      out = await this.run(args, ACTION_TIMEOUT_MS);
    } catch (error) {
      out = { code: 1, stdout: '', stderr: String(errorInfo(error).message ?? error) };
    }
    const result = objectOf(jsonOf(out.stdout));
    const code = typeof objectOf(result.error).code === 'string' ? String(objectOf(result.error).code) : null;
    // Asked for now, though not when the list was read: the person is asked, then it runs again.
    const asked = this.retryReason(job, flags, code, result);
    const again = queued && asked?.code === 'approve' ? null : asked;
    if (again) {
      this.log(`agents: ${args.slice(1, 3).join(' ')}: ${code}`);
      return { result: null, again };
    }
    return { result: this.keep(job, result, out), again: null };
  }

  /**
   * Runs a queue's jobs in turn: a failure does not stop the rest; closing the app does. The jobs that came back asking
   * for the restart are asked about once, together, and run again on the person's yes.
   */
  async runQueue(job: Queue, flags: Flags): Promise<AgentsAnswer> {
    const results: AgentResultView[] = [];
    const again: One[] = [];
    const reasons: Reason[] = [];
    this.queue = { kind: job.queue, done: 0, total: job.jobs.length };
    const apps = job.queue === 'update-apps';
    // The apps' queue holds each app it updates, so none is acted on meanwhile (the page shows the one under way).
    const run: Running = { busy: this.busyOf(job.jobs[0]!), keys: apps ? ['queue', ...job.jobs.flatMap((one) => this.keysOf(one))] : ['queue'], skill: !apps, queue: true };
    this.running.push(run);
    try {
      for (const one of job.jobs) {
        if (this.closed) break;
        run.busy = this.busyOf(one);
        this.changed();
        const ran = await this.runOne(one, flags, true);
        if (ran.result) results.push(ran.result);
        if (ran.again) {
          again.push(one);
          if (!reasons.some((r) => r.code === ran.again?.code && r.args.path === ran.again?.args.path)) reasons.push(ran.again);
        }
        this.queue = { ...this.queue, done: this.queue.done + 1 };
      }
    } finally {
      this.running = this.running.filter((other) => other !== run);
      this.queue = null;
    }
    const ids = [...job.before, ...results.map((result) => result.id)];
    this.batch = { kind: job.queue, results: ids };
    this.log(`agents: ${job.queue}: ${results.filter((r) => r.ok).length} of ${job.jobs.length} done${again.length ? `, ${again.length} asking` : ''}`);
    await this.refresh(true);
    if (again.length && !this.closed) return this.ask({ kind: 'queue', queue: job.queue, jobs: again, before: ids }, flags, reasons, true);
    return { kind: 'batch', results: ids.map((id) => [...this.results.values()].find((r) => r.id === id)).filter((r): r is AgentResultView => !!r) };
  }

  /** The question an action that came back `needs_replace`, `daemon_in_use` or `needs_approval` asks (null: none). */
  retryReason(job: One, flags: Flags, code: string | null, result: Record<string, unknown>): Reason | null {
    const message = str(objectOf(result.error).message) ?? '';
    const after = job.kind === 'app' ? appOf(result.app) : null;
    if (code === 'needs_replace' && job.kind === 'app' && !flags.replace) {
      const note = after?.notes.find((n) => n.code === 'replaces-other-source');
      return { code: 'replace', args: { title: job.app.title, ...(note?.args ?? errorArgsOf('needs_replace', message)) } };
    }
    if (code === 'daemon_in_use' && !flags.restartDaemon) {
      const note = after?.notes.find((n) => n.code === 'daemon-in-use');
      return { code: 'restart', args: note?.args ?? errorArgsOf('daemon_in_use', message) };
    }
    if (code === 'needs_approval' && job.kind === 'app' && !flags.approve) {
      // The fingerprint closes the sentence; the access before it may hold anything.
      const fingerprint = /--approve (\S+?)\.?$/.exec(message)?.[1] ?? '';
      if (!/^[\w:+/=-]+$/.test(fingerprint) || fingerprint.startsWith('-')) return null;
      const args = errorArgsOf('needs_approval', message);
      return { code: 'approve', args: { title: job.app.title, access: args.access ?? '', fingerprint } };
    }
    return null;
  }

  /** Keeps an action's result, as the page shows it: one per app, and one per copy of the skill (by its folder). */
  keep(job: One, value: Record<string, unknown>, out: CliResult): AgentResultView {
    const error = objectOf(value.error);
    const known = typeof value.ok === 'boolean';
    const app = job.kind === 'app' ? appOf(value.app) : null;
    const skill = value.skill && typeof value.skill === 'object' ? skillOf(value.skill) : null;
    const key = job.kind === 'app' ? `app:${job.app.id}` : job.kind === 'skill' ? `skill:${job.skill.path}` : `skill:${skill?.path ?? job.place}`;
    // A copy is said by its folder as `~/…`; a project's by its project.
    const subject =
      job.kind === 'app'
        ? job.app.title
        : job.kind === 'skill'
          ? (job.skill.project?.display ?? job.skill.display)
          : (skill?.project?.display ?? skill?.display ?? this.shown(job.place));
    const result: AgentResultView = {
      id: ++this.resultCount,
      group: job.kind === 'app' ? 'apps' : 'skills',
      ...this.rowOf(job, skill),
      subject,
      action: job.kind === 'app' ? job.action : job.kind === 'skill' ? `skill-${job.action}` : 'skill-install',
      ok: value.ok === true,
      steps: (Array.isArray(value.steps) ? value.steps : []).slice(0, 40).map(objectOf).map((step) => ({
        label: str(step.label, 64) ?? '',
        command: str(step.command),
        code: typeof step.code === 'number' && Number.isFinite(step.code) ? step.code : null,
        tail: tailOf(step.tail),
      })),
      next: notesOf(value.next),
      error: value.ok === true ? null : known ? { code: str(error.code, 64), message: str(error.message) ?? '' } : { code: null, message: errorLine(out.stderr) || `the command line exited ${out.code}` },
      version: app?.plugin.version ?? skill?.version ?? null,
      path: app?.plugin.path ?? skill?.path ?? null,
      at: new Date(this.now()).toISOString(),
    };
    this.results.delete(key);
    this.results.set(key, result);
    this.lastResult = result.id;
    this.log(`agents: ${result.action} ${result.subject}: ${result.ok ? 'done' : `not done (${result.error?.code ?? 'no code'}: ${result.error?.message})`}`);
    return result;
  }

  /** The row a job's result is shown under (`after`: the copy as the action left it). */
  rowOf(job: One, after: SkillView | null): Pick<AgentResultView, 'row' | 'section'> {
    if (job.kind === 'app') return { row: `app:${job.app.id}`, section: 'apps' };
    if (job.kind === 'skill') {
      // A global folder's copy is on that folder's row (by its folder: the list may have been read since).
      const skills = this.report?.skills ?? [];
      const target = this.report?.skillTargets.find((t) => t.skill !== null && skills[t.skill]?.path === job.skill.path);
      if (target) return { row: `target:${target.id}`, section: 'globals' };
      return { row: `copy:${after?.path ?? job.skill.path}`, section: job.skill.scope === 'project' ? 'projects' : 'globals' };
    }
    if (job.global) return { row: job.target ? `target:${job.target}` : `copy:${after?.path ?? join(job.place, 'open-artifacts')}`, section: 'globals' };
    return { row: `copy:${after?.path ?? join(job.place, job.subdir, 'open-artifacts')}`, section: 'projects' };
  }

  /** `agents guide <id> --json`. */
  async guide(app: AgentAppView): Promise<AgentsAnswer> {
    const { code, stdout, stderr } = await this.run(['agents', 'guide', app.id, '--json']);
    const guide = guideOf(jsonOf(stdout), app);
    if (!guide) throw new Error(errorLine(stderr) || `agents guide exited ${code}`);
    this.guides.set(app.id, guide);
    return { kind: 'guide', guide };
  }

  /**
   * Download the ZIP: `prepare` first when it is offered (a ZIP missing, older or broken), then the ZIP copied into the
   * downloads folder as `<name>-<version>.zip`, replacing one of that name, and shown in the Finder.
   */
  async zip(app: AgentAppView): Promise<AgentsAnswer> {
    if (!app.app.found || !app.prepared?.zip) throw new AgentsRefusal('not-offered', `${app.title} is given no ZIP here`);
    let result: AgentResultView | null = null;
    if (app.actions.includes('prepare')) {
      const answer = await this.start({ kind: 'app', app, action: 'prepare' }, NO_FLAGS);
      if (answer.kind !== 'done' || !answer.result.ok) return answer;
      result = answer.result;
      // The person asked for the ZIP, not the folder: "Saved to …" says it, and the prepare's own note (the ZIP in the
      // home, "follow the steps") would only add a second path, in the row and in the steps they are reading.
      if (this.results.get(`app:${app.id}`)?.id === result.id) this.results.delete(`app:${app.id}`);
    }
    const prepared = this.report?.apps.find((a) => a.id === app.id)?.prepared ?? null;
    const version = prepared?.version ?? '';
    if (!prepared?.zip || prepared.state !== 'current' || !/^[\w.+-]{1,64}$/.test(version)) throw new AgentsRefusal('no-path', 'the ZIP is not there');
    const folder = this.downloads();
    const saved = join(folder, `${basename(prepared.path).replace(/\.zip$/i, '')}-${version}.zip`);
    mkdirSync(folder, { recursive: true });
    copyFileSync(prepared.path, saved);
    this.zips.set(app.id, saved);
    this.log(`agents: ${app.id}: the ZIP is saved to ${saved}`);
    this.reveal(saved);
    this.changed();
    return { kind: 'saved', id: app.id, path: saved, result };
  }

  /** The prompt of an app's guide (its step `guide-<id>-prompt`), in this app's words when it has them. */
  async promptOf(app: AgentAppView): Promise<string | null> {
    let guide = this.guides.get(app.id);
    if (!guide) {
      const answer = await this.guide(app);
      guide = answer.kind === 'guide' ? answer.guide : undefined;
    }
    const step = guide?.steps.find((s) => s.code === `guide-${app.id}-prompt`);
    if (!step) return null;
    return (step.args.command ? this.prompt(app.id, step.args.command) : null) ?? step.command;
  }

  guideStep(id: unknown, index: unknown) {
    const step = typeof id === 'string' && Number.isInteger(index) ? this.guides.get(id)?.steps[index as number] : undefined;
    if (!step) throw new AgentsRefusal('unknown', 'no such step');
    return step;
  }

  /** The page's request, checked here field by field. */
  async do(value: unknown): Promise<AgentsAnswer> {
    const request = objectOf(value);
    switch (request.act) {
      case 'run': {
        const app = this.app(request.id);
        const action = typeof request.action === 'string' ? request.action : '';
        if (action === 'guide') return this.guide(app);
        if (!app.actions.includes(action)) throw new AgentsRefusal('not-offered', `${action.slice(0, 32)} is not offered for ${app.title}`);
        return this.start({ kind: 'app', app, action }, NO_FLAGS);
      }
      case 'guide': {
        const app = this.app(request.id);
        if (!app.actions.includes('guide')) throw new AgentsRefusal('not-offered', `${app.title} has no steps`);
        return this.guide(app);
      }
      case 'zip':
        return this.zip(this.app(request.id));
      case 'confirm': {
        const pending = typeof request.ticket === 'string' ? this.pending.get(request.ticket) : undefined;
        if (!pending) throw new AgentsRefusal('no-ticket', 'nothing is waiting for that answer');
        this.pending.delete(request.ticket as string);
        // The flags the question named, whether asked from the list or by the action that came back.
        const flags = {
          confirmed: true,
          replace: pending.flags.replace || pending.reasons.some((r) => r.code === 'replace'),
          restartDaemon: pending.flags.restartDaemon || pending.reasons.some((r) => r.code === 'restart'),
          approve: pending.reasons.find((r) => r.code === 'approve')?.args.fingerprint ?? pending.flags.approve,
        };
        this.log(`agents: confirmed ${JSON.stringify(this.subject(pending.job))}`);
        return this.start(pending.job, flags);
      }
      case 'skill-global': {
        const target = request.target;
        let dir: string | null = null;
        let place: string;
        let id: string | null = null;
        if (target === 'other') {
          if (this.queueRuns()) throw new AgentsRefusal('busy', 'the skill has an action under way');
          dir = await this.pickFolder('global');
          if (!dir) return { kind: 'cancelled' };
          place = dir;
        } else {
          const found = this.report?.skillTargets.find((t) => t.id === target);
          if (!found) throw new AgentsRefusal('unknown', 'no such skills folder');
          dir = found.id === 'default' ? null : found.dir;
          place = found.dir;
          id = found.id;
        }
        return this.start({ kind: 'skill-install', global: true, dir, place, target: id }, NO_FLAGS);
      }
      case 'skill-project': {
        const subdir = projectDirOf(request.subdir);
        const asked = request.links === undefined ? [] : Array.isArray(request.links) && request.links.length <= MAX_PROJECT_LINKS ? request.links.map(projectDirOf) : [null];
        if (!subdir || asked.some((link) => !link)) throw new AgentsRefusal('unknown', 'not a project install');
        const links = [...new Set(asked as string[])].filter((link) => link !== subdir);
        if (this.anyQueueRuns()) throw new AgentsRefusal('busy', 'several are being done already');
        const projects = [...new Set(await this.pickFolders('project'))].slice(0, MAX_PROJECTS);
        if (!projects.length) return { kind: 'cancelled' };
        const jobs: One[] = projects.map((project) => ({ kind: 'skill-install', global: false, project, subdir, links, place: project }));
        return this.start({ kind: 'queue', queue: 'projects', jobs, before: [] }, NO_FLAGS);
      }
      case 'skill': {
        const action = pick(request.action, ['update', 'remove'] as const);
        if (!action) throw new AgentsRefusal('not-offered', 'not a skill action');
        const skill = this.skill(request.index, request.generation);
        if (skill.state === 'dev') throw new AgentsRefusal('not-offered', 'a link is never changed here');
        return this.start({ kind: 'skill', skill, action }, NO_FLAGS);
      }
      case 'skill-update-all': {
        if (request.generation !== this.generation) throw new AgentsRefusal('stale', 'the list changed since it was shown');
        const jobs: One[] = (this.report?.skills ?? []).filter(skillUpdatable).map((skill) => ({ kind: 'skill', skill, action: 'update' }));
        if (!jobs.length) throw new AgentsRefusal('not-offered', 'no copy of the skill to update');
        return this.start({ kind: 'queue', queue: 'update-all', jobs, before: [] }, NO_FLAGS);
      }
      case 'apps-update-all': {
        if (request.generation !== this.generation) throw new AgentsRefusal('stale', 'the list changed since it was shown');
        const jobs: One[] = (this.report?.apps ?? []).filter(appUpdatable).map((app) => ({ kind: 'app', app, action: 'update' }));
        if (!jobs.length) throw new AgentsRefusal('not-offered', 'no plugin to update');
        return this.start({ kind: 'queue', queue: 'update-apps', jobs, before: [] }, NO_FLAGS);
      }
      case 'reveal': {
        const path =
          request.what === 'app'
            ? (this.app(request.id).plugin.path ?? this.app(request.id).plugin.legacy?.path ?? null)
            : request.what === 'skill'
              ? this.skill(request.index, request.generation).path
              : request.what === 'guide'
                ? this.guideStep(request.id, request.index).path
                : request.what === 'zip'
                  ? (this.zips.get(this.app(request.id).id) ?? null)
                  : null;
        if (!path) throw new AgentsRefusal('no-path', 'nothing to show');
        this.reveal(path);
        return { kind: 'ok' };
      }
      case 'copy': {
        let text: string | null = null;
        if (request.what === 'mcp') {
          const mcp = this.report?.mcp;
          const format = request.format === undefined ? 'json' : pick(request.format, MCP_FORMATS);
          if (!format) throw new AgentsRefusal('unknown', 'not an MCP entry format');
          const node = request.node === true ? this.report?.node.path : null;
          text = mcp ? (format === 'json' && !node ? mcp.json : mcpText(format, node || mcp.command, mcp.args, process.platform === 'win32')) : null;
        }
        else if (request.what === 'guide') text = this.guideStep(request.id, request.index).command;
        else if (request.what === 'prompt') text = await this.promptOf(this.app(request.id));
        else if (request.what === 'step') {
          const result = [...this.results.values()].find((r) => r.id === request.result);
          text = Number.isInteger(request.index) ? (result?.steps[request.index as number]?.command ?? null) : null;
        }
        if (!text) throw new AgentsRefusal('no-path', 'nothing to copy');
        this.copy(text);
        return { kind: 'ok' };
      }
      case 'link': {
        if (request.to === 'node') this.openExternal(NODE_DOWNLOAD);
        else if (request.to === 'app') this.openExternal(`${DOCS}/${this.app(request.id).id}`);
        else if (request.to === 'sign-in') {
          const error = this.results.get(`app:${this.app(request.id).id}`)?.error;
          const signIn = error?.code === 'doubao_sign_in' ? signInOf(error.message) : null;
          if (!signIn) throw new AgentsRefusal('no-path', 'no sign-in page to open');
          this.openExternal(signIn.url);
        } else throw new AgentsRefusal('unknown', 'not a link');
        return { kind: 'ok' };
      }
      default:
        throw new AgentsRefusal('unknown', `not an agents request: ${String(request.act).slice(0, 32)}`);
    }
  }

  close() {
    this.closed = true;
    this.abort.abort();
  }
}

/** An engine error's arguments, from its English (none when the sentence is not its own). */
function errorArgsOf(code: 'needs_replace' | 'daemon_in_use' | 'needs_approval', message: string): Record<string, string> {
  return errorArgs(AGENT_CODES[code], message) ?? {};
}
