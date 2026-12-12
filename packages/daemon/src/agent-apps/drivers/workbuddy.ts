/**
 * WorkBuddy (WorkBuddy AI, `com.workbuddy.workbuddy-ai`): Tencent's desktop agent app, built on CodeBuddy Code. It
 * carries that command line inside the `.app` as a Node.js script, `Contents/Resources/app.asar.unpacked/cli/bin/codebuddy`
 * (`#!/usr/bin/env node`), and puts no command on PATH. A `codebuddy` on PATH is CodeBuddy Code itself, which keeps its
 * files in `~/.codebuddy`: only the command line inside the app is WorkBuddy's (`programInPlacesOnly`), unless
 * `OPEN_ARTIFACTS_WORKBUDDY_BIN` names another. A build for mainland China may be `WorkBuddy.app` (not seen here).
 *
 * Its files are in the folder under the home folder that the command line's `product.json` (`cli/product.json`)
 * names as `dataFolderName`: `.workbuddy-ai` for WorkBuddy AI (`$WORKBUDDY_CONFIG_DIR` names another). They have
 * Claude Code's shapes (`claude-style.ts`); a plugin folder's manifest is `.codebuddy-plugin/plugin.json`, and the
 * managed folder's catalog `.codebuddy-plugin/marketplace.json`. A `~/.workbuddy` folder may hold only WorkBuddy AI's
 * logs, so it says nothing about another build and is not read.
 *
 * Its plugin carries the skill at its root (`SKILL.md`, `scripts/`, `vendor/` beside `.codebuddy-plugin/`), not in
 * `skills/open-artifacts/`: WorkBuddy loads every `SKILL.md` under a plugin's `skills/` (its slash menu reads only that
 * folder and the plugin's own `SKILL.md`, whatever the manifest's `skills` says), so there the type skills the skill
 * carries in `vendor/artifact-types/` would be skills of the plugin too, and the agent may pick one that bypasses the
 * daemon. At the root, WorkBuddy loads `SKILL.md` alone.
 *
 * The command line runs as the app's only with `CODEBUDDY_FORCE_LITE_WB_BUNDLE=1` (without it the launcher fails) and
 * `CODEBUDDY_CONFIG_DIR=<that folder>` (`programEnv`). Its plugin commands then use the app's sign-in: signed out, they
 * print "Authentication required. Please use /login command to sign in to your account" (its exit code is not
 * measured), which is `app_signed_out`. Measured (WorkBuddy AI 5.12.3, its command line 2.181.0): `marketplace add`
 * exits 0 when the folder is added again, and repoints a name added from another folder without asking (so the engine
 * reads the registry first and asks the person); `install` and `update` exit 0 when run again, and an update installs
 * the version the marketplace folder has (an older one too); `uninstall` of what is not installed exits 0, and so does
 * `marketplace remove` of a name that is not there, printing "✘ Failed to remove marketplace: …". The exit codes say
 * little: a step that must work fails on a printed "✘ Failed", and detection decides the rest. A new task in WorkBuddy
 * loads the plugin.
 *
 * The command line is only looked for on macOS (where WorkBuddy keeps it elsewhere is not known): without it, the steps
 * by hand add the managed folder as a marketplace in the app (`agents prepare` assembles it).
 */

import { dirname, join, posix } from 'node:path';
import { agentText, type AgentGuide } from '../contract.ts';
import type { AgentsContext, ExecResult } from '../context.ts';
import type { AgentDriver, RunOptions, StepIo } from '../driver.ts';
import { AgentsError } from '../errors.ts';
import { LEGACY_NAME, PLUGIN_NAME, readJsonFile, record, text } from '../files.ts';
import { commandLine, findBundle, findProgram } from '../programs.ts';
import { claudeStyleFiles } from './claude-style.ts';
import { engineStep, ensureMarketplace, folderSource, managedRoot, prepareSteps, preparedFolder } from './shared.ts';

const TITLE = 'WorkBuddy';
/** The name its command line is known by here (`OPEN_ARTIFACTS_WORKBUDDY_BIN`): the script itself is `codebuddy`. */
const PROGRAM = 'workbuddy';
const BUNDLES = ['WorkBuddy AI.app', 'WorkBuddy.app'];
/** The command line inside the `.app`, and its `product.json` beside `bin/`. */
const CLI = ['Contents', 'Resources', 'app.asar.unpacked', 'cli', 'bin', 'codebuddy'];
const PRODUCT = [...CLI.slice(0, -2), 'product.json'];
/** WorkBuddy AI's folder, when no `product.json` names one. */
const DEFAULT_FOLDER = '.workbuddy-ai';
const MANIFEST = join('.codebuddy-plugin', 'plugin.json');
/** Where its plugin carries the skill: the plugin's root. */
const SKILL_AT = '.';
const PLUGIN = `${PLUGIN_NAME}@${PLUGIN_NAME}`;
const LEGACY = `${LEGACY_NAME}@${LEGACY_NAME}`;

/** The command line inside each of WorkBuddy's `.app` in the app folders (macOS). */
const places = (ctx: AgentsContext): string[] => (ctx.platform === 'darwin' ? ctx.appDirs.flatMap((dir) => BUNDLES.map((bundle) => posix.join(dir, bundle, ...CLI))) : []);

/** The command line the engine runs, as `engine.ts` finds it, or `null`. */
const cliOf = (ctx: AgentsContext): string | null => findProgram(ctx, PROGRAM, places(ctx), { placesOnly: true });

