/**
 * The engine's own file work: reading the apps' registries (never writing them), reading a plugin folder's manifest
 * and version, assembling a plugin from the runtime folder, and replacing, linking or removing a folder by renames, so
 * that a failure leaves the old one where it was.
 */

import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import type { AgentsContext } from './context.ts';
import { yamlScalar } from './yaml.ts';

/** The skill folder's entries a plugin and a whole skill copy carry (`skills/open-artifacts/` in a plugin). */
export const SKILL_ENTRIES = ['SKILL.md', 'reference', 'scripts', 'vendor'] as const;

/** The plugin's name, and its name before 0.23. */
export const PLUGIN_NAME = 'open-artifacts';
export const LEGACY_NAME = 'open-artifact';

/**
 * Where a plugin carries the skill, inside the plugin folder: `skills/open-artifacts/`, unless its app's driver says
 * otherwise (`AgentDriver.skillAt`; `.`, the plugin's root, for WorkBuddy).
 */
export const PLUGIN_SKILL = join('skills', PLUGIN_NAME);

/** A JSON file's value, or `null` when it is missing or not JSON. */
export function readJsonFile(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as unknown;
  } catch {
    return null;
  }
}

/**
 * A JSONC settings file (line and block comments, trailing commas) as plain JSON text. Strings are left alone; a
 * comment becomes nothing (its line breaks stay).
 */
export function stripJsonc(source: string): string {
  let out = '';
  let i = source.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (i < source.length) {
    const ch = source[i]!;
    if (ch === '"') {
      let j = i + 1;
      while (j < source.length && source[j] !== '"') j += source[j] === '\\' ? 2 : 1;
      out += source.slice(i, j + 1);
      i = j + 1;
    } else if (ch === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') i++;
    } else if (ch === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end < 0 ? source.length : end + 2;
      out += source.slice(i, stop).replace(/[^\r\n]/g, '');
      i = stop;
    } else {
      out += ch;
      i++;
    }
  }
  // A comma before a closing bracket goes; the pattern takes each string whole first, so a comma inside one stays.
  return out.replace(/"(?:[^"\\]|\\.)*"|,(\s*[\]}])/g, (match, closing?: string) => (closing === undefined ? match : closing));
}

/** A JSON or JSONC file's value, or `null` when it is missing or cannot be read. */
export function readJsoncFile(file: string): unknown {
  try {
    return JSON.parse(stripJsonc(readFileSync(file, 'utf8'))) as unknown;
  } catch {
    return null;
  }
}

