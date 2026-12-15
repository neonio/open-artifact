/**
 * The plugins' own files (their "wrappers"): what `plugins/<name>/` becomes in a built plugin before the skill is added.
 * Shared by the two builds that write them, so a plugin assembled on a person's computer from the skill's copy is the
 * same, byte for byte, as the one `dist/plugins/` holds:
 *
 *   scripts/build-plugins.mjs   dist/plugins/<name>/ = the wrapper + skills/open-artifacts/ (the skill; WorkBuddy's and
 *                               Kimi Work's at the plugin's root, `SKILL_AT`)
 *   scripts/build-skill.mjs     skills/open-artifacts/vendor/agent-plugins/<name>/ = the wrapper alone, and
 *                               vendor/agent-plugins/marketplace/ = plugins/_marketplace/ (the marketplace files)
 *
 * The command line's `agents` engine (packages/daemon/src/agent-apps/) assembles a plugin from the second: the wrapper,
 * then the skill folder it runs from copied as `skills/open-artifacts/` (or where its driver's `skillAt` says).
 *
 * A wrapper is `plugins/<name>/` without its `test/` folder (and the plugin's `LEFT_OUT` folders and files),
 * `node_modules` and `__pycache__`, with its `BUNDLED` files bundled with esbuild into one dependency-free ES module
 * (plugins/zcode's extension, which imports @openartifactsai/harness-kit and which ZCode loads as it is; plugins/orca's
 * `src/main.mjs` into `dist/main.mjs`), and the repository's LICENSE and NOTICE.
 *
 * A plugin in `LIGHT_SKILL` (plugins/doubao, plugins/minimax) is whole as its wrapper: it carries a light skill of its
 * own instead of the skill, so the copy in `vendor/agent-plugins/` is the complete plugin.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

/** Per plugin, the files bundled in place (paths inside the plugin folder), or `[from, to]`. */
export const BUNDLED = { zcode: ['extension/index.mjs'], orca: [['src/main.mjs', 'dist/main.mjs']] };
/** Plugins that carry no copy of the skill. */
export const NO_SKILL = new Set(['orca']);
/**
 * Per plugin, where it carries the skill when not in `skills/open-artifacts/`: `.`, the plugin's root. WorkBuddy loads
 * every `SKILL.md` under a plugin's `skills/`, the type skills in the skill's `vendor/artifact-types/` too, and at the
 * root only `SKILL.md` (the daemon's WorkBuddy driver says the same, `skillAt`). Kimi Work takes a plugin's root
 * `SKILL.md` as its only skill when its manifest names no `skills` (its driver, `skillAt`).
 */
export const SKILL_AT = { workbuddy: '.', kimi: '.' };

/** Where plugin `name` carries the skill, inside the plugin folder (`/`-separated): `skills/open-artifacts`, or `.`. */
export const skillPathOf = (name) => SKILL_AT[name] ?? 'skills/open-artifacts';
/** Per plugin, folders and files (inside the plugin folder) left out of the build besides `test/`. */
export const LEFT_OUT = { orca: ['src'], doubao: ['src', 'README.md', 'README.zh-CN.md'], minimax: ['src'] };

/**
 * Plugins that carry a light skill instead of the whole one: apps whose plugins the runtime does not fit in (Doubao
 * Work: only skills, in a 16 MB ZIP; MiniMax Code: at most 1024 files, all with plain ASCII names). Their
 * `skills/open-artifacts/` holds SKILL.md, the skill's `reference/`, and `scripts/open-artifacts.mjs` bundled from the
 * plugin's `launcher` (with `packages/daemon/src/light-launcher.ts`), which runs a runtime of the computer and downloads
 * the plugin's own version the first time. SKILL.md is rendered for `harness` when the plugin names one (Doubao: front
 * matter by its rules, `packages/daemon/src/doubao-package.ts`), else the skill's own, as it is (MiniMax, whose MCP
 * server and hooks run the same launcher). No copy of the whole skill is added.
 */
export const LIGHT_SKILL = { doubao: { harness: 'doubao', launcher: 'src/launcher.ts' }, minimax: { launcher: 'src/launcher.ts' } };

/**
 * The wrappers the skill carries (`vendor/agent-plugins/<name>/`): the plugins a person's computer can install from a
 * local folder. Not Orca or ChatGPT (neither installs a local folder), nor DSH, Pi, OMP and OpenCode (npm packages).
 */
export const AGENT_PLUGIN_WRAPPERS = ['claude-code', 'codex', 'copilot', 'grok', 'cursor', 'antigravity', 'zcode', 'devin', 'hermes', 'workbuddy', 'doubao', 'kimi', 'minimax'];
/** The folder of marketplace files inside `vendor/agent-plugins/`. */
export const AGENT_PLUGINS_MARKETPLACE = 'marketplace';

/** The plugin folders `dist/plugins/` is built from: `plugins/<name>/` without a `package.json` (those are npm packages). */
export function pluginNames(repo) {
  const source = join(repo, 'plugins');
  return readdirSync(source)
    .filter((name) => !name.startsWith('_') && !name.startsWith('.') && statSync(join(source, name)).isDirectory() && !existsSync(join(source, name, 'package.json')))
    .sort();
}