/** The folder name `product.json` gives: the one beside the command line found, else the `.app`'s. */
function dataFolderOf(ctx: AgentsContext): string | null {
  const cli = cliOf(ctx);
  const bundle = findBundle(ctx, BUNDLES);
  for (const file of [cli ? join(dirname(cli), '..', 'product.json') : null, bundle ? posix.join(bundle, ...PRODUCT) : null]) {
    const name = file ? text(record(readJsonFile(file))?.dataFolderName) : null;
    if (name && /^[^\\/]+$/.test(name) && name !== '.' && name !== '..') return name;
  }
  return null;
}

const configDir = (ctx: AgentsContext): string => ctx.env.WORKBUDDY_CONFIG_DIR || join(ctx.userHome, dataFolderOf(ctx) ?? DEFAULT_FOLDER);

/** What the command line needs to run as the app's, against the app's folder. */
const programEnv = (ctx: AgentsContext): Record<string, string> => ({ CODEBUDDY_FORCE_LITE_WB_BUNDLE: '1', CODEBUDDY_CONFIG_DIR: configDir(ctx) });

const { marketplaceOf, installedOf, detect } = claudeStyleFiles({ configDir, manifest: MANIFEST, wrapper: 'workbuddy', skillAt: SKILL_AT });

const said = (run: ExecResult): string => [run.stdout, run.stderr, run.error].filter(Boolean).join('\n');

/** Signed out, whatever the exit code; and, for a step that must work (`strict`), a failure it printed (exit code 0 or not). */
const checked =
  (strict: boolean): NonNullable<RunOptions['check']> =>
  (run, command, label) => {
    const out = said(run);
    if (/Authentication required|use \/login\b/i.test(out)) return new AgentsError('app_signed_out', { title: TITLE });
    if (strict && /✘\s*Failed/.test(out)) return new AgentsError('step_failed', { label: agentText({ code: label }), command });
    return null;
  };
/** A step that must work. */
const MUST: RunOptions = { check: checked(true) };
/** A step whose result detection decides. */
const MAY: RunOptions = { tolerate: true, check: checked(false) };

/** The managed folder as the marketplace `open-artifacts`: one added from another folder is repointed by WorkBuddy itself. */
const addMarketplace = (io: StepIo): Promise<void> =>
  ensureMarketplace(io, {
    name: PLUGIN_NAME,
    registered: marketplaceOf(io.ctx, PLUGIN_NAME)?.path ?? null,
    add: ['plugin', 'marketplace', 'add', io.managed],
    remove: ['plugin', 'marketplace', 'remove', PLUGIN_NAME],
    repoints: true,
    check: MUST.check,
  });

export const workbuddy: AgentDriver = {
  id: 'workbuddy',
  title: TITLE,
  method: 'cli',
  program: PROGRAM,
  programPlaces: places,
  programInPlacesOnly: true,
  programEnv,
  bundles: BUNDLES,
  configDir,
  wrapper: 'workbuddy',
  skillAt: SKILL_AT,
  marketplaceFiles: [join('.codebuddy-plugin', 'marketplace.json')],
  prepare: { manifest: MANIFEST },
  byHand: true,
  detect,
  cli: {
    async install(io) {
      await addMarketplace(io);
      await io.run('step-plugin-install', ['plugin', 'install', PLUGIN, '--scope', 'user'], MUST);
    },
    async update(io) {
      await addMarketplace(io);
      await io.run('step-plugin-update', ['plugin', 'update', PLUGIN], MUST);
    },
    async uninstall(io) {
      if (installedOf(io.ctx, PLUGIN_NAME)) await io.run('step-plugin-uninstall', ['plugin', 'uninstall', PLUGIN], MAY);
      // Only the managed marketplace is removed: another folder registered by the person stays theirs.
      const market = marketplaceOf(io.ctx, PLUGIN_NAME);
      if (market?.kind === 'directory' && folderSource(io.ctx, market.path) === 'managed') {
        await io.run('step-marketplace-remove', ['plugin', 'marketplace', 'remove', PLUGIN_NAME], MAY);
      }
    },
    async removeLegacy(io) {
      // WorkBuddy never had a plugin of the old name: only what its files list, if anything.
      if (installedOf(io.ctx, LEGACY_NAME)) await io.run('step-legacy-uninstall', ['plugin', 'uninstall', LEGACY], MAY);
      if (marketplaceOf(io.ctx, LEGACY_NAME)) await io.run('step-legacy-marketplace-remove', ['plugin', 'marketplace', 'remove', LEGACY_NAME], MAY);
    },
  },
  next: { install: ['workbuddy-new-task'], uninstall: ['workbuddy-new-task'], 'remove-legacy': ['workbuddy-new-task'] },
  guide: (ctx, status) => {
    const market = managedRoot(ctx);
    const steps: AgentGuide['steps'] = [
      ...engineStep(workbuddy.id, status),
      ...(status.actions.includes('prepare') ? prepareSteps(workbuddy.id, preparedFolder(ctx, workbuddy)) : []),
      { code: 'guide-workbuddy-add-marketplace', args: { path: market }, path: market },
      { code: 'guide-workbuddy-install' },
    ];
    // The same with the command line inside the app, on macOS (where its place is known).
    if (ctx.platform === 'darwin') {
      const cli = cliOf(ctx) ?? posix.join(ctx.appDirs[0] ?? '/Applications', BUNDLES[0]!, ...CLI);
      steps.push({ code: 'guide-workbuddy-cli' });
      for (const args of [
        ['plugin', 'marketplace', 'add', market],
        ['plugin', 'install', PLUGIN, '--scope', 'user'],
      ]) {
        const command = commandLine(cli, args, ctx.platform, programEnv(ctx));
        steps.push({ code: 'guide-run', args: { command }, command });
      }
    }
    return steps;
  },
};
