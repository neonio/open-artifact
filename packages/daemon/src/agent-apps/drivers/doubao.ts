/**
 * Doubao Work (豆包工作): it takes a plugin as a personal plugin of the person's Doubao account, uploaded either by hand
 * as a ZIP (插件 · 技能 → 插件 → + 添加 → 上传插件) or with Doubao's Dev CLI, `dbx` (npm `@doubao-dev/cli`).
 *
 * By hand: `agents prepare` writes the ZIP to upload, `<home>/agent-plugins/doubao/open-artifacts-doubao.zip`, with
 * `writeDoubaoZip` from the plugin this runtime carries (`vendor/agent-plugins/doubao/`, whole as it is: a light skill
 * and its launcher, which downloads a runtime on first use; the skill is never added to it).
 *
 * With `dbx` (`install` and `update` run the same steps): a `dbx` found as a program (`OPEN_ARTIFACTS_DBX_BIN`, PATH, …:
 * `programs.ts`), else `npx` beside a Node.js of at least 22.13 (dbx's own minimum), run as `npx -y @doubao-dev/cli@1`
 * (`OPEN_ARTIFACTS_DBX_BIN` set to a file that is not there turns both off). Measured with dbx 1.0.1:
 *
 *   1. `dbx auth status` prints 已登录 signed in, 尚未登录 signed out (exit 0 both). Signed out, a device code saved by an
 *      earlier run (`<home>/agent-plugins/.doubao-sign-in.json`, mode 0600, at most 10 minutes old; removed whatever
 *      happens) is completed with `dbx auth login --complete <code>`; else `dbx auth login --begin` prints the page to
 *      open (`https://open.doubao.com/…`), the code it shows (用户验证码) and the command that completes it, whose device
 *      code is saved, and the action stops with `doubao_sign_in` (the page and the code). The device code is a secret:
 *      every step's command and output has it replaced, and no message names it.
 *   2. `dbx list --source personal --type plugin --json` lists the person's plugins (`{ items: [{ id, display_name }] }`):
 *      Open Artifacts is the one whose `display_name` is `Open Artifacts`.
 *   3. In a folder of its own under `<home>/agent-plugins/` (removed after): for each one found, `dbx pull --id <id>
 *      --source personal --cwd <folder>` and its `plugin.json` must name `open-artifacts` (else the next one, or a new
 *      plugin); of what was pulled only `project.json`, `.dbx/` and `.gitignore` stay, and this runtime's plugin files
 *      are copied in. None found: a new `project.json` (`{ "publicationType": "PERSONAL", "resourceType": "plugin" }`).
 *   4. `dbx upload --source personal --cwd <folder>` prints `资源 ID：<id>，版本：<version>` (Doubao's own version, as
 *      `1.0.3`); refused, it prints why and exits 1 (`doubao_refused`). `dbx status --cwd <folder> --json` must then say
 *      it is bound, `localDirty: false`, with that `remoteVersion`.
 *
 * Doubao copies the skill of a plugin it is given to
 * `<config>/<profile>/.doubaowork/agent_mode/workspace/.user_skills/<skill>/` (`<config>`: `~/Library/Application
 * Support/DoubaoWork`; the profile folder was `Default` where this was measured, Doubao Work 2.40.3) when a task starts,
 * so the plugin is there when one profile folder has `.user_skills/open-artifacts/SKILL.md`, and its version is that
 * file's `metadata.generated-by: open-artifacts <version>`. That file is the only one read in Doubao's folders, which
 * hold the person's sessions and sign-in. Until a task starts after an upload, the copy is older (or not there): the
 * ledger's record of the upload (its `resource`) says the version then, with `doubao-upload-pending`, and once the copy
 * shows it, the copy is what is read again. The app is `DoubaoWork.app` (bundle id `com.work.pc.doubao`). macOS only:
 * where Doubao Work keeps its files on other systems is not known here, so there it is not looked for
 * (`detection-other-system`). `dbx` has no command that removes a plugin: removing it is a step by hand.
 */

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, posix, win32 } from 'node:path';
import { compareVersions } from '@openartifactsai/harness-kit';
import { SKILL_GENERATED_BY, skillFileKey } from '@openartifactsai/protocol';
import { readZip } from '@openartifactsai/server-sdk/zip';
import { DOUBAO_LIMITS, DOUBAO_ZIP_NAME, doubaoFolderProblems, writeDoubaoZip } from '../../doubao-package.ts';
import type { AgentsContext, ExecResult } from '../context.ts';
import { agentText, DOUBAO_PROMPT, type AgentCode, type AgentGuide } from '../contract.ts';
import { nothingFound, type AgentDriver, type Detection, type FoundPlugin, type RunOptions, type StepIo } from '../driver.ts';
import { AgentsError } from '../errors.ts';
import { isLink, PLUGIN_NAME, readJsonFile, readText, record, text, wrappersOf, type PluginFolder } from '../files.ts';
import { readLedger } from '../ledger.ts';
import { childEnv, findProgram, programVariable } from '../programs.ts';
import { managedRoot, prepareSteps, preparedFolder } from './shared.ts';

