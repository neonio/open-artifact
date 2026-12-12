/**
 * The plugin files of an app that keeps them the way Claude Code does: Claude Code itself, and WorkBuddy (its command
 * line is CodeBuddy Code's, which writes the same files in WorkBuddy's own folder). In the app's folder:
 *   plugins/installed_plugins.json   {"version":2,"plugins":{"<plugin>@<marketplace>":[{scope, installPath, version, …}]}}
 *                                    (an array: one entry per scope; `user` is the one the engine installs)
 *   plugins/known_marketplaces.json  {"<marketplace>":{"source":{"source":"directory","path"},"installLocation",…}}
 *                                    (a GitHub or git marketplace has another `source`)
 *   settings.json                    `enabledPlugins["<plugin>@<marketplace>"]` (false: turned off)
 * The app copies a plugin into `plugins/cache/<marketplace>/<plugin>/<version>/`, so the cache says nothing about what
 * is installed. A directory marketplace is also read live from its folder: the folder of the app's plugin in it
 * (`<path>/<wrapper>`) is one the daemon may run from.
 */

import { join } from 'node:path';
import type { AgentsContext } from '../context.ts';
import { nothingFound, type Detection, type FoundPlugin } from '../driver.ts';
import { LEGACY_NAME, PLUGIN_NAME, readJsonFile, readPluginFolder, record, text } from '../files.ts';
import { folderSource, pluginAt } from './shared.ts';

/** Where a marketplace points, and what kind of source it is. */
export interface Marketplace {
  /** A directory's path, or a git source's address. */
  path: string;
  kind: 'directory' | 'git' | 'unknown';
}

/** The readers of one app's files. */
export interface ClaudeStyleFiles {
  /** Marketplace `name`, or `null` when it is not registered. */
  marketplaceOf(ctx: AgentsContext, name: string): Marketplace | null;
  /** The installed entry of `<name>@<name>` (the `user` scope's, else the first), or `null`. */
  installedOf(ctx: AgentsContext, name: string): { installPath: string | null; version: string | null } | null;
  /** The plugin under its name and its old name, a marketplace of the name from elsewhere, and the folders it is read from. */
  detect(ctx: AgentsContext): Detection;
}

/**
 * The readers of the files in `configDir`, for an app whose plugin folders carry their manifest at `manifest`
 * (`.claude-plugin/plugin.json`) and the skill at `skillAt` (`AgentDriver.skillAt`), and whose plugin is
 * `<marketplace folder>/<wrapper>`.
 */
export function claudeStyleFiles(options: { configDir: (ctx: AgentsContext) => string; manifest: string; wrapper: string; skillAt?: string }): ClaudeStyleFiles {
  const { configDir, manifest, wrapper, skillAt } = options;

  const marketplaceOf = (ctx: AgentsContext, name: string): Marketplace | null => {
    const entry = record(record(readJsonFile(join(configDir(ctx), 'plugins', 'known_marketplaces.json')))?.[name]);
    if (!entry) return null;
    const source = record(entry.source);
    const kind = text(source?.source);
    const path = text(source?.path) ?? text(source?.url) ?? text(source?.repo) ?? text(entry.installLocation) ?? '';
    return { path, kind: kind === 'directory' ? 'directory' : kind === 'github' || kind === 'git' || kind === 'url' ? 'git' : 'unknown' };
  };

  const installedOf = (ctx: AgentsContext, name: string): { installPath: string | null; version: string | null } | null => {
    const entries = record(record(readJsonFile(join(configDir(ctx), 'plugins', 'installed_plugins.json')))?.plugins)?.[`${name}@${name}`];
    if (!Array.isArray(entries) || !entries.length) return null;
    const entry = record(entries.find((e) => record(e)?.scope === 'user') ?? entries[0]);
    return { installPath: text(entry?.installPath), version: text(entry?.version) };
  };

  /** The plugin of `name` (from the marketplace of the same name), as installed. */
  const found = (ctx: AgentsContext, name: string): FoundPlugin | null => {
    const installed = installedOf(ctx, name);
    const market = marketplaceOf(ctx, name);
    if (!installed) {
      if (!market) return null;
      return { version: null, path: market.path || null, source: market.kind === 'directory' ? folderSource(ctx, market.path) : market.kind, leftover: { what: `marketplace ${name}`, path: market.path } };
    }
    const source = market ? (market.kind === 'directory' ? folderSource(ctx, market.path) : market.kind) : 'unknown';
    const plugin: FoundPlugin = installed.installPath
      ? pluginAt(installed.installPath, manifest, source, installed.version, (dir) => readPluginFolder(dir, manifest, skillAt))
      : { version: installed.version, path: null, source };
    if (!market && !plugin.problem) plugin.problem = { code: 'broken-marketplace-missing', args: { name } };
    const enabled = record(record(readJsonFile(join(configDir(ctx), 'settings.json')))?.enabledPlugins)?.[`${name}@${name}`];
    if (enabled === false) plugin.disabled = true;
    return plugin;
  };

  const detect = (ctx: AgentsContext): Detection => {
    const detection = nothingFound();
    const current = found(ctx, PLUGIN_NAME);
    // A marketplace of the name with no plugin is not an install of it; it only matters to an install that adds it.
    detection.current = current?.leftover ? null : current;
    detection.legacy = found(ctx, LEGACY_NAME);
    const market = marketplaceOf(ctx, PLUGIN_NAME);
    if (market && !(market.kind === 'directory' && folderSource(ctx, market.path) === 'managed')) {
      detection.conflict = { path: market.path, source: market.kind === 'directory' ? 'directory' : market.kind };
    }
    // A directory marketplace's plugin is read live from its folder too.
    for (const name of [PLUGIN_NAME, LEGACY_NAME]) {
      const m = marketplaceOf(ctx, name);
      if (m?.kind === 'directory' && m.path) detection.folders.push(join(m.path, wrapper));
    }
    return detection;
  };

  return { marketplaceOf, installedOf, detect };
}
