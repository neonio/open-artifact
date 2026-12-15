/**
 * OpenCode (version 2 only): its plugin is the npm package `opencode-open-artifacts`. An install runs `opencode plugin
 * add opencode-open-artifacts@<version carried here>` (pinned, so that OpenCode's own `plugin update` leaves it and Open
 * Artifacts moves it with the runtime); an update or a repair takes every entry of the package out first (`opencode
 * plugin remove <spec>`), then adds the pinned one; an uninstall removes every entry. OpenCode installs the package from
 * npm. There is no old name.
 *
 * Measured with OpenCode 2.5.1 (the Desktop app's `opencode-cli`) under a throwaway HOME and XDG_* folders, with
 * `is-number` in place of our package (it is not on npm yet):
 *   - `plugin add <spec>` and `plugin remove <spec>` do not talk to a server (only `plugin list|check|update` and
 *     `reload` take `--server`, and without it use the person's background service), so they run on the files at once.
 *   - `add is-number@7.0.0` creates `opencode.json` (mode 0600) in the config folder with `{"plugins": ["is-number@7.0.0"]}`
 *     and prints `Plugin "…" installed and added to <file>`. With `opencode.jsonc` there (and no `opencode.json`) it edits
 *     that file in place and keeps its comments and trailing commas; with both, it uses `opencode.json`, and `remove`
 *     looks there too (an entry only in the `.jsonc` is "not configured").
 *   - Entries are compared as whole strings. `add is-number@6.0.0` after `…@7.0.0` appends a second entry (it does not
 *     replace the first); the same spec again exits 0 with `already configured`; a bare `add is-number` is a third entry.
 *     So an update must remove the old spec first.
 *   - `remove <spec>` needs the exact string in `plugins` (a bare name does not remove `name@1.0.0`); it also removes an
 *     entry written as `{ "package": "<spec>", "options": … }`. A spec that is not listed prints `… is not configured` and
 *     exits 0, so a removal is tolerated and detection decides. The `plugins` array stays, empty.
 *   - The package goes to `$XDG_CACHE_HOME/opencode/npm/<name>@<spec>/<n>/node_modules/<name>/` (`<n>` a number; `@latest`
 *     for a bare name) and is not cleaned by `remove`. The folder name is the whole spec, so another version is another
 *     folder.
 *   - A running OpenCode picks up a changed config file by itself within a second (`plugin list` against a `serve` of
 *     its own showed the new entry at once); `opencode reload --server <url>` forces it.
 *   - `opencode --version` prints `opencode v2.5.1` in 0.1 s. OpenCode 1 is also installed as `opencode`, with no `plugin`
 *     command like this one: only a major version of 2 or more is offered an install (`opencode-needs-v2`).
 *
 * Where it looks (from OpenCode's documentation and bundle): the config folder is `$OPENCODE_CONFIG_DIR`, else
 * `$XDG_CONFIG_HOME/opencode`, else `~/.config/opencode` (also assumed on Windows); the command line is, on macOS, the
 * newest `~/Library/Application Support/ai.opencode.desktop/cli/<version>-<arch>/opencode-cli` (OpenCode Desktop's own,
 * always OpenCode 2 and the version of the background service Desktop runs; looked at before PATH, where an `opencode`
 * may be OpenCode 1; where Desktop keeps it on other systems is not looked for), else `opencode` on PATH. The configured
 * plugins are `plugins` in `opencode.json`, `opencode.jsonc`, `.opencode/opencode.json` or `.opencode/opencode.jsonc`
 * (the first that exists), as strings or `{ "package", "options" }`: an npm spec, or a local path (relative to the config
 * folder), which is `dev`.
 */

import { readdirSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { compareVersions } from '@openartifactsai/harness-kit';
import type { AgentCode, AgentMessage } from '../contract.ts';
import type { AgentsContext } from '../context.ts';
import { expandTilde } from '../context.ts';
import { nothingFound, type AgentDriver, type Detection, type FoundPlugin, type StepIo } from '../driver.ts';
import { readJsoncFile, record, text } from '../files.ts';
import { childEnv } from '../programs.ts';
import { engineStep, npmPackageAt, runStep } from './shared.ts';

const PACKAGE = 'opencode-open-artifacts';
const TITLE = 'OpenCode';
/** The oldest major version of OpenCode that has the plugin commands this driver runs. */
const MAJOR_MIN = 2;

/** OpenCode's configuration folder. */
function configDir(ctx: AgentsContext): string {
  const named = ctx.env.OPENCODE_CONFIG_DIR?.trim();
  if (named) return expandTilde(ctx, named);
  const xdg = ctx.env.XDG_CONFIG_HOME?.trim();
  return join(xdg ? expandTilde(ctx, xdg) : join(ctx.userHome, '.config'), 'opencode');
}

/** OpenCode's cache folder (where it installs npm plugins). */
function cacheDir(ctx: AgentsContext): string {
  const xdg = ctx.env.XDG_CACHE_HOME?.trim();
  return join(xdg ? expandTilde(ctx, xdg) : join(ctx.userHome, '.cache'), 'opencode');
}

/** The config file `plugin add` and `plugin remove` use: the first that is there. */
function configFile(ctx: AgentsContext): string | null {
  const dir = configDir(ctx);
  return ['opencode.json', 'opencode.jsonc', join('.opencode', 'opencode.json'), join('.opencode', 'opencode.jsonc')].map((name) => join(dir, name)).find((file) => ctx.exists(file)) ?? null;
}

/** The entries of `plugins` as their specs (a string, or the `package` of an object). */
function specs(ctx: AgentsContext): string[] {
  const file = configFile(ctx);
  const list = file ? record(readJsoncFile(file))?.plugins : null;
  const out: string[] = [];
  for (const entry of Array.isArray(list) ? list : []) {
    const spec = text(entry) ?? text(record(entry)?.package);
    if (spec) out.push(spec);
  }
  return out;
}

/** An npm spec as the package name and what follows `@` (`null`: it is not an npm spec). */
function parseSpec(spec: string): { name: string; version: string | null } | null {
  const bare = spec.startsWith('npm:') ? spec.slice('npm:'.length) : spec;
  if (!/^(?:@[\w.-]+\/)?[\w.-]+(?:@[^\s/\\]*)?$/.test(bare)) return null;
  const at = bare.indexOf('@', 1);
  return at > 0 ? { name: bare.slice(0, at), version: bare.slice(at + 1) || null } : { name: bare, version: null };
}

/** Whether a spec is a path (OpenCode resolves a relative one from the config folder). */
const isLocal = (spec: string): boolean => /^(?:\.{1,2}[\\/]|[\\/]|~[\\/]|[A-Za-z]:[\\/]|file:)/.test(spec) || spec === '.' || spec === '..';

/** Where a local spec points. */
function localPath(ctx: AgentsContext, spec: string): string {
  const path = expandTilde(ctx, spec.replace(/^file:(?:\/\/)?/, ''));
  return isAbsolute(path) ? path : resolve(configDir(ctx), path);
}

/** The newest folder of OpenCode's cache for `spec` (`<name>@<spec>/<n>/node_modules/<name>`) that holds the package. */
function cached(ctx: AgentsContext, spec: string): string | null {
  const parsed = parseSpec(spec);
  const root = join(cacheDir(ctx), 'npm', `${PACKAGE}@${parsed?.version ?? 'latest'}`);
  let runs: string[];
  try {
    runs = readdirSync(root).sort((a, b) => Number(b) - Number(a) || (a < b ? 1 : -1));
  } catch {
    return null;
  }
  for (const run of runs) {
    const folder = join(root, run, 'node_modules', PACKAGE);
    if (ctx.exists(join(folder, 'package.json'))) return folder;
  }
  return null;
}

/** The plugin the config lists, if it lists it. */
function found(ctx: AgentsContext): FoundPlugin | null {
  for (const spec of specs(ctx)) {
    if (isLocal(spec)) {
      const folder = localPath(ctx, spec);
      const manifest = record(readJsoncFile(join(folder, 'package.json')));
      if (text(manifest?.name) === PACKAGE) return { version: text(manifest?.version), path: folder, source: 'directory', dev: true };
      continue;
    }
    const parsed = parseSpec(spec);
    if (parsed?.name !== PACKAGE) continue;
    const folder = cached(ctx, spec);
    if (folder) return npmPackageAt(folder);
    // OpenCode installs it in the background when it starts: until then, the spec says which version.
    const pinned = parsed.version && /^\d+\.\d+\.\d+/.test(parsed.version) ? parsed.version : null;
    if (pinned) return { version: pinned, path: null, source: 'npm' };
    return { version: null, path: null, source: 'npm', problem: { code: 'broken-folder-missing', args: { path: join(cacheDir(ctx), 'npm', `${PACKAGE}@${parsed.version ?? 'latest'}`) } } };
  }
  return null;
}

function detect(ctx: AgentsContext): Detection {
  const detection = nothingFound();
  detection.current = found(ctx);
  return detection;
}

/** The package pinned to the version carried here. */
const pinned = (ctx: AgentsContext): string => `${PACKAGE}@${ctx.version}`;

/** Every npm entry of the package in the config, as written. */
const ours = (ctx: AgentsContext): string[] => specs(ctx).filter((spec) => !isLocal(spec) && parseSpec(spec)?.name === PACKAGE);

/** OpenCode Desktop's command lines on macOS, the newest first (the arm64 or x64 one that suits this machine, when it is there). */
function desktopPrograms(ctx: AgentsContext): string[] {
  if (ctx.platform !== 'darwin') return [];
  const root = join(ctx.userHome, 'Library', 'Application Support', 'ai.opencode.desktop', 'cli');
  let names: string[];
  try {
    names = readdirSync(root).filter((name) => statSync(join(root, name)).isDirectory());
  } catch {
    return [];
  }
  const mine = process.arch === 'arm64' ? ['arm64', 'aarch64'] : ['x64', 'x86_64', 'amd64'];
  const parts = names.map((name) => {
    const at = name.lastIndexOf('-');
    return { name, version: at > 0 ? name.slice(0, at) : name, arch: at > 0 ? name.slice(at + 1) : '' };
  });
  const suited = parts.filter((part) => mine.includes(part.arch));
  return (suited.length ? suited : parts)
    .sort((a, b) => compareVersions(b.version, a.version))
    .map((part) => join(root, part.name, 'opencode-cli'));
}

/** The major version `opencode --version` prints (`opencode v2.5.1`), and the version, or `null` when it cannot be read. */
async function versionOf(ctx: AgentsContext, cli: string): Promise<{ major: number; version: string } | null> {
  const run = await ctx.exec(cli, ['--version'], { env: childEnv(ctx), timeoutMs: 15_000 });
  const match = run.code === 0 ? /(\d+)\.\d+\.\d+\S*/.exec(`${run.stdout}\n${run.stderr}`) : null;
  return match ? { major: Number(match[1]), version: match[0] } : null;
}

/** Takes every entry of the package out of the config (an exact spec each: a removal of what is not there exits 0). */
async function removeOurs(io: StepIo, label: AgentCode): Promise<void> {
  for (const spec of ours(io.ctx)) await io.run(label, ['plugin', 'remove', spec], { tolerate: true });
}

export const opencode: AgentDriver = {
  id: 'opencode',
  title: TITLE,
  method: 'cli',
  program: 'opencode',
  programPlaces: desktopPrograms,
  programPlacesFirst: true,
  configDir,
  installs: 'npm',
  byHand: true,
  detect,
  async programIssue(ctx, cli): Promise<AgentMessage | null> {
    const seen = await versionOf(ctx, cli);
    return seen && seen.major < MAJOR_MIN ? { code: 'opencode-needs-v2', args: { version: seen.version } } : null;
  },
  cli: {
    install: async (io) => void (await io.run('step-plugin-install', ['plugin', 'add', pinned(io.ctx)])),
    async update(io) {
      await removeOurs(io, 'step-plugin-update');
      await io.run('step-plugin-update', ['plugin', 'add', pinned(io.ctx)]);
    },
    uninstall: (io) => removeOurs(io, 'step-plugin-uninstall'),
    // The same entry again is "already configured", so a repair takes the entries out first and puts the package back.
    async repair(io) {
      await removeOurs(io, 'step-plugin-uninstall');
      await io.run('step-plugin-install', ['plugin', 'add', pinned(io.ctx)]);
    },
  },
  next: { install: ['opencode-reload'], uninstall: ['opencode-reload'] },
  guide: (ctx, status) => {
    const { state, path } = status.plugin;
    if (state === 'dev') return [{ code: 'guide-dev-link', args: { path: path ?? '' }, ...(path ? { path } : {}) }];
    const issue = status.notes.find((note) => note.code === 'opencode-needs-v2');
    if (issue) return [issue];
    const steps: ReturnType<AgentDriver['guide']> = [...engineStep(opencode.id, status)];
    if (state !== 'current' && state !== 'newer') {
      for (const spec of ours(ctx)) steps.push(runStep(['opencode', 'plugin', 'remove', spec], ctx.platform));
      steps.push(runStep(['opencode', 'plugin', 'add', pinned(ctx)], ctx.platform));
    }
    steps.push({ code: 'opencode-reload' });
    return steps;
  },
};