const TITLE = 'Doubao Work';
/** The profile folder Doubao Work uses first (the only one where this was measured). */
const DEFAULT_PROFILE = 'Default';
/** Where, in a profile folder, Doubao keeps the skill of a plugin it was given. */
const USER_SKILLS = ['.doubaowork', 'agent_mode', 'workspace', '.user_skills'];

/** Doubao's Dev CLI: its program, its npm package (major 1, as measured), and the oldest Node.js it runs on. */
const DBX = 'dbx';
const DBX_PACKAGE = '@doubao-dev/cli@1';
const DBX_NODE_MIN = '22.13.0';
/** The name Open Artifacts has among the person's plugins in Doubao. */
const DISPLAY_NAME = 'Open Artifacts';
/** A new personal plugin's `project.json`. */
const NEW_PROJECT = { publicationType: 'PERSONAL', resourceType: 'plugin' };
/** What stays of a plugin pulled from Doubao: what binds the folder to it. */
const KEEP = new Set(['project.json', '.dbx', '.gitignore']);
/** Names never copied from the plugin's files. */
const JUNK = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);
/** The device code of a sign-in begun by an earlier run, and how long Doubao takes it (`auth login --begin`: 600 s). */
const SIGN_IN_FILE = '.doubao-sign-in.json';
const SIGN_IN_MAX_AGE_MS = 600_000;
/** The only pages a sign-in may send the person to. */
const SIGN_IN_HOST = 'open.doubao.com';
/** How much of what Doubao printed a refusal carries. */
const DETAIL_CHARS = 800;

const configDir = (ctx: AgentsContext): string | null => (ctx.platform === 'darwin' ? join(ctx.userHome, 'Library', 'Application Support', 'DoubaoWork') : null);

/** The version a skill's `generated-by` names (`open-artifacts 0.26.0`), or `null`. */
const generatedVersion = (skillFile: string | null): string | null => {
  const said = skillFile === null ? null : skillFileKey(skillFile, SKILL_GENERATED_BY);
  return said ? (/(\d+\.\d+\.\d+[\w.+-]*)\s*$/.exec(said)?.[1] ?? null) : null;
};