/** A file's text, or `null`. */
export function readText(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/** `value` as a plain object, or `null`. */
export const record = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

/** `value` when it is a non-empty string. */
export const text = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

/** Whether `path` is a symbolic link (or a junction). */
export function isLink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

/** Whether `path` exists (a dangling link counts). */
export function present(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

/** What a plugin folder says about itself. */
export interface PluginFolder {
  /** The manifest's `name`, or `null` when it cannot be read. */
  name: string | null;
  /** The manifest's `version`. */
  version: string | null;
  /** The version its skill's `vendor/runtime.json` says (the skill where the plugin carries it; `skills/open-artifact` of an old one). */
  runtime: string | null;
  /** Whether the manifest could be read. */
  readable: boolean;
}

/**
 * The version a plugin folder's skill says: `vendor/runtime.json` of the skill at `skillAt` (inside the folder), or, for
 * a plugin that carries it in `skills/`, of the old `skills/open-artifact`.
 */
export function runtimeVersionOf(dir: string, skillAt: string = PLUGIN_SKILL): string | null {
  const runtimeOf = (skill: string): string | null => text(record(readJsonFile(join(dir, skill, 'vendor', 'runtime.json')))?.version);
  return runtimeOf(skillAt) ?? (skillAt === PLUGIN_SKILL ? runtimeOf(join('skills', LEGACY_NAME)) : null);
}

/** Reads a plugin folder: its manifest (`manifest`, relative) and the runtime version of its skill (at `skillAt`). */
export function readPluginFolder(dir: string, manifest: string, skillAt: string = PLUGIN_SKILL): PluginFolder {
  const value = record(readJsonFile(join(dir, manifest)));
  return { name: text(value?.name), version: text(value?.version), runtime: runtimeVersionOf(dir, skillAt), readable: !!value };
}

/** Reads a plugin folder whose manifest is a YAML file (Hermes's `plugin.yaml`): its `name:` and `version:`. */
export function readPluginYaml(dir: string, manifest: string): PluginFolder {
  const content = readText(join(dir, manifest));
  const name = content === null ? null : yamlScalar(content, 'name');
  const version = content === null ? null : yamlScalar(content, 'version');
  return { name, version, runtime: runtimeVersionOf(dir), readable: !!name || !!version };
}

/**
 * Where a folder being replaced is built, and where the one it replaces (or a folder being removed) is set aside until
 * `commit`: `aside`, a folder on the same file system (a rename moves it there), when the folder's own parent will not
 * do (an app that loads every folder there, dot folders too: MiniMax Code); else beside it.
 */
export interface AsideOption {
  aside?: string;
}

/** A path for a folder being replaced (`.<name>.<what>-<time>`), beside it or in `aside`, which no app takes for a plugin. */
function sibling(target: string, what: 'next' | 'old', now: Date, aside: string = dirname(target)): string {
  return join(aside, `.${basename(target)}.${what}-${now.getTime().toString(36)}`);
}

/** Deletes `path`: a link itself (never what it points to), or a folder with everything in it. */
function removeEntry(path: string): void {
  if (!isLink(path)) return rmSync(path, { recursive: true, force: true });
  try {
    unlinkSync(path);
  } catch {
    // A junction some systems will not unlink.
    rmdirSync(path);
  }
}

/**
 * Makes `dir` and the folders above it that are missing, and returns the first of them (none made: `undefined`). Found
 * here, not taken from `mkdirSync`, which on Windows can give it as a `\\?\` path that does not compare with `dir`.
 */
function makeFolders(dir: string): string | undefined {
  let made: string | undefined;
  for (let at = dir; !present(at); at = dirname(at)) {
    made = at;
    if (dirname(at) === at) break;
  }
  mkdirSync(dir, { recursive: true });
  return made;
}

/** Deletes the folders `makeFolders` made (`made`, the first of them) up from `dir`, as long as they are empty. */
function removeMade(dir: string, made: string | undefined): void {
  if (!made) return;
  for (let at = dir; at.startsWith(made); at = dirname(at)) {
    try {
      rmdirSync(at);
    } catch {
      return;
    }
    if (at === made) return;
  }
}

/** A folder put in place: keep it (`commit`, which deletes the one it replaced) or undo it (`rollback`). */
export interface FolderSwap {
  target: string;
  commit(): void;
  rollback(): void;
}

/**
 * Builds a new folder next to `target` (or in `aside`; `build` writes it) and puts it in place by renames: the old one
 * moves aside, the new one takes its name; when that fails the old one moves back. Nothing is deleted until `commit`.
 */
export async function replaceFolder(ctx: AgentsContext, target: string, build: (dir: string) => Promise<void>, options: AsideOption = {}): Promise<FolderSwap> {
  mkdirSync(dirname(target), { recursive: true });
  if (options.aside) mkdirSync(options.aside, { recursive: true });
  const now = ctx.now();
  const next = sibling(target, 'next', now, options.aside);
  rmSync(next, { recursive: true, force: true });
  try {
    await build(next);
  } catch (error) {
    rmSync(next, { recursive: true, force: true });
    throw error;
  }
  const old = present(target) ? sibling(target, 'old', now, options.aside) : null;
  if (old) renameSync(target, old);
  try {
    renameSync(next, target);
  } catch (error) {
    if (old) renameSync(old, target);
    rmSync(next, { recursive: true, force: true });
    throw error;
  }
  let settled = false;
  return {
    target,
    commit() {
      if (settled) return;
      settled = true;
      if (old) rmSync(old, { recursive: true, force: true });
    },
    rollback() {
      if (settled) return;
      settled = true;
      rmSync(target, { recursive: true, force: true });
      if (old) renameSync(old, target);
    },
  };
}

/**
 * Moves a folder aside (beside it, or into `aside`; to be deleted on `commit`, or put back on `rollback`). Nothing
 * there: a swap that does nothing. A link is moved and deleted itself, never what it points to.
 */
export function removeFolder(ctx: AgentsContext, target: string, options: AsideOption = {}): FolderSwap {
  const old = present(target) ? sibling(target, 'old', ctx.now(), options.aside) : null;
  if (old && options.aside) mkdirSync(options.aside, { recursive: true });
  if (old) renameSync(target, old);
  let settled = false;
  return {
    target,
    commit() {
      if (settled) return;
      settled = true;
      if (old) removeEntry(old);
    },
    rollback() {
      if (settled) return;
      settled = true;
      if (old && !present(target)) renameSync(old, target);
    },
  };
}

/**
 * Puts a link to the folder `to` at `target`: a relative symbolic link, which still holds when the folders around it
 * move together (a repository moved or cloned), or on Windows a junction, which needs no privilege. What was at `target`
 * moves aside, to be deleted on `commit` or put back on `rollback`; `rollback` also deletes the folders made for it.
 */
export function linkFolder(ctx: AgentsContext, target: string, to: string): FolderSwap {
  const parent = dirname(target);
  const made = makeFolders(parent);
  const old = present(target) ? sibling(target, 'old', ctx.now()) : null;
  if (old) renameSync(target, old);
  try {
    // Relative between the real folders, so it leads to `to` even when `target`'s folder is itself a link.
    if (process.platform === 'win32') symlinkSync(to, target, 'junction');
    else symlinkSync(relative(realpathSync(parent), realpathSync(to)), target, 'dir');
  } catch (error) {
    if (old) renameSync(old, target);
    else removeMade(parent, made);
    throw error;
  }
  let settled = false;
  return {
    target,
    commit() {
      if (settled) return;
      settled = true;
      if (old) removeEntry(old);
    },
    rollback() {
      if (settled) return;
      settled = true;
      if (isLink(target)) removeEntry(target);
      if (old) renameSync(old, target);
      else removeMade(parent, made);
    },
  };
}

/** The runtime's folder of plugin wrappers (`vendor/agent-plugins`), or `null` when it has none. */
export function wrappersOf(ctx: AgentsContext): string | null {
  if (!ctx.runtimeDir) return null;
  const dir = join(ctx.runtimeDir, 'vendor', 'agent-plugins');
  return existsSync(dir) ? dir : null;
}

/**
 * Assembles a whole plugin at `dest` (which must not exist): the app's wrapper, then the runtime folder's skill
 * entries at `skillAt` (`skills/open-artifacts/`, or `.`: beside the wrapper's files, none of which they may replace).
 * The same, byte for byte, as `dist/plugins/<wrapper>/` of the build it came from.
 * A wrapper that carries a skill of its own (`skills/open-artifacts/SKILL.md`: Doubao Work's light skill) is whole
 * already: the skill is not added.
 */
export async function assemblePlugin(ctx: AgentsContext, wrapper: string, dest: string, skillAt: string = PLUGIN_SKILL): Promise<void> {
  const wrappers = wrappersOf(ctx);
  if (!wrappers || !ctx.runtimeDir || !existsSync(join(wrappers, wrapper))) throw new Error(`no plugin files for ${wrapper} in ${wrappers ?? ctx.runtimeDir ?? 'this runtime'}`);
  await ctx.copyTree(join(wrappers, wrapper), dest);
  if (existsSync(join(wrappers, wrapper, 'skills', PLUGIN_NAME, 'SKILL.md'))) return;
  const taken = SKILL_ENTRIES.find((entry) => present(join(dest, skillAt, entry)));
  if (taken) throw new Error(`the plugin files for ${wrapper} already have ${join(skillAt, taken)}, where the skill goes`);
  await copySkill(ctx, join(dest, skillAt));
}

/** Copies the runtime folder's skill entries to `dest` (a whole copy of the skill, which runs on its own). */
export async function copySkill(ctx: AgentsContext, dest: string): Promise<void> {
  if (!ctx.runtimeDir) throw new Error('no runtime folder to copy the skill from');
  mkdirSync(dest, { recursive: true });
  for (const entry of SKILL_ENTRIES) {
    const from = join(ctx.runtimeDir, entry);
    if (existsSync(from)) await ctx.copyTree(from, join(dest, entry));
  }
}
