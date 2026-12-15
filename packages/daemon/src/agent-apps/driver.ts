/**
 * What an app's driver is: everything the engine knows about one agent app, in one file per app (`drivers/`). The
 * engine (`engine.ts`) finds the app, asks the driver what is installed, works out the state and the actions, and runs
 * the driver's steps; the driver never decides whether an action worked: the engine detects again.
 *
 * Detection only reads files: never the app's command line (the list must be quick and change nothing). The steps run
 * the app's own command line (method `cli`), and may link or remove a folder through the engine (so a failure puts it
 * back); the engine itself copies a folder into the app's plugin folder (method `copy`); a `guide` app only gets its
 * steps. An app that installs its plugin from npm or a repository says so (`installs`), so that such an install is the
 * engine's own; one whose files never say whether the plugin is there is `recorded`: the ledger says what the engine
 * installed.
 */

import type { AgentAction, AgentAppStatus, AgentCode, AgentGuide, AgentMessage, AgentMethod, AgentPluginSource } from './contract.ts';
import type { AgentsContext, ExecResult } from './context.ts';
import type { AgentsError } from './errors.ts';
import type { FolderSwap, PluginFolder } from './files.ts';
import type { LedgerApp } from './ledger.ts';

/** One install of the plugin, as the app's files show it. */
export interface FoundPlugin {
  version: string | null;
  /** The folder the app runs it from (or, for a registration whose plugin is gone, where it pointed). */
  path: string | null;
  source: AgentPluginSource;
  /** A link to a folder elsewhere (a symbolic link, a `link:` dependency): never changed. */
  dev?: boolean;
  /** Why it is broken, when it is. */
  problem?: AgentMessage;
  /** Installed but turned off in the app. */
  disabled?: boolean;
  /** Only a registration is left (a marketplace with no plugin): `what` it is and where it points. */
  leftover?: { what: string; path: string };
  /** Enabled in the app, but its folder or its plugin there is gone. */
  dangling?: boolean;
  /** The folder holds another plugin (its manifest names it): never changed. */
  foreign?: { path: string; name: string };
  /**
   * Only the ledger says it: an upload the app takes in later (Doubao Work, when a task starts). An install may run
   * again (the person may have removed it in the app since).
   */
  pending?: boolean;
}

/** What a driver found. */
export interface Detection {
  /** The plugin under its name, `open-artifacts`. */
  current: FoundPlugin | null;
  /** The plugin under its name before 0.23, `open-artifact`. */
  legacy: FoundPlugin | null;
  /** A registration of the name that points at a folder other than the managed one (an install replaces it). */
  conflict: { path: string; source: AgentPluginSource } | null;
  /** More folders the app may run the plugin from (its caches): the daemon may run from one. */
  folders: string[];
  notes: AgentMessage[];
}

/** An empty detection. */
export const nothingFound = (): Detection => ({ current: null, legacy: null, conflict: null, folders: [], notes: [] });

/** How a step's command is judged. */
export interface RunOptions {
  tolerate?: boolean;
  /**
   * An error of the driver's own for what the command (`command`, as one line; `label`, the step) printed (signed out,
   * not running, …), or `null`.
   */
  check?(run: ExecResult, command: string, label: AgentCode): AgentsError | null;
  /**
   * Takes what must never be shown out of the command line and what it printed, before either is kept in the step or
   * an error (a secret it was given or printed: Doubao's device code).
   */
  redact?(text: string): string;
}

