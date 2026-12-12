/**
 * The apps that load a plugin from a folder in their plugin folder, with no registry (Cursor, Antigravity, MiniMax
 * Code): the engine puts the assembled folder there itself, and writes `.open-artifacts-install.json` in it (who
 * installed it, which version, when). A folder there that is a link is never changed (`dev`); one whose manifest names
 * another plugin is never touched (`foreign-folder`). The new folder is built, and the old one set aside, beside it,
 * unless the driver says where (`aside`: an app that would load them from its plugin folder).
 */

import { join } from 'node:path';
import type { AgentCode, AgentGuide } from '../contract.ts';
import type { AgentsContext } from '../context.ts';
import { nothingFound, type AgentDriver, type Detection, type FoundPlugin } from '../driver.ts';
import { LEGACY_NAME, PLUGIN_NAME, isLink, present, readPluginFolder } from '../files.ts';
import { managedRoot, pluginAt } from './shared.ts';

/** The file the engine writes in a folder it copied. */
export const INSTALL_MARK = '.open-artifacts-install.json';

/** The plugin folder at `dir` when it is one of ours named `name` (a link: `dev`; another plugin: `foreign`). */
export function copiedPlugin(dir: string, manifest: string, name: string): FoundPlugin | null {
  if (!present(dir)) return null;
  const said = readPluginFolder(dir, manifest);
  if (said.readable && said.name !== PLUGIN_NAME && said.name !== LEGACY_NAME) {
    return { version: said.version, path: dir, source: 'unknown', foreign: { path: dir, name: said.name ?? '?' }, ...(isLink(dir) ? { dev: true } : {}) };
  }
  const source = present(join(dir, INSTALL_MARK)) ? 'managed' : 'copy';
  const plugin = pluginAt(dir, manifest, source);
  // A folder under the new name holding the old plugin (or the other way round) is still that plugin.
  if (said.readable && said.name !== name && !plugin.problem) plugin.problem = { code: 'broken-manifest-unreadable', args: { path: join(dir, manifest) } };
  return plugin;
}

/** A driver of an app that loads `<plugins>/open-artifacts/`. */
export function copyDriver(options: {
  id: string;
  title: string;
  bundles: string[];
  configDir(ctx: AgentsContext): string;
  /** The app's plugin folder (where `open-artifacts/` goes). */
  plugins(ctx: AgentsContext): string;
  wrapper: string;
  manifest: string;
  /** Where the new folder is built and the old one set aside (`CopyTarget.aside`); left out: beside it. */
  aside?(ctx: AgentsContext): string;
  next: AgentCode[];
}): AgentDriver {
  const target = (ctx: AgentsContext): string => join(options.plugins(ctx), PLUGIN_NAME);
  const legacyTarget = (ctx: AgentsContext): string => join(options.plugins(ctx), LEGACY_NAME);
  const detect = (ctx: AgentsContext): Detection => {
    const detection = nothingFound();
    detection.current = copiedPlugin(target(ctx), options.manifest, PLUGIN_NAME);
    const legacy = copiedPlugin(legacyTarget(ctx), options.manifest, LEGACY_NAME);
    // Another plugin in the old name's folder is not ours to report.
    detection.legacy = legacy?.foreign ? null : legacy;
    return detection;
  };
  return {
    id: options.id,
    title: options.title,
    method: 'copy',
    bundles: options.bundles,
    configDir: options.configDir,
    wrapper: options.wrapper,
    detect,
    copy: { target, legacyTarget, manifest: options.manifest, ...(options.aside ? { aside: options.aside } : {}) },
    next: { install: options.next, uninstall: options.next.slice(0, 1), 'remove-legacy': options.next.slice(0, 1) },
    guide: (ctx): AgentGuide['steps'] => [
      { code: 'guide-use-install', args: { command: `open-artifacts agents install ${options.id}` }, command: `open-artifacts agents install ${options.id}` },
      { code: 'guide-copy-folder', args: { from: join(managedRoot(ctx), options.wrapper), to: target(ctx) }, path: target(ctx) },
    ],
  };
}