/** The profile folders of the configuration folder, `Default` first, then by name. */
function profiles(config: string): string[] {
  try {
    return readdirSync(config, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort((a, b) => (a === DEFAULT_PROFILE ? -1 : b === DEFAULT_PROFILE ? 1 : a < b ? -1 : a > b ? 1 : 0));
  } catch {
    return [];
  }
}

/** The plugin's skill in a profile folder, when it has one: its version, or what is wrong. */
function skillIn(profile: string): FoundPlugin | null {
  const dir = join(profile, ...USER_SKILLS, PLUGIN_NAME);
  const file = join(dir, 'SKILL.md');
  const content = readText(file);
  if (content === null) return null;
  const version = generatedVersion(content);
  const dev = isLink(dir);
  return { version, path: dir, source: 'copy', ...(dev ? { dev } : {}), ...(version ? {} : { problem: { code: 'broken-manifest-unreadable', args: { path: file } } }) };
}

/** Where Doubao copies the skill when a task starts: in the first profile folder (`Default` when there is none yet). */
function skillFolder(ctx: AgentsContext): string | null {
  const config = configDir(ctx);
  return config ? join(config, profiles(config)[0] ?? DEFAULT_PROFILE, ...USER_SKILLS, PLUGIN_NAME) : null;
}

function detect(ctx: AgentsContext): Detection {
  const detection = nothingFound();
  const config = configDir(ctx);
  if (!config) {
    detection.notes.push({ code: 'detection-other-system', args: { title: TITLE } });
    return detection;
  }
  for (const profile of profiles(config)) {
    const found = skillIn(join(config, profile));
    if (found) {
      detection.current = found;
      break;
    }
  }
  // An upload Doubao has not copied yet (it does when a task starts): the version uploaded, until the copy shows it.
  const uploaded = readLedger(ctx).apps.doubao;
  const shown = detection.current;
  if (uploaded?.method === 'cli' && uploaded.resource && uploaded.version && !shown?.dev && (!shown?.version || compareVersions(uploaded.version, shown.version) > 0)) {
    detection.current = { version: uploaded.version, path: shown?.path ?? null, source: 'copy', pending: true };
    detection.notes.push({ code: 'doubao-upload-pending', args: { version: uploaded.version } });
  }
  return detection;
}

/** What the prepared ZIP in `dir` says: `plugin.json`'s name and version, and the version its skill was rendered by. */
function readPreparedZip(dir: string): PluginFolder {
  try {
    const files = readZip(readFileSync(join(dir, DOUBAO_ZIP_NAME)), DOUBAO_LIMITS.fileBytes);
    const manifest = record(JSON.parse(files.get('plugin.json')?.().toString('utf8') ?? 'null'));
    const skill = files.get(`skills/${PLUGIN_NAME}/SKILL.md`)?.().toString('utf8') ?? null;
    return { name: text(manifest?.name), version: text(manifest?.version), runtime: generatedVersion(skill), readable: !!manifest };
  } catch {
    return { name: null, version: null, runtime: null, readable: false };
  }
}

/** Whether a Node.js (absolute path) runs dbx, asked once per context. */
const usableNodes = new WeakMap<AgentsContext, Map<string, Promise<boolean>>>();
function nodeRunsDbx(ctx: AgentsContext, node: string): Promise<boolean> {
  let known = usableNodes.get(ctx);
  if (!known) usableNodes.set(ctx, (known = new Map()));
  let answer = known.get(node);
  if (!answer) {
    answer = ctx.exec(node, ['--version'], { env: childEnv(ctx), timeoutMs: 3000 }).then((run) => {
      const version = run.code === 0 ? /v?(\d+\.\d+\.\d+)/.exec(run.stdout)?.[1] : undefined;
      return !!version && compareVersions(version, DBX_NODE_MIN) >= 0;
    });
    known.set(node, answer);
  }
  return answer;
}

/**
 * Doubao's Dev CLI as the engine runs it: `dbx` itself, else `npx -y @doubao-dev/cli@1` with the `npx` beside the
 * `node` found (on Windows, `node` running npm's `npx-cli.js`, or the `npx.cmd` there), when that Node.js runs it.
 */
async function findDbx(ctx: AgentsContext): Promise<{ file: string; args: string[] } | null> {
  const dbx = findProgram(ctx, DBX);
  if (dbx) return { file: dbx, args: [] };
  // Named, but not there: none (and no npx either). Windows reads a variable's name in any case.
  const variable = programVariable(DBX);
  const named = ctx.platform === 'win32' ? Object.keys(ctx.env).find((name) => name.toUpperCase() === variable) : variable;
  if (named && ctx.env[named]?.trim()) return null;
  const node = findProgram(ctx, 'node');
  if (!node) return null;
  const path = ctx.platform === 'win32' ? win32 : posix;
  const dir = path.dirname(node);
  let npx: { file: string; args: string[] } | null = null;
  if (ctx.platform === 'win32') {
    const script = path.join(dir, 'node_modules', 'npm', 'bin', 'npx-cli.js');
    if (ctx.exists(script)) npx = { file: node, args: [script] };
    else if (ctx.exists(path.join(dir, 'npx.cmd'))) npx = { file: path.join(dir, 'npx.cmd'), args: [] };
  } else if (ctx.exists(path.join(dir, 'npx'))) {
    npx = { file: path.join(dir, 'npx'), args: [] };
  }
  if (!npx || !(await nodeRunsDbx(ctx, node))) return null;
  return { file: npx.file, args: [...npx.args, '-y', DBX_PACKAGE] };
}

const said = (run: ExecResult): string => [run.stdout, run.stderr, run.error].filter(Boolean).join('\n');

/**
 * Hides a device code in what a step shows: the one known, every one `--complete` is given (wherever else it appears
 * too), and any 64 hex digits.
 */
const redactWith =
  (known: string | null) =>
  (shown: string): string => {
    const codes = new Set([known, ...[...shown.matchAll(/--complete\s+(\S+)/g)].map((match) => match[1])].filter((code): code is string => !!code && code !== '<device-code>'));
    let out = shown;
    for (const code of codes) out = out.split(code).join('<device-code>');
    return out.replace(/\b[0-9a-fA-F]{64}\b/g, '<device-code>');
  };
const redact = redactWith(null);

/** Signed in, as `dbx auth status` says it. */
const signedIn = (run: ExecResult): boolean => {
  const out = said(run);
  return run.code === 0 && (/已登录/.test(out) || /\b(?:signed|logged) in\b/i.test(out)) && !/未登录|\bnot (?:signed|logged) in\b/i.test(out);
};

/** What dbx prints when it is signed out. */
const SIGNED_OUT = /未登录|auth login|\bnot (?:signed|logged) in\b/i;

/** A step's failure. */
const failure = (label: AgentCode, command: string): AgentsError => new AgentsError('step_failed', { label: agentText({ code: label }), command });

/** A step that must work: its own check first (`extra`), then any exit code but 0 is `step_failed`. */
const must = (extra?: (run: ExecResult, command: string, label: AgentCode) => AgentsError | null): RunOptions => ({
  tolerate: true,
  redact,
  check: (run, command, label) => extra?.(run, command, label) ?? (run.code === 0 ? null : failure(label, command)),
});

/** The sign-in page, the code it shows and the device code that completes it, from what `auth login --begin` printed. */
function parseBegin(out: string): { url: string; code: string; deviceCode: string } | null {
  let url: URL | null = null;
  for (const match of out.matchAll(/https:\/\/[^\s"'<>，。）)]+/g)) {
    try {
      const candidate = new URL(match[0]);
      if (candidate.protocol === 'https:' && candidate.hostname === SIGN_IN_HOST) {
        url = candidate;
        break;
      }
    } catch {
      // not a link
    }
  }
  const code = /用户验证码[：:]\s*([A-Za-z0-9-]+)/.exec(out)?.[1] ?? url?.searchParams.get('user_code') ?? null;
  const deviceCode = /--complete\s+([A-Za-z0-9._~-]+)/.exec(out)?.[1] ?? null;
  if (!url || !code || !/^[A-Za-z0-9-]{4,32}$/.test(code) || !deviceCode) return null;
  return { url: url.href, code, deviceCode };
}

/** The device code saved by an earlier run, when it is not older than Doubao takes it; the file goes either way. */
function takeSavedCode(ctx: AgentsContext): string | null {
  const file = join(managedRoot(ctx), SIGN_IN_FILE);
  if (!existsSync(file)) return null;
  const saved = record(readJsonFile(file));
  rmSync(file, { force: true });
  const deviceCode = text(saved?.deviceCode);
  const at = Date.parse(text(saved?.at) ?? '');
  const age = ctx.now().getTime() - at;
  return deviceCode && Number.isFinite(at) && age >= 0 && age <= SIGN_IN_MAX_AGE_MS ? deviceCode : null;
}

/** Saves a device code for the next run (only the person can read the file). */
function saveCode(ctx: AgentsContext, deviceCode: string): void {
  const root = managedRoot(ctx);
  mkdirSync(root, { recursive: true });
  const file = join(root, SIGN_IN_FILE);
  rmSync(file, { force: true });
  writeFileSync(file, `${JSON.stringify({ deviceCode, at: ctx.now().toISOString() })}\n`, { mode: 0o600 });
  try {
    chmodSync(file, 0o600);
  } catch {
    // Windows: the file is in the person's own folder
  }
}

/** Signed in to the Doubao open platform, or stops with the page to open (`doubao_sign_in`). */
async function signIn(io: StepIo): Promise<void> {
  // Signed out exits 0; any other answer that does not say it is a failure (npx could not fetch dbx, …).
  const status = await io.run('step-dbx-auth', ['auth', 'status'], { tolerate: true, redact, check: (run, command, label) => (run.code !== 0 && !SIGNED_OUT.test(said(run)) ? failure(label, command) : null) });
  if (signedIn(status)) return;
  const saved = takeSavedCode(io.ctx);
  if (saved) {
    const hide = redactWith(saved);
    const done = await io.run('step-dbx-login-complete', ['auth', 'login', '--complete', saved], { tolerate: true, redact: hide });
    if (done.code === 0 && signedIn(await io.run('step-dbx-auth', ['auth', 'status'], { tolerate: true, redact: hide }))) return;
  }
  const begun = await io.run('step-dbx-login-begin', ['auth', 'login', '--begin'], {
    redact,
    check: (run, command, label) => (parseBegin(said(run)) ? null : failure(label, command)),
  });
  const { url, code, deviceCode } = parseBegin(said(begun))!;
  saveCode(io.ctx, deviceCode);
  throw new AgentsError('doubao_sign_in', { url, code });
}

/** The ids of the person's plugins in Doubao named Open Artifacts, as `dbx list` printed them. */
function pluginIds(out: string): string[] | null {
  let value: unknown;
  try {
    value = JSON.parse(out.slice(out.indexOf('{')));
  } catch {
    return null;
  }
  const items = record(value)?.items;
  if (!Array.isArray(items)) return null;
  const ids: string[] = [];
  for (const item of items.map(record)) {
    const id = typeof item?.id === 'number' ? String(item.id) : text(item?.id);
    if (id && /^[\w-]+$/.test(id) && item?.display_name === DISPLAY_NAME && (item.type === undefined || item.type === 'plugin')) ids.push(id);
  }
  return ids;
}

/** Copies this runtime's plugin files for Doubao (what the ZIP holds) into `dir`. */
async function copyPlugin(ctx: AgentsContext, from: string, dir: string): Promise<void> {
  for (const name of readdirSync(from).sort()) if (!JUNK.has(name)) await ctx.copyTree(join(from, name), join(dir, name));
}

/** `install` and `update`: the plugin carried here, uploaded as the person's own plugin in Doubao (see the file's comment). */
async function upload(io: StepIo): Promise<void> {
  const { ctx } = io;
  const wrappers = wrappersOf(ctx);
  const plugin = wrappers ? join(wrappers, 'doubao') : null;
  if (!plugin || !existsSync(join(plugin, 'plugin.json'))) throw new AgentsError('runtime_incomplete', { path: plugin ?? join(ctx.runtimeDir ?? 'this runtime', 'vendor', 'agent-plugins', 'doubao') });
  await io.step('step-doubao-check', async () => {
    const problems = await doubaoFolderProblems(plugin);
    if (problems.length) throw new Error(problems.join('; '));
  });
  await signIn(io);

  const listed = await io.run('step-dbx-list', ['list', '--source', 'personal', '--type', 'plugin', '--json'], must((run, command, label) => (run.code === 0 && !pluginIds(run.stdout) ? failure(label, command) : null)));
  const ids = pluginIds(listed.stdout)!;

  const root = managedRoot(ctx);
  mkdirSync(root, { recursive: true });
  const temp = mkdtempSync(join(root, '.doubao-upload-'));
  try {
    let work: string | null = null;
    for (const [n, id] of ids.entries()) {
      const pulled = join(temp, `pulled-${n}`);
      mkdirSync(pulled);
      await io.run('step-dbx-pull', ['pull', '--id', id, '--source', 'personal', '--cwd', pulled], must());
      // Another plugin of that name (not this one's files): left alone.
      if (text(record(readJsonFile(join(pulled, 'plugin.json')))?.name) === PLUGIN_NAME) {
        work = pulled;
        break;
      }
    }
    const dir = work ?? join(temp, 'new');
    await io.step('step-dbx-files', async () => {
      if (work) {
        for (const name of readdirSync(work)) if (!KEEP.has(name)) rmSync(join(work, name), { recursive: true, force: true });
      } else {
        mkdirSync(dir);
        writeFileSync(join(dir, 'project.json'), `${JSON.stringify(NEW_PROJECT, null, 2)}\n`);
      }
      await copyPlugin(ctx, plugin, dir);
    });

    const sent = await io.run(
      'step-dbx-upload',
      ['upload', '--source', 'personal', '--cwd', dir],
      must((run, command, label) => {
        // Refused by Doubao's checks (exit 1, and why), or it could not run: what it printed is the reason.
        if (run.code !== 0) {
          const detail = redact(said(run)).trim().replace(/\s*\n\s*/g, ' ');
          return new AgentsError('doubao_refused', { detail: detail.length > DETAIL_CHARS ? `…${detail.slice(-DETAIL_CHARS)}` : detail || `exit code ${run.code}` });
        }
        return uploaded(run) ? null : failure(label, command);
      }),
    );
    const resource = uploaded(sent)!;

    await io.run(
      'step-dbx-status',
      ['status', '--cwd', dir, '--json'],
      must((run, command, label) => {
        let state: Record<string, unknown> | null = null;
        try {
          state = record(JSON.parse(run.stdout.slice(run.stdout.indexOf('{'))));
        } catch {
          state = null;
        }
        const fine = state?.bound === true && state.localDirty === false && String(state.remoteVersion ?? '') === resource.version && (state.resourceId === undefined || String(state.resourceId) === resource.id);
        return fine ? null : failure(label, command);
      }),
    );
    io.record({ path: skillFolder(ctx) ?? '', resource });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

/** The id and Doubao's version of an upload, as `dbx upload` printed them. */
function uploaded(run: ExecResult): { id: string; version: string } | null {
  const match = /资源\s*ID[：:]\s*(\d+)\s*[，,]\s*版本[：:]\s*(\d+(?:\.\d+)*)/.exec(said(run));
  return match ? { id: match[1]!, version: match[2]! } : null;
}

/** A path quoted for a POSIX shell, always (the prompt's command is copied into another app's terminal). */
const quoted = (path: string): string => `"${path.replace(/(["$`\\])/g, '\\$1')}"`;

/**
 * The command the prompt asks Doubao's agent to run: this runtime's entry, with `node` (Doubao's own, in its task),
 * else the published command line.
 */
export function doubaoPromptCommand(ctx: AgentsContext): string {
  const entry = ctx.runtimeDir ? join(ctx.runtimeDir, 'scripts', 'open-artifacts.mjs') : null;
  return entry && existsSync(entry) ? `node ${quoted(entry)} agents install doubao` : 'npx -y @openartifactsai/cli@latest agents install doubao';
}

/** The guide's prompt step: the text to paste (`command`), and the command in it (`args.command`), so another language can say it. */
function promptStep(ctx: AgentsContext): AgentGuide['steps'][number] {
  const command = doubaoPromptCommand(ctx);
  return { code: 'guide-doubao-prompt', args: { command }, command: DOUBAO_PROMPT.replace('{command}', command) };
}

export const doubao: AgentDriver = {
  id: 'doubao',
  title: TITLE,
  method: 'cli',
  tool: {
    name: DBX,
    fix: `Install Node.js ${DBX_NODE_MIN} or later (its npx runs Doubao's command line, ${DBX_PACKAGE}), or name a dbx with ${programVariable(DBX)}; or follow the steps by hand: open-artifacts agents guide doubao.`,
    find: findDbx,
  },
  installUpdates: true,
  installs: 'copy',
  bundles: ['DoubaoWork.app'],
  configDir,
  wrapper: 'doubao',
  prepare: {
    manifest: 'plugin.json',
    read: readPreparedZip,
    zip: { name: DOUBAO_ZIP_NAME, write: (wrapper, out) => writeDoubaoZip(wrapper, out) },
  },
  byHand: true,
  detect,
  cli: { install: upload, update: upload },
  next: { install: ['doubao-new-task'] },
  guide: (ctx, status) => {
    const { state, path } = status.plugin;
    if (state === 'dev') return [{ code: 'guide-dev-link', args: { path: path ?? '' }, ...(path ? { path } : {}) }];
    const steps: AgentGuide['steps'] = [];
    // With dbx, and by Doubao's own agent: on macOS (where Doubao Work is looked for).
    if (ctx.platform === 'darwin') {
      if (status.app.cli && (status.actions.includes('install') || status.actions.includes('update'))) {
        const command = `open-artifacts agents install ${doubao.id}`;
        steps.push({ code: 'guide-use-install', args: { command }, command });
      }
      steps.push(promptStep(ctx));
    }
    const prepared = preparedFolder(ctx, doubao)!;
    const zip = prepared.path;
    // Installed at this version (or a newer one): nothing to upload.
    if (state !== 'current' && state !== 'newer') {
      steps.push(...prepareSteps(doubao.id, prepared), { code: state === 'outdated' ? 'guide-doubao-update' : 'guide-doubao-upload', args: { path: zip }, path: zip });
    }
    steps.push({ code: 'guide-doubao-use' }, { code: 'guide-doubao-runtime' }, { code: 'guide-doubao-comments' });
    if (state !== 'absent') steps.push({ code: 'guide-doubao-remove' });
    return steps;
  },
};