/** What a step of a `cli` driver is given. */
export interface StepIo {
  ctx: AgentsContext;
  /** The app's command line (absolute). */
  cli: string;
  /** `<home>/agent-plugins`: the marketplace folder the app is pointed at. */
  managed: string;
  /** `<home>/agent-plugins/<wrapper>`: the plugin folder there. */
  plugin: string;
  /** The person agreed to replace an install from elsewhere (`--replace`). */
  replace: boolean;
  /** What was found before the action. */
  before: Detection;
  /** The action that runs (`install` also for the install of a repair or a migration). */
  action: AgentAction;
  /** The fingerprint the person approved (`--approve`), for an app that asks for one (Orca); else `null`. */
  approve: string | null;
  /**
   * Runs the app's command line with `args`, recorded as a step labelled `label`. `check` may say what went wrong from
   * what the app printed (its error stops the action). Then, unless `tolerate`, an exit code other than 0 stops the
   * action (`step_failed`); a tolerated one goes on, and detection decides.
   */
  run(label: AgentCode, args: string[], options?: RunOptions): Promise<ExecResult>;
  /** Adds a next step of the driver's own (one with arguments), said after `next`'s when the action works. */
  next(message: AgentMessage): void;
  /** Runs another program (absolute path) the same way (`node`, to render a skill). */
  runProgram(label: AgentCode, file: string, args: string[], options?: RunOptions): Promise<ExecResult>;
  /** Does `work` as a step labelled `label` of the engine's own (no command): its error stops the action. */
  step<T>(label: AgentCode, work: () => T | Promise<T>): Promise<T>;
  /**
   * Says what the ledger keeps of this install, for an app whose own files show it only later (Doubao Work copies an
   * upload when its next task starts): written before the app is found again, which reads it, and put back when the
   * action does not work.
   */
  record(entry: Pick<LedgerApp, 'path'> & Partial<Pick<LedgerApp, 'resource'>>): void;
  /**
   * Does one of the engine's own file operations (`linkFolder`, `removeFolder`, …) as a step labelled `label` (`null`:
   * not shown): what it changed is put back when the action does not work, and kept when it does.
   */
  swap(label: AgentCode | null, work: () => FolderSwap | Promise<FolderSwap>): Promise<void>;
}

/** The steps of a `cli` driver. */
export interface CliSteps {
  /** Registers the managed marketplace and installs the plugin (the managed folder is ready). */
  install(io: StepIo): Promise<void>;
  /** Brings the installed plugin to the managed folder's version (the managed folder has just been replaced). */
  update(io: StepIo): Promise<void>;
  /**
   * Uninstalls the plugin and removes the managed marketplace (every step tolerated: detection decides). Left out when
   * the app's command line cannot (Doubao's cannot remove a personal plugin): `uninstall` is not offered, nor `repair`
   * without its own steps.
   */
  uninstall?(io: StepIo): Promise<void>;
  /** Uninstalls the plugin under its old name and its old marketplace (tolerated: best effort); left out: not offered. */
  removeLegacy?(io: StepIo): Promise<void>;
  /** Puts the plugin back as carried here (default: `uninstall`, then `install`). */
  repair?(io: StepIo): Promise<void>;
  /** Moves from the old name (default: `removeLegacy`, best effort, then `install`). */
  migrate?(io: StepIo): Promise<void>;
}

/** Where a `copy` driver's plugin goes. */
export interface CopyTarget {
  /** The plugin folder (`…/open-artifacts`). */
  target(ctx: AgentsContext): string;
  /** The folder under the old name (`…/open-artifact`). */
  legacyTarget(ctx: AgentsContext): string;
  /** The manifest inside a plugin folder (`.cursor-plugin/plugin.json`). */
  manifest: string;
  /**
   * Where an install builds the new folder and sets the old one aside (`AsideOption`), for an app that would load
   * them from its plugin folder (MiniMax Code: its data folder, the plugin folder's parent); left out: beside it.
   */
  aside?(ctx: AgentsContext): string;
}

/** A `guide` app whose manual install needs a local plugin folder: `prepare` assembles it in the managed folder. */
export interface PrepareTarget {
  /** The manifest inside the folder (`plugin.json`, `plugin.yaml`). */
  manifest: string;
  /** Reads the folder's manifest and runtime version when the manifest is not JSON (or is inside the ZIP). */
  read?(dir: string): PluginFolder;
  /**
   * The person is given a ZIP of the plugin to upload rather than the folder (Doubao Work): its name in the folder,
   * which then holds only it, and what writes it from the app's wrapper (`wrapper`, a whole plugin: no skill is added).
   */
  zip?: { name: string; write(wrapper: string, out: string): Promise<unknown> };
}

