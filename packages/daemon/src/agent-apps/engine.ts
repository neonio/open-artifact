/**
 * The `agents` engine: what each agent app has installed, and the actions on it.
 *
 * The list only reads files (no app's command line runs, nothing is written, no daemon starts): the only programs it
 * starts are the login shell that prints its PATH and `node --version`. An action checks first (offered now; a plugin
 * from elsewhere needs `replace`; a daemon running from a folder it changes needs `restartDaemon`), runs the driver's
 * steps or copies the folder, and then finds the app again: that, not the commands' exit codes, says whether it worked
 * (for a `recorded` app, whose files do not say, the commands and the ledger do). When it did not, the managed folder,
 * a copied folder and a folder a step linked or removed are put back as they were.
 */

import { mkdirSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { compareVersions } from '@openartifactsai/harness-kit';
import { agentText, type AgentAction, type AgentAppStatus, type AgentCode, type AgentGuide, type AgentMessage, type AgentPluginState, type AgentsActionResult, type AgentsBatchResult, type AgentsReport, type AgentStep } from './contract.ts';
import { isFolder, type AgentsContext, type ExecResult } from './context.ts';
import { folderInUse } from './daemon-use.ts';
import { AgentsError } from './errors.ts';
import type { AgentDriver, Detection, FoundPlugin, StepIo } from './driver.ts';
import type { AgentPluginSource } from './contract.ts';
import { INSTALL_MARK } from './drivers/copy.ts';
import { managedRoot, preparedFolder, type PreparedFolder } from './drivers/shared.ts';
import { assemblePlugin, readText, removeFolder, replaceFolder, wrappersOf, type FolderSwap } from './files.ts';
import { readLedger, updateLedger, type LedgerApp } from './ledger.ts';
import { childEnv, commandLine, findBundle, findProgram, probeNode } from './programs.ts';
import { AGENT_DRIVERS, driverOf } from './registry.ts';
import { skillsReport } from './skills.ts';

export { AgentsError };

/** How long an app's command may take, ms. */
const STEP_TIMEOUT_MS = 180_000;
/** How much of a command's output a step keeps. */
const TAIL_CHARS = 2000;

/** The actions that put the plugin carried here in place. */
const INSTALLING: readonly AgentAction[] = ['install', 'update', 'repair', 'migrate'];
/** The actions that need the plugin files this runtime carries (`vendor/agent-plugins/`). */
const NEEDS_PAYLOAD: readonly AgentAction[] = [...INSTALLING, 'prepare'];

/** An app as found now: what is reported, and what the engine needs to act on it. */
export interface Inspection {
  driver: AgentDriver;
  status: AgentAppStatus;
  detection: Detection;
  /** Its command line (absolute), when found. */
  cli: string | null;
  /** The words every run of that command line starts with (`npx` running Doubao's: `-y @doubao-dev/cli@1`). */
  cliArgs: string[];
  /** The folders an action on it may change (the daemon must not run from one). */
  folders: string[];
  /** The plugin folder `prepare` makes for it (a `guide` app that is given one), as found now; else `null`. */
  prepared: PreparedFolder | null;
  /** Why the command line found cannot be used (`AgentDriver.programIssue`), when it cannot. */
  issue: AgentMessage | null;
}

/** The tail of a program's output (or why it did not run). */
function tailOf(run: ExecResult, hide: (text: string) => string = (text) => text): string {
  // Hidden whole, before it is cut: a secret is found by what is around it.
  const all = hide([run.stdout, run.stderr, run.error].filter(Boolean).join('\n')).trim();
  return all.length > TAIL_CHARS ? all.slice(-TAIL_CHARS) : all;
}

/** The plugin's state from what was found. */
function stateOf(ctx: AgentsContext, current: FoundPlugin | null, legacy: FoundPlugin | null): AgentPluginState {
  if (current && !current.foreign) {
    if (current.dev) return 'dev';
    if (current.problem || !current.version) return 'broken';
    const order = compareVersions(current.version, ctx.version);
    return order === 0 ? 'current' : order < 0 ? 'outdated' : 'newer';
  }
  if (legacy && !legacy.leftover) return legacy.dev ? 'dev' : 'legacy';
  return 'absent';
}

/** Whether there is something under the old name to remove (an install, a registration, a dangling entry). */
const hasLegacy = (legacy: FoundPlugin | null): boolean => !!legacy && !legacy.dev && !legacy.foreign;

/** Whether a `cli` app's steps can do `action` (Doubao's command line cannot remove a plugin, so it is not offered). */
function canDo(driver: AgentDriver, action: AgentAction): boolean {
  const steps = driver.cli;
  if (driver.method !== 'cli' || !steps) return true;
  switch (action) {
    case 'uninstall':
      return !!steps.uninstall;
    case 'repair':
      return !!steps.repair || !!steps.uninstall;
    case 'remove-legacy':
      return !!steps.removeLegacy;
    default:
      return true;
  }
}

/** The actions offered for a state (before what the app and this runtime allow). */
function actionsFor(state: AgentPluginState, legacy: FoundPlugin | null): AgentAction[] {
  const actions: AgentAction[] = (
    {
      absent: ['install'],
      current: ['uninstall', 'repair'],
      outdated: ['update', 'uninstall', 'repair'],
      newer: ['uninstall'],
      legacy: ['migrate', 'remove-legacy'],
      broken: ['repair', 'uninstall'],
      dev: [],
    } satisfies Record<AgentPluginState, AgentAction[]>
  )[state];
  if (state !== 'legacy' && state !== 'dev' && hasLegacy(legacy)) actions.push('remove-legacy');
  return actions;
}

/** Where an install of the engine's comes from, as detection reports it. */
const installSource = (driver: AgentDriver): AgentPluginSource => driver.installs ?? 'managed';

/** Whether a plugin found is one the engine did not install (from another folder, package or repository). */
const fromElsewhere = (driver: AgentDriver, found: FoundPlugin | null): found is FoundPlugin => !!found && !found.dev && !found.foreign && found.source !== installSource(driver);

/**
 * Where the app is: its command line, its `.app`, its configuration folder. A command line that is not the app's own
 * (`tool`: Doubao's) is looked for only once the app is found, and does not find it.
 */
async function locate(ctx: AgentsContext, driver: AgentDriver): Promise<{ app: AgentAppStatus['app']; cli: string | null; cliArgs: string[] }> {
  const cli = driver.program ? findProgram(ctx, driver.program, driver.programPlaces?.(ctx) ?? [], { placesOnly: !!driver.programInPlacesOnly, placesFirst: !!driver.programPlacesFirst }) : null;
  const bundle = driver.bundles ? findBundle(ctx, driver.bundles) : null;
  const configDir = driver.configDir(ctx);
  const config = !!configDir && isFolder(configDir);
  const by = cli ? 'cli' : bundle ? 'bundle' : config ? 'config' : null;
  const tool = !cli && by && driver.tool ? await driver.tool.find(ctx) : null;
  return { app: { found: !!by, by, cli: cli ?? tool?.file ?? null, bundle }, cli: cli ?? tool?.file ?? null, cliArgs: tool?.args ?? [] };
}

/** The folders an action on the app changes. */
function foldersOf(ctx: AgentsContext, driver: AgentDriver, detection: Detection): string[] {
  if (driver.method === 'guide') return driver.prepare && driver.wrapper ? [join(managedRoot(ctx), driver.wrapper)] : [];
  const folders = [...detection.folders];
  for (const found of [detection.current, detection.legacy]) if (found?.path && !found.dev) folders.push(found.path);
  if (driver.wrapper) folders.push(join(managedRoot(ctx), driver.wrapper));
  if (driver.copy) folders.push(driver.copy.target(ctx), driver.copy.legacyTarget(ctx));
  return [...new Set(folders)];
}

/** The app's title: its harness profile's, else the driver's. */
function titleOf(ctx: AgentsContext, driver: AgentDriver, profiles: ReturnType<AgentsContext['profiles']> | null): string {
  return profiles?.find((profile) => profile.name === driver.id)?.title || driver.title;
}

/** The runtime folder's plugin files, when the app needs them and they are missing (`null`: there, or not needed). */
function missingPayload(ctx: AgentsContext, driver: AgentDriver): string | null {
  if (!driver.wrapper || (driver.method === 'guide' && !driver.prepare)) return null;
  const wrappers = wrappersOf(ctx);
  if (wrappers && isFolder(join(wrappers, driver.wrapper))) return null;
  return wrappers ? join(wrappers, driver.wrapper) : ctx.runtimeDir ? join(ctx.runtimeDir, 'vendor', 'agent-plugins') : 'no runtime folder';
}

/** Finds an app and its plugin (`thorough`: also read the daemon's process, which only an action does). */
export async function inspect(ctx: AgentsContext, driver: AgentDriver, options: { thorough?: boolean; profiles?: ReturnType<AgentsContext['profiles']> | null } = {}): Promise<Inspection> {
  const title = titleOf(ctx, driver, options.profiles ?? null);
  const { app, cli, cliArgs } = await locate(ctx, driver);
  const detection = driver.detect(ctx);
  const { current, legacy } = detection;
  const state = stateOf(ctx, current, legacy);
  const shown = current && !current.foreign ? current : state === 'legacy' || state === 'dev' ? legacy : null;
  const notes: AgentMessage[] = [];

  if (current?.foreign) notes.push({ code: 'foreign-folder', args: { path: current.foreign.path, name: current.foreign.name } });
  if (shown?.dev && shown.path) notes.push({ code: 'dev-link', args: { path: shown.path } });
  if (current && !current.foreign && current.problem) notes.push(current.problem);
  if (current?.disabled) notes.push({ code: 'disabled' });
  if (state === 'newer' && current?.version) notes.push({ code: 'newer-than-here', args: { version: current.version, here: ctx.version } });
  // A `guide` app's plugin is never installed here, so nothing here replaces it.
  if (fromElsewhere(driver, current) && driver.method !== 'guide') {
    notes.push({ code: 'replaces-other-source', args: { path: current.path ?? '', source: current.source } });
  } else if (detection.conflict && driver.method !== 'guide') {
    notes.push({ code: 'replaces-other-source', args: { path: detection.conflict.path, source: detection.conflict.source } });
  }
  if (legacy && !legacy.dev) {
    if (legacy.leftover) notes.push({ code: 'legacy-leftover', args: { what: legacy.leftover.what, path: legacy.leftover.path } });
    else if (legacy.dangling) notes.push({ code: 'legacy-dangling' });
    else if (current && !current.foreign) notes.push({ code: 'legacy-also-installed', args: { version: legacy.version ?? '?' } });
  }
  // What cannot be read from an app's files is only worth saying for an app that is here.
  notes.push(...detection.notes.filter((note) => note.code !== 'detection-unknown' || app.found));

  const folders = foldersOf(ctx, driver, detection);
  const inUse = folders.length ? await folderInUse(ctx, folders, options.thorough ?? false) : null;
  if (inUse) notes.push({ code: 'daemon-in-use', args: { path: inUse } });

  let actions: AgentAction[];
  let issue: AgentMessage | null = null;
  const payload = missingPayload(ctx, driver);
  const prepared = preparedFolder(ctx, driver);
  // What `prepare` makes is not there at the version carried here. A folder is offered only while the app has no plugin
  // (`installed`); a ZIP whatever the plugin's state: it is only something to upload, never what the app runs.
  const preparable = (installed: boolean): boolean => !!prepared && app.found && (!!prepared.zip || !installed) && prepared.state !== 'current' && prepared.state !== 'newer';
  if (driver.method === 'guide') {
    actions = ['guide'];
    notes.push({ code: 'guide-only' });
    // Unless the app has the plugin at that version or a newer one already (or a link to a folder elsewhere, which does
    // not use it).
    if (preparable(state === 'current' || state === 'newer' || state === 'dev')) {
      if (payload) notes.push({ code: 'runtime-incomplete', args: { path: payload } });
      else actions.push('prepare');
    }
  } else if (!app.found) {
    actions = [];
    // Not looked for on this system: the note before says so.
    if (!detection.notes.some((note) => note.code === 'detection-other-system')) notes.push({ code: 'app-not-found', args: { title } });
  } else if (driver.method === 'cli' && !cli) {
    actions = [];
    notes.push({ code: 'cli-not-found', args: { program: driver.program ?? driver.tool?.name ?? driver.id } });
  } else if (driver.method === 'cli' && cli && (issue = (await driver.programIssue?.(ctx, cli)) ?? null)) {
    actions = [];
    notes.push(issue);
  } else if (current?.foreign) {
    actions = [];
  } else {
    actions = actionsFor(state, legacy).filter((action) => canDo(driver, action));
    if (driver.installUpdates && state === 'broken' && !actions.includes('install')) actions.unshift('install');
    if (payload) {
      actions = actions.filter((action) => !NEEDS_PAYLOAD.includes(action));
      notes.push({ code: 'runtime-incomplete', args: { path: payload } });
    }
  }
  if (driver.byHand) {
    // The steps by hand come after what the engine does; their folder only while nothing is installed (a ZIP: whenever).
    actions.push('guide');
    if (!payload && preparable(state === 'current' || state === 'outdated' || state === 'newer' || state === 'dev')) actions.push('prepare');
    // An upload the app has not taken in yet may be sent again (it may have been removed in the app since): not the main action.
    if (driver.installUpdates && current?.pending && state === 'current' && app.found && cli && !payload && !actions.includes('install')) actions.push('install');
  }

  const status: AgentAppStatus = {
    id: driver.id,
    title,
    method: driver.method,
    app,
    plugin: {
      state,
      version: shown?.version ?? null,
      path: shown?.path ?? null,
      source: shown?.source ?? null,
      legacy: legacy && !legacy.leftover && shown !== legacy ? { version: legacy.version, path: legacy.path } : null,
    },
    actions,
    notes,
    ...(prepared ? { prepared: { path: prepared.path, state: prepared.state, version: prepared.version, ...(prepared.zip ? { zip: true as const } : {}) } } : {}),
  };
  return { driver, status, detection, cli, cliArgs, folders, prepared, issue };
}

/** `agents list`: every app, `node`, and the skill copies. */
export async function listAgents(ctx: AgentsContext): Promise<AgentsReport> {
  let profiles: ReturnType<AgentsContext['profiles']> | null = null;
  try {
    profiles = ctx.profiles();
  } catch {
    profiles = null;
  }
  const apps: AgentAppStatus[] = [];
  for (const driver of AGENT_DRIVERS) apps.push((await inspect(ctx, driver, { profiles })).status);
  const node = await probeNode(ctx);
  const skills = skillsReport(ctx, profiles);
  return { version: ctx.version, node, apps, skills: skills.skills, skillTargets: skills.skillTargets, skillUpdates: skills.skillUpdates, mcp: skills.mcp };
}

/** `agents guide <app>`: the steps to do it by hand. */
export async function guideFor(ctx: AgentsContext, id: string): Promise<AgentGuide> {
  const driver = driverOf(id);
  if (!driver) throw new AgentsError('unknown_app', { app: id }, `The apps: ${AGENT_DRIVERS.map((d) => d.id).join(', ')}.`);
  const { status } = await inspect(ctx, driver, { profiles: safeProfiles(ctx) });
  return { steps: driver.guide(ctx, status) };
}

function safeProfiles(ctx: AgentsContext): ReturnType<AgentsContext['profiles']> | null {
  try {
    return ctx.profiles();
  } catch {
    return null;
  }
}

/** What the person agreed to. */
export interface ActionOptions {
  /** Replace an install from elsewhere (`--replace`). */
  replace?: boolean;
  /** Stop the daemon when it runs from a folder the action changes, and start it again after (`--restart-daemon`). */
  restartDaemon?: boolean;
  /** The fingerprint the person approved for an app that asks for one (`--approve`, Orca). */
  approve?: string;
}

/** Why an action that is not offered is not. */
function refusal(inspection: Inspection, action: AgentAction): AgentsError {
  const { status, detection, driver } = inspection;
  const current = detection.current;
  const incomplete = status.notes.find((note) => note.code === 'runtime-incomplete');
  if (action === 'prepare' && !incomplete && inspection.prepared && status.app.found) {
    return new AgentsError('not_available', { action, title: status.title, state: `the folder is ${inspection.prepared.state}` }, 'It is there at the version this Open Artifacts carries.');
  }
  if (inspection.issue) return new AgentsError('not_available', { action, title: status.title, state: status.plugin.state }, agentText(inspection.issue));
  if (current?.foreign) return new AgentsError('foreign_folder', { path: current.foreign.path }, 'Move that folder away first, then run it again.');
  if (status.plugin.state === 'dev' && status.plugin.path) return new AgentsError('dev_install', { path: status.plugin.path }, 'Update it where it points (rebuild the checkout), or remove the link yourself.');
  if (driver.method === 'cli' && !inspection.cli && status.app.found) {
    if (driver.tool) return new AgentsError('cli_not_found', { program: driver.tool.name }, driver.tool.fix);
    return new AgentsError('cli_not_found', { program: driver.program ?? driver.id }, `Install ${status.title}'s command line, or name it with OPEN_ARTIFACTS_${(driver.program ?? driver.id).toUpperCase()}_BIN.`);
  }
  if (incomplete && NEEDS_PAYLOAD.includes(action)) return new AgentsError('runtime_incomplete', { path: incomplete.args?.path ?? '' }, 'Rebuild the skill (node scripts/build-skill.mjs) or reinstall Open Artifacts.');
  const fix = status.actions.length ? `Offered now: ${status.actions.join(', ')}.` : 'Nothing can be done to it here now.';
  return new AgentsError('not_available', { action, title: status.title, state: status.plugin.state }, fix);
}

/** An install from somewhere other than the managed folder, which an install would replace. */
function otherSource(inspection: Inspection): string | null {
  const { current, conflict } = inspection.detection;
  if (fromElsewhere(inspection.driver, current)) return current.path ?? current.source;
  if (conflict) return conflict.path || conflict.source;
  return null;
}

/** Whether the app now shows what `action` was to do. */
function verified(action: AgentAction, after: Inspection): boolean {
  const { state, source } = after.status.plugin;
  switch (action) {
    case 'install':
    case 'update':
    case 'repair':
    case 'migrate':
      return state === 'current' && source === installSource(after.driver);
    case 'uninstall':
      return !after.detection.current;
    case 'remove-legacy':
      return !hasLegacy(after.detection.legacy);
    case 'prepare':
      return after.prepared?.state === 'current';
    default:
      return false;
  }
}

/** What is left under the old name, as `legacy-left`. */
function legacyLeft(after: Inspection): AgentMessage | null {
  const legacy = after.detection.legacy;
  if (!hasLegacy(legacy)) return null;
  return { code: 'legacy-left', args: legacy!.leftover ? { what: legacy!.leftover.what, path: legacy!.leftover.path } : { what: `open-artifact ${legacy!.version ?? ''}`.trim(), path: legacy!.path ?? '' } };
}

/** A file put in place, which can be put back. */
function replaceFile(target: string, content: string): FolderSwap {
  const before = readText(target);
  let settled = false;
  if (before !== content) {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return {
    target,
    commit() {
      settled = true;
    },
    rollback() {
      if (settled || before === content) return;
      settled = true;
      if (before === null) rmSync(target, { force: true });
      else writeFileSync(target, before);
    },
  };
}

/** Removes `root/file` and the folders it leaves empty (never `root`). */
function removeFile(root: string, file: string): void {
  rmSync(join(root, file), { force: true });
  for (let dir = dirname(join(root, file)); dir !== root && dir.startsWith(root); dir = dirname(dir)) {
    try {
      rmdirSync(dir);
    } catch {
      break;
    }
  }
}

/** `agents <action> <app>`. Never throws for an app's failure: the result says it (`ok`, `error`). */
export async function runAgentAction(ctx: AgentsContext, id: string, action: AgentAction, options: ActionOptions = {}): Promise<AgentsActionResult> {
  const steps: AgentStep[] = [];
  const driver = driverOf(id);
  if (!driver) return failed(null, steps, new AgentsError('unknown_app', { app: id }, `The apps: ${AGENT_DRIVERS.map((d) => d.id).join(', ')}.`));
  const profiles = safeProfiles(ctx);
  const before = await inspect(ctx, driver, { thorough: true, profiles });
  // One command installs or updates an app whose install brings an older plugin up to date.
  if (action === 'install' && driver.installUpdates && !before.status.actions.includes('install') && before.status.actions.includes('update')) action = 'update';
  if (action === 'guide' || !before.status.actions.includes(action)) return failed(before.status, steps, refusal(before, action));

  const elsewhere = INSTALLING.includes(action) ? otherSource(before) : null;
  if (elsewhere && !options.replace) {
    return failed(before.status, steps, new AgentsError('needs_replace', { path: elsewhere }, `open-artifacts agents ${action} ${id} --replace`));
  }
  const inUse = await folderInUse(ctx, before.folders, true);
  if (inUse && !options.restartDaemon) {
    return failed(before.status, steps, new AgentsError('daemon_in_use', { path: inUse }, `open-artifacts agents ${action} ${id} --restart-daemon`));
  }

  const swaps: FolderSwap[] = [];
  const said: AgentMessage[] = [];
  /** What the steps said the ledger keeps of the install (`StepIo.record`). */
  const kept: { entry: Pick<LedgerApp, 'path'> & Partial<Pick<LedgerApp, 'resource'>> | null } = { entry: null };
  let stopped = false;
  let error: AgentsError | null = null;
  try {
    if (inUse && ctx.daemon.state()) {
      await fileStep(steps, 'step-daemon-stop', () => ctx.daemon.stop());
      stopped = true;
    }
    if (action === 'prepare' || driver.method === 'guide') await prepareManaged(ctx, driver, steps, swaps);
    else if (driver.method === 'cli') await runCli(ctx, before, action, options, steps, swaps, said, kept);
    else await runCopy(ctx, before, action, steps, swaps);
  } catch (thrown) {
    error = thrown instanceof AgentsError ? thrown : new AgentsError('step_failed', { label: 'the action', command: (thrown as Error)?.message ?? String(thrown) });
  }

  // An app whose files do not say (or say it only later): its commands did, and the ledger is what finding it again reads.
  const unrecord = !error && (driver.recorded || kept.entry) && (INSTALLING.includes(action) || action === 'uninstall') ? recordInstall(ctx, driver, action, kept.entry) : null;
  let after = await inspect(ctx, driver, { profiles });
  const ok = !error && verified(action, after);
  if (!ok) {
    for (const swap of swaps.reverse()) {
      try {
        swap.rollback();
      } catch {
        // put back what can be
      }
    }
    unrecord?.();
    if (!error) error = new AgentsError('verify_failed', {}, 'See the steps; run `open-artifacts agents list` to see the app as it is now.');
  } else {
    for (const swap of swaps) swap.commit();
    // The managed folder of an app whose plugin is gone goes too.
    if (action === 'uninstall' && driver.method === 'cli' && driver.wrapper) {
      removeFolder(ctx, join(managedRoot(ctx), driver.wrapper)).commit();
      for (const file of driver.marketplaceFiles ?? []) removeFile(managedRoot(ctx), file);
    }
    updateLedger(ctx, (ledger) => {
      if (action === 'uninstall') delete ledger.apps[driver.id];
      else if (action === 'prepare') {
        // A folder for the steps by hand: it does not take the place of an install's record.
        const had = ledger.apps[driver.id];
        if (!had || had.method === 'guide') ledger.apps[driver.id] = { version: ctx.version, method: 'guide', path: after.prepared?.path ?? '', at: ctx.now().toISOString() };
      } else if (INSTALLING.includes(action)) {
        const resource = kept.entry?.resource;
        ledger.apps[driver.id] = { version: ctx.version, method: driver.method, path: after.status.plugin.path ?? kept.entry?.path ?? '', at: ctx.now().toISOString(), ...(resource ? { resource } : {}) };
      }
    });
  }
  if (stopped) {
    await fileStep(steps, 'step-daemon-ensure', () => ctx.daemon.ensure()).catch(() => undefined);
    after = await inspect(ctx, driver, { profiles });
  }

  const next: AgentMessage[] = [];
  if (ok && action === 'prepare' && after.prepared) {
    next.push({ code: after.prepared.zip ? 'prepared-zip-follow-guide' : 'prepared-follow-guide', args: { path: after.prepared.path, command: `open-artifacts agents guide ${id}` } });
  } else if (ok) {
    const key: AgentAction = INSTALLING.includes(action) ? 'install' : action;
    for (const code of driver.next?.[key] ?? []) next.push({ code });
    for (const message of said) if (!next.some((n) => JSON.stringify(n) === JSON.stringify(message))) next.push(message);
  }
  if (action === 'migrate' || action === 'remove-legacy') {
    const left = legacyLeft(after);
    if (left) next.push(left);
  }
  if (stopped) next.push({ code: 'daemon-restarted' });
  return { ok, app: after.status, steps, next, ...(error ? { error: { code: error.agentCode, message: error.message } } : {}) };
}

/**
 * Writes a `recorded` app's ledger record as `action` leaves it (an install's managed folder, or none), and returns what
 * puts the record before it back.
 */
function recordInstall(ctx: AgentsContext, driver: AgentDriver, action: AgentAction, entry: Pick<LedgerApp, 'path'> & Partial<Pick<LedgerApp, 'resource'>> | null): () => void {
  const had = readLedger(ctx).apps[driver.id];
  updateLedger(ctx, (ledger) => {
    if (action === 'uninstall') delete ledger.apps[driver.id];
    else {
      const path = entry?.path ?? join(managedRoot(ctx), driver.wrapper ?? driver.id);
      ledger.apps[driver.id] = { version: ctx.version, method: driver.method, path, at: ctx.now().toISOString(), ...(entry?.resource ? { resource: entry.resource } : {}) };
    }
  });
  return () =>
    updateLedger(ctx, (ledger) => {
      if (had) ledger.apps[driver.id] = had;
      else delete ledger.apps[driver.id];
    });
}

/** A failed result before anything ran. */
function failed(app: AgentAppStatus | null, steps: AgentStep[], error: AgentsError): AgentsActionResult {
  return { ok: false, app, steps, next: [], error: { code: error.agentCode, message: error.fix ? `${error.message} ${error.fix}` : error.message } };
}

/** Runs one of the engine's own operations as a step (its error stops the action). */
async function fileStep<T>(steps: AgentStep[], label: AgentCode, work: () => Promise<T> | T, failure: AgentCode = 'step_failed'): Promise<T> {
  try {
    const value = await work();
    steps.push({ label, command: null, code: 0, tail: '' });
    return value;
  } catch (thrown) {
    const message = (thrown as Error)?.message ?? String(thrown);
    steps.push({ label, command: null, code: null, tail: message.slice(-TAIL_CHARS) });
    throw failure === 'copy_failed' ? new AgentsError('copy_failed', {}, message) : new AgentsError('step_failed', { label: agentText({ code: label }), command: message });
  }
}

/**
 * Assembles the app's plugin in the managed folder (or, for an app given a ZIP, writes the folder with only that ZIP,
 * from the wrapper as it is), and writes its marketplace files.
 */
async function prepareManaged(ctx: AgentsContext, driver: AgentDriver, steps: AgentStep[], swaps: FolderSwap[]): Promise<void> {
  const wrapper = driver.wrapper!;
  const root = managedRoot(ctx);
  const zip = driver.prepare?.zip;
  if (zip) {
    const write = async (dest: string): Promise<void> => {
      mkdirSync(dest, { recursive: true });
      await zip.write(join(wrappersOf(ctx)!, wrapper), join(dest, zip.name));
    };
    swaps.push(await fileStep(steps, 'step-zip', () => replaceFolder(ctx, join(root, wrapper), write)));
  } else {
    swaps.push(await fileStep(steps, 'step-assemble', () => replaceFolder(ctx, join(root, wrapper), (dest) => assemblePlugin(ctx, wrapper, dest, driver.skillAt)), 'copy_failed'));
  }
  for (const file of driver.marketplaceFiles ?? []) {
    const from = join(wrappersOf(ctx)!, 'marketplace', file);
    swaps.push(
      await fileStep(steps, 'step-marketplace-file', () => {
        const content = readText(from);
        if (content === null) throw new Error(`${from} is missing`);
        return replaceFile(join(root, file), content);
      }),
    );
  }
}

/** A `cli` app's action. */
async function runCli(
  ctx: AgentsContext,
  before: Inspection,
  action: AgentAction,
  options: ActionOptions,
  steps: AgentStep[],
  swaps: FolderSwap[],
  said: AgentMessage[],
  kept: { entry: Pick<LedgerApp, 'path'> & Partial<Pick<LedgerApp, 'resource'>> | null },
): Promise<void> {
  const { driver } = before;
  const cli = before.cli!;
  const steps_ = driver.cli!;
  // The app's command line runs with the variables it needs (`programEnv`); another program with this process's.
  const appEnv = driver.programEnv?.(ctx) ?? {};
  const execWith =
    (extra: Record<string, string>): StepIo['runProgram'] =>
    async (label, file, args, runOptions = {}) => {
      const hide = runOptions.redact ?? ((text: string) => text);
      const command = hide(commandLine(file, args, ctx.platform, extra));
      const run = await ctx.exec(file, args, { env: { ...childEnv(ctx), ...extra }, timeoutMs: STEP_TIMEOUT_MS });
      steps.push({ label, command, code: run.code, tail: hide(tailOf(run, hide)) });
      const own = runOptions.check?.(run, command, label);
      if (own) throw own;
      if (run.code !== 0 && !runOptions.tolerate) throw new AgentsError('step_failed', { label: agentText({ code: label }), command });
      return run;
    };
  const exec = execWith({});
  const execApp = execWith(appEnv);
  const io: StepIo = {
    ctx,
    cli,
    managed: managedRoot(ctx),
    plugin: join(managedRoot(ctx), driver.wrapper ?? driver.id),
    replace: !!options.replace,
    before: before.detection,
    action,
    approve: options.approve ?? null,
    run: (label, args, runOptions) => execApp(label, cli, [...before.cliArgs, ...args], runOptions),
    next: (message) => void said.push(message),
    runProgram: exec,
    step: (label, work) => fileStep(steps, label, work),
    record: (entry) => void (kept.entry = { ...entry }),
    async swap(label, work) {
      swaps.push(label ? await fileStep(steps, label, work) : await work());
    },
  };
  // An app that fetches its plugin itself (npm, a repository) has no folder assembled here, and neither has one given a
  // ZIP to upload (its steps upload the plugin carried here themselves).
  const ready = async (): Promise<void> => {
    if (driver.wrapper && !driver.prepare?.zip) await prepareManaged(ctx, driver, steps, swaps);
  };
  const unavailable = (): AgentsError => new AgentsError('not_available', { action, title: before.status.title, state: before.status.plugin.state });
  switch (action) {
    case 'install':
      await ready();
      return steps_.install(io);
    case 'update':
      await ready();
      return steps_.update(io);
    case 'repair':
      await ready();
      if (steps_.repair) return steps_.repair(io);
      if (!steps_.uninstall) throw unavailable();
      await steps_.uninstall(io);
      return steps_.install(io);
    case 'migrate':
      await ready();
      if (steps_.migrate) return steps_.migrate(io);
      // Best effort: what stays under the old name does not stop the new one.
      await steps_.removeLegacy?.(io).catch(() => undefined);
      return steps_.install(io);
    case 'uninstall':
      if (!steps_.uninstall) throw unavailable();
      return steps_.uninstall(io);
    case 'remove-legacy':
      if (!steps_.removeLegacy) throw unavailable();
      return steps_.removeLegacy(io);
    default:
      throw unavailable();
  }
}

/** A `copy` app's action: the folder in its plugin folder, put in place or taken away by the engine itself. */
async function runCopy(ctx: AgentsContext, before: Inspection, action: AgentAction, steps: AgentStep[], swaps: FolderSwap[]): Promise<void> {
  const { driver, detection } = before;
  const copy = driver.copy!;
  const target = copy.target(ctx);
  const legacyTarget = copy.legacyTarget(ctx);
  // Where the new folder is built and the old one set aside: beside it, unless the app would load them there.
  const aside = copy.aside ? { aside: copy.aside(ctx) } : {};
  const place = async (): Promise<void> => {
    swaps.push(
      await fileStep(
        steps,
        'step-swap',
        () =>
          replaceFolder(
            ctx,
            target,
            async (dest) => {
              await assemblePlugin(ctx, driver.wrapper!, dest, driver.skillAt);
              writeFileSync(join(dest, INSTALL_MARK), `${JSON.stringify({ by: 'open-artifacts agents', version: ctx.version, at: ctx.now().toISOString() }, null, 2)}\n`);
            },
            aside,
          ),
        'copy_failed',
      ),
    );
  };
  const removeLegacy = async (): Promise<void> => {
    if (!hasLegacy(detection.legacy)) return;
    swaps.push(await fileStep(steps, 'step-remove-legacy-folder', () => removeFolder(ctx, legacyTarget, aside)));
  };
  switch (action) {
    case 'install':
    case 'update':
    case 'repair':
      return place();
    case 'migrate':
      await place();
      return removeLegacy().catch(() => undefined);
    case 'uninstall':
      swaps.push(await fileStep(steps, 'step-remove-folder', () => removeFolder(ctx, target, aside)));
      return;
    case 'remove-legacy':
      return removeLegacy();
    default:
      throw new AgentsError('not_available', { action, title: before.status.title, state: before.status.plugin.state });
  }
}

/** `agents update --all`: every app whose plugin is older than this one (never a migration, never a replacement). */
export async function updateAllAgents(ctx: AgentsContext, options: Pick<ActionOptions, 'restartDaemon'> = {}): Promise<AgentsBatchResult> {
  const report = await listAgents(ctx);
  const results: AgentsActionResult[] = [];
  for (const app of report.apps) {
    if (app.method === 'guide' || app.plugin.state !== 'outdated' || !app.actions.includes('update')) continue;
    results.push(await runAgentAction(ctx, app.id, 'update', { replace: false, restartDaemon: !!options.restartDaemon }));
  }
  return { ok: results.every((result) => result.ok), results };
}
