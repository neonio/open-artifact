/**
 * MiniMax Code (`MiniMax Code.app`, MiniMax's desktop agent app): loads every folder of `<data>/plugins/` as a local
 * plugin (`<its manifest's name>@local`) and watches that folder, so a plugin copied there, replaced or removed is
 * picked up by itself: a new session uses it, with no restart. Its manifest here is its own format's,
 * `.minimax-plugin/plugin.json`. A plugin the person turned off stays off when its folder is replaced (MiniMax Code
 * keeps that by the folder's path).
 *
 * Its data folder is `$MINIMAX_DATA_DIR`, else `$MAVIS_DATA_DIR` (its old name), else the one its settings moved it to
 * (`config.localRuntimeDataParentDir` in the desktop app's store, `<it>/.minimax`), else `~/.minimax` (on Windows too).
 *
 * It reads every folder there, dot folders too (it skips only links), and loads only one plugin of a name: two folders
 * whose manifests give the same name are a conflict, and the first by path wins. So the folders an install builds and
 * sets aside (`.open-artifacts.next-…`, `.open-artifacts.old-…`) go in the data folder, beside `plugins/`, on the same
 * file system (`aside`); another folder there that holds Open Artifacts (a copy by hand under another name: the build's
 * `minimax/`, or Claude Code's plugin, whose manifest MiniMax Code reads too) is a note (`minimax-name-taken`), and so is
 * a link in our folder's place, which it never loads (`minimax-link-skipped`).
 *
 * Its plugin is a light one (`plugins/minimax`): the wrapper is the whole plugin, its skill's launcher runs the Open
 * Artifacts runtime of this computer.
 */

import { readdirSync, type Dirent } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import type { AgentsContext } from '../context.ts';
import type { AgentDriver, Detection } from '../driver.ts';
import { LEGACY_NAME, PLUGIN_NAME, present, readJsonFile, record, text } from '../files.ts';
import { copyDriver } from './copy.ts';

/** Its data folder's name, in the home folder (or in the folder its settings moved it to). */
const DATA = '.minimax';
const MANIFEST = join('.minimax-plugin', 'plugin.json');
/** The manifests MiniMax Code reads a local plugin's name from, in its order (the first there is the one). */
const MANIFESTS = ['plugin.json', MANIFEST, join('.claude-plugin', 'plugin.json'), join('.codex-plugin', 'plugin.json')];
/**
 * The desktop app's store, where its settings keep a data folder moved elsewhere: Electron's `userData` folder (the
 * app's name) and the file, the international build's, then the Chinese build's.
 */
const STORES: ReadonlyArray<readonly [app: string, file: string]> = [
  ['MiniMax Agent', 'minimax-agent-config.json'],
  ['MiniMax', 'minimax-agent-cn-config.json'],
];

/** Electron's `userData` folder of the app named `app` (`null`: a system it is not looked for on). */
function userDataOf(ctx: AgentsContext, app: string): string | null {
  if (ctx.platform === 'darwin') return join(ctx.userHome, 'Library', 'Application Support', app);
  if (ctx.platform === 'win32') return join(ctx.env.APPDATA || join(ctx.userHome, 'AppData', 'Roaming'), app);
  return null;
}

/** A folder named as MiniMax Code reads it (trimmed), when it is absolute; a relative one is not followed. */
const absolute = (value: string | null | undefined): string | null => {
  const folder = value?.trim();
  return folder && isAbsolute(folder) ? folder : null;
};

/** MiniMax Code's data folder (see the file's comment). */
export function miniMaxDataDir(ctx: AgentsContext): string {
  // The first variable that says something is the one, as in the app.
  const named = absolute(ctx.env.MINIMAX_DATA_DIR?.trim() || ctx.env.MAVIS_DATA_DIR);
  if (named) return named;
  for (const [app, file] of STORES) {
    const folder = userDataOf(ctx, app);
    const parent = folder ? absolute(text(record(record(readJsonFile(join(folder, file)))?.config)?.localRuntimeDataParentDir)) : null;
    if (parent) return join(parent, DATA);
  }
  return join(ctx.userHome, DATA);
}

/** Its plugin folder. */
const pluginsOf = (ctx: AgentsContext): string => join(miniMaxDataDir(ctx), 'plugins');

/** The name MiniMax Code loads a folder of its plugin folder under: its first manifest's (`null`: none it reads). */
function nameIn(dir: string): string | null {
  const manifest = MANIFESTS.find((file) => present(join(dir, file)));
  return manifest ? text(record(readJsonFile(join(dir, manifest)))?.name) : null;
}

/** The other folders of its plugin folder that it would load as Open Artifacts (a link is skipped, as it does). */
function namesakes(plugins: string): string[] {
  let entries: Dirent[];
  try {
    entries = readdirSync(plugins, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries
    .filter((entry) => entry.isDirectory() && entry.name !== PLUGIN_NAME && entry.name !== LEGACY_NAME)
    .map((entry) => join(plugins, entry.name))
    .filter((dir) => nameIn(dir) === PLUGIN_NAME)
    .sort();
}

const copied = copyDriver({
  id: 'minimax',
  title: 'MiniMax Code',
  bundles: ['MiniMax Code.app'],
  configDir: miniMaxDataDir,
  plugins: pluginsOf,
  wrapper: 'minimax',
  manifest: MANIFEST,
  aside: miniMaxDataDir,
  next: ['minimax-new-session'],
});

export const minimax: AgentDriver = {
  ...copied,
  detect(ctx): Detection {
    const detection = copied.detect(ctx);
    const current = detection.current;
    if (current?.dev && current.path) detection.notes.push({ code: 'minimax-link-skipped', args: { path: current.path } });
    for (const path of namesakes(pluginsOf(ctx))) detection.notes.push({ code: 'minimax-name-taken', args: { path } });
    return detection;
  },
};