/** One agent app. */
export interface AgentDriver {
  /** Its harness profile's name. */
  id: string;
  /** Its name when no profile gives one. */
  title: string;
  method: AgentMethod;
  /** Its command line's name (looked for as `programs.ts` says). */
  program?: string;
  /** Where its command line may be besides PATH (inside its `.app`). */
  programPlaces?(ctx: AgentsContext): string[];
  /**
   * Only the command line in its own places is its own (one of the same name on PATH is another program, or one that
   * cannot do this): PATH is not looked at. `OPEN_ARTIFACTS_<PROGRAM>_BIN` still names one.
   */
  programInPlacesOnly?: boolean;
  /**
   * Says why the command line found cannot be used (OpenCode 1 also installs `opencode`: only OpenCode 2 has `plugin`),
   * as a note, or `null`. Asked once the app and its command line are found (it may run the command line, `--version`);
   * with a note, no action is offered, as when the command line is not found.
   */
  programIssue?(ctx: AgentsContext, cli: string): Promise<AgentMessage | null>;
  /** Its own places are looked at before PATH: the command line inside the app is preferred to another of the name. */
  programPlacesFirst?: boolean;
  /**
   * Variables its command line needs besides this process's environment (WorkBuddy's runs only with two of its own,
   * and against the app's folder). Each `run` of a step gets them (`runProgram` does not), and the command line a step
   * shows starts with them, so that it runs the same when copied.
   */
  programEnv?(ctx: AgentsContext): Record<string, string>;
  /**
   * A command line that changes its plugin but is not the app's own, so finding it does not find the app (Doubao Work's:
   * Doubao's Dev CLI, `dbx`, or `npx` running it). `name` is what the notes call it, `fix` how to get one, and `find`
   * says where it is and the words every run starts with (`null`: none here). Its steps run it as the app's command line.
   */
  tool?: { name: string; fix: string; find(ctx: AgentsContext): Promise<{ file: string; args: string[] } | null> };
  /**
   * `install` also brings an older plugin to this version and puts a broken one right (the same steps): asked for while
   * `update` is offered, it runs as `update`, so one command does either; and it is offered for a broken plugin, and,
   * after the steps by hand, for a `pending` one (Doubao Work's).
   */
  installUpdates?: boolean;
  /** Its `.app` names (macOS). */
  bundles?: string[];
  /** Its own configuration folder: there, the app is (or was) used here (`null`: not known on this platform). */
  configDir(ctx: AgentsContext): string | null;
  /** Its plugin's wrapper in `vendor/agent-plugins/` (methods `cli` and `copy`, and a `guide` app that needs a folder). */
  wrapper?: string;
  /**
   * Where its plugin carries the skill, inside the plugin folder: `skills/open-artifacts` when left out (`PLUGIN_SKILL`),
   * or `.`, the plugin's root (WorkBuddy, which would take the type skills in a `skills/` folder's `vendor/` for skills
   * of the plugin too).
   */
  skillAt?: string;
  /**
   * A `guide` app (or a `byHand` one) whose steps by hand need its plugin folder in the managed folder (`agents
   * prepare`); needs a `wrapper`.
   */
  prepare?: PrepareTarget;
  /** The marketplace files (in `vendor/agent-plugins/marketplace/`) its marketplace folder needs. */
  marketplaceFiles?: string[];
  detect(ctx: AgentsContext): Detection;
  /**
   * Where the plugin an install of the engine's comes from, as `detect` reports it: `managed` (the default, the managed
   * folder), or `npm` / `git` for an app that fetches it itself (a pinned version of the published package or
   * repository). An install from another source needs `replace`.
   */
  installs?: AgentPluginSource;
  /**
   * The app's files never say whether the plugin is installed: `detect` reports what the ledger records of the engine's
   * own install, and an action is checked by its commands (the ledger is written before the app is found again).
   */
  recorded?: boolean;
  /**
   * It can also be set up by hand: `guide` is offered after the actions, and `prepare` with a `prepare` target: while
   * nothing is installed, or, for an app given a ZIP to upload, whenever the ZIP is not there at this version.
   */
  byHand?: boolean;
  cli?: CliSteps;
  copy?: CopyTarget;
  /** What the person does after an action that worked (`install` also stands for update, repair and migrate). */
  next?: Partial<Record<AgentAction, AgentCode[]>>;
  /** The steps to do it by hand. */
  guide(ctx: AgentsContext, status: AgentAppStatus): AgentGuide['steps'];
}