/** esbuild, loaded when a wrapper has something to bundle (the vendor check imports this module without needing it). */
function buildSync(options) {
  return createRequire(import.meta.url)('esbuild').buildSync(options);
}

/** Writes the wrapper of `plugins/<name>/` to `target` (replaced when it is there). */
export function writeWrapper({ repo, name, target }) {
  const from = join(repo, 'plugins', name);
  if (!existsSync(from)) throw new Error(`plugin wrappers: plugins/${name} is not there`);
  rmSync(target, { recursive: true, force: true });
  const leftOut = new Set(['test', ...(LEFT_OUT[name] ?? [])]);
  cpSync(from, target, { recursive: true, filter: (path) => basename(path) !== 'node_modules' && basename(path) !== '__pycache__' && !leftOut.has(relative(from, path)) });
  for (const entry of BUNDLED[name] ?? []) {
    const [file, to] = Array.isArray(entry) ? entry : [entry, entry];
    buildSync({
      entryPoints: [join(from, file)],
      outfile: join(target, to),
      allowOverwrite: true,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node22',
      legalComments: 'none',
      logLevel: 'warning',
    });
  }
  for (const file of ['LICENSE', 'NOTICE']) cpSync(join(repo, file), join(target, file));
  if (LIGHT_SKILL[name]) writeLightSkill({ repo, name, target: join(target, 'skills', 'open-artifacts') });
}

/**
 * The light skill's SKILL.md: rendered by the daemon's own code for `harness` (`renderSkillFor`, the built-in types
 * after it) in a process of its own, with an empty temporary home, so nothing of this computer's settings or types
 * gets in (the daemon's modules read their variables when they load).
 */
function renderLightSkill(repo, harness) {
  const home = mkdtempSync(join(tmpdir(), 'open-artifacts-light-skill-'));
  try {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('OPEN_ARTIFACT')));
    Object.assign(env, { OPEN_ARTIFACTS_HOME: home, OPEN_ARTIFACTS_HOME_WORKSPACE: join(home, 'OpenArtifacts'), OPEN_ARTIFACTS_APP_HOME: home });
    const module = (path) => JSON.stringify(pathToFileURL(join(repo, path)).href);
    const script = [
      `import { renderSkillFor } from ${module('packages/daemon/src/cli-skill.ts')};`,
      `import { DOUBAO_CLI, doubaoSkillFile } from ${module('packages/daemon/src/doubao-package.ts')};`,
      `const skill = renderSkillFor({ harness: ${JSON.stringify(harness)}, cli: DOUBAO_CLI, workspace: process.env.OPEN_ARTIFACTS_HOME });`,
      'process.stdout.write(doubaoSkillFile({ body: skill.body, version: skill.version }));',
    ].join('\n');
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: home, env, encoding: 'utf8', maxBuffer: 16 << 20 });
    if (run.status !== 0 || !run.stdout) throw new Error(`plugin wrappers: rendering the ${harness} skill failed: ${run.stderr || run.error?.message || `exit ${run.status}`}`);
    return run.stdout;
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

/** Writes the light skill of plugin `name` (see {@link LIGHT_SKILL}) to `dir`. */
function writeLightSkill({ repo, name, target: dir }) {
  const { harness, launcher } = LIGHT_SKILL[name];
  mkdirSync(join(dir, 'scripts'), { recursive: true });
  if (harness) writeFileSync(join(dir, 'SKILL.md'), renderLightSkill(repo, harness));
  else cpSync(join(repo, 'skills', 'open-artifacts', 'SKILL.md'), join(dir, 'SKILL.md'));
  cpSync(join(repo, 'skills', 'open-artifacts', 'reference'), join(dir, 'reference'), { recursive: true });
  const entry = join(dir, 'scripts', 'open-artifacts.mjs');
  buildSync({
    entryPoints: [join(repo, 'plugins', name, launcher)],
    outfile: entry,
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    charset: 'utf8',
    legalComments: 'none',
    logLevel: 'warning',
    banner: { js: '#!/usr/bin/env node' },
  });
  chmodSync(entry, 0o755);
}

/**
 * Writes `<vendor>/agent-plugins/`: the marketplace files and every wrapper of {@link AGENT_PLUGIN_WRAPPERS} (for a
 * {@link LIGHT_SKILL} plugin, the whole plugin).
 */
export function writeAgentPlugins({ repo, vendor }) {
  const out = join(vendor, 'agent-plugins');
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(join(repo, 'plugins', '_marketplace'), join(out, AGENT_PLUGINS_MARKETPLACE), { recursive: true });
  for (const name of AGENT_PLUGIN_WRAPPERS) writeWrapper({ repo, name, target: join(out, name) });
}

/** What a built skill's `vendor/agent-plugins/` must hold (paths inside the skill folder, all folders). */
export function requiredAgentPluginEntries() {
  return [AGENT_PLUGINS_MARKETPLACE, ...AGENT_PLUGIN_WRAPPERS].map((name) => `vendor/agent-plugins/${name}`);
}
