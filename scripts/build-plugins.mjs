#!/usr/bin/env node
/**
 * Builds the harness plugins into `dist/plugins/<name>/`, each a folder that installs on its own:
 *
 *   plugins/<name>/            the plugin's own files (manifest, hooks, MCP config, README), copied as they are
 *   LICENSE, NOTICE            the repository's license files, copied into every plugin
 *   skills/open-artifacts/      the skill with its vendored daemon, copied into every plugin as skills/open-artifacts/,
 *                               or to the plugin's root for a plugin in `SKILL_AT` (WorkBuddy)
 *
 * and the marketplace files that list them (`dist/plugins/.claude-plugin/marketplace.json` and the like, from
 * `plugins/_marketplace/`). The skill is built first (scripts/build-skill.mjs), which needs `node scripts/build.mjs`.
 *
 *   node scripts/build-plugins.mjs [--only <name>] [--no-skill]
 *
 * plugins/dsh (DeepSeek Harness) is an npm package built by its own script, through `node scripts/build.mjs`.
 *
 * A plugin's own files (its wrapper: `test/` left behind, its `BUNDLED` files bundled, LICENSE and NOTICE added) are
 * written by scripts/plugin-wrappers.mjs, which the skill build uses too for the copies the skill carries in
 * `vendor/agent-plugins/` (so a plugin the `agents` command assembles is the same as the one here). A plugin in
 * `NO_SKILL` gets no copy of the skill: plugins/orca is an Orca app plugin (a worker and a panel, not an agent plugin),
 * whose `src/` is bundled into `dist/main.mjs`. A plugin in `LIGHT_SKILL` carries a light skill of its own instead,
 * and its wrapper is the whole plugin: plugins/doubao, for Doubao Work, whose personal plugins hold only skills, also
 * written as `dist/plugins/open-artifacts-doubao.zip`, the file a person uploads in Doubao Work; and plugins/minimax,
 * for MiniMax Code, which loads no plugin of more than 1024 files or with names that are not plain ASCII. The build
 * fails when that ZIP breaks one of Doubao Work's rules (packages/daemon/src/doubao-package.ts), or the MiniMax plugin
 * one of MiniMax Code's (packages/daemon/src/minimax-package.ts).
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DOUBAO_ZIP_NAME, writeDoubaoZip } from '../packages/daemon/src/doubao-package.ts';
import { miniMaxPluginProblems } from '../packages/daemon/src/minimax-package.ts';
import { LIGHT_SKILL, NO_SKILL, pluginNames, skillPathOf, writeWrapper } from './plugin-wrappers.mjs';
import { assertSkillVendorComplete } from './vendor-types.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(repo, 'plugins');
const out = join(repo, 'dist', 'plugins');
const skill = join(repo, 'skills', 'open-artifacts');

const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const only = arg('only');

const log = (message) => console.log(`plugins build: ${message}`);

if (!process.argv.includes('--no-skill') || !existsSync(join(skill, 'vendor', 'open-artifacts.mjs'))) {
  const run = spawnSync(process.execPath, [join(repo, 'scripts', 'build-skill.mjs')], { stdio: 'inherit' });
  if (run.status !== 0) throw new Error('the skill build failed');
}
assertSkillVendorComplete(skill, { repo, label: 'plugins build' });

// plugins/dsh is an npm package with its own build (plugins/dsh/scripts/build.mjs, run by scripts/build.mjs): not copied here.
mkdirSync(out, { recursive: true });
for (const name of pluginNames(repo)) {
  if (only && only !== name) continue;
  const target = join(out, name);
  writeWrapper({ repo, name, target });
  if (!NO_SKILL.has(name) && !LIGHT_SKILL[name]) {
    const to = join(target, skillPathOf(name));
    // At the plugin's root the skill goes beside the plugin's own files: it must replace none of them.
    const taken = readdirSync(skill).filter((entry) => entry !== '.DS_Store' && existsSync(join(to, entry)));
    if (taken.length) throw new Error(`plugins/${name} already has ${taken.join(', ')} where the skill goes`);
    cpSync(skill, to, { recursive: true });
  }
  log(`dist/plugins/${name}`);
  if (name === 'doubao') {
    const zip = await writeDoubaoZip(target, join(out, DOUBAO_ZIP_NAME));
    log(`dist/plugins/${DOUBAO_ZIP_NAME} (${zip.files} files, ${zip.bytes} bytes)`);
  }
  if (name === 'minimax') {
    const problems = miniMaxPluginProblems(target);
    if (problems.length) throw new Error(`dist/plugins/minimax is not a plugin MiniMax Code loads:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  }
}
const marketplace = join(source, '_marketplace');
if (existsSync(marketplace) && !only) {
  cpSync(marketplace, out, { recursive: true });
  log('dist/plugins (marketplace files)');
}
