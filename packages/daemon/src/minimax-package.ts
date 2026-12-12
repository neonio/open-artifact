/**
 * The checks the Open Artifacts plugin for MiniMax Code passes before a build writes it, by the rules MiniMax Code
 * (3.1.24) loads a local plugin with (`~/.minimax/plugins/<folder>/`, or `$MINIMAX_DATA_DIR/plugins/`): a plugin that
 * breaks one is not loaded, with nothing said in the chat.
 *
 * The folder: at most 1024 files and 2048 entries, 16 MiB a file, 64 MiB in all; plain files and folders only (no
 * symbolic link, no hard link, nothing else); and, for a plugin in MiniMax's own format (`.minimax-plugin/plugin.json`),
 * every path portable: ASCII, each segment of letters, digits, `.`, `_` and `-` not ending with `.` (no empty, `.` or
 * `..` segment), at most 512 bytes a path, 128 a segment and 16 segments, no Windows device name (`con`, `nul`,
 * `com1`…), and no two paths that differ only in case. A `plugin.json` at the root is read before MiniMax's own
 * manifest (its "Agent Plugins" format), so the plugin carries none.
 *
 * The manifest: `schemaVersion` 1; `name` (lowercase, `[._-]` between words, at most 80); a semver `version`;
 * `description` and `author` (strings); an `icon` (a `.png`, `.jpg`, `.jpeg` or `.webp` in the plugin); one of MiniMax's
 * categories; `exampleQueries` (none blank; MiniMax's guide says at most 3, of at most 4096 characters); `apps`,
 * `mcpServers` and `skills`, and optionally `hooks`, as lists of paths in the plugin of the forms MiniMax takes, with
 * no repeats. A field MiniMax does not know is reported (MiniMax only notes it).
 *
 * An MCP file (`*.mcp.json`): `schemaVersion` 1 and `mcpServers` alone; each server named like a plugin, a stdio
 * server with `type`, `command` (a program found on the PATH: no `/` or `\`), `args` (none absolute; one that starts
 * with `./` or `../` is a file in the plugin, which must be there), `env`, `description`, `timeout` (milliseconds,
 * a whole number) and `tools` only. MiniMax starts one such server for every session, in the home folder.
 *
 * The hooks (Claude Code's document: `{ "hooks": { "<Event>": [ { "matcher"?, "hooks": [ … ] } ] } }`): events MiniMax
 * knows; each handler `type: "command"` with a `command`, and a `timeout` of whole seconds from 1 to 10 (MiniMax drops a
 * handler with any other); no `args`, `shell`, `if`, `async` (MiniMax's format refuses them); at most 64 handlers. A
 * `${NAME}` in a command is filled in from the hook's environment before the system shell runs it: only the variables
 * MiniMax sets or passes on ({@link MINIMAX_HOOK_VARIABLES}); and a file under `${MINIMAX_PLUGIN_ROOT}` must be there.
 *
 * Each skill (`skills/<name>/SKILL.md`): UTF-8 without a byte order mark, front matter whose `name` is the folder's name
 * and whose `description` is not empty.
 *
 * Used by the build (`scripts/build-plugins.mjs` fails on any problem), its unit tests and e2e/minimax.test.mjs.
 */

import { lstatSync, readdirSync, readFileSync, type Stats } from 'node:fs';
import { join, posix, win32 } from 'node:path';
import { readFrontmatter } from './doubao-package.ts';

/** MiniMax Code's limits on a local plugin (bytes in binary units, as MiniMax counts them). */
export const MINIMAX_LIMITS = Object.freeze({
  files: 1024,
  entries: 2048,
  fileBytes: 16 * 1024 * 1024,
  totalBytes: 64 * 1024 * 1024,
  pathBytes: 512,
  segmentBytes: 128,
  segments: 16,
  pluginName: 80,
  version: 128,
  referencePath: 512,
  exampleQueries: 3,
  exampleQuery: 4096,
  serverName: 80,
  hookTimeoutSeconds: 10,
  hookHandlers: 64,
  matcher: 256,
});

/** Where MiniMax's own manifest is, in a plugin. */
export const MINIMAX_MANIFEST = '.minimax-plugin/plugin.json';

/** The categories a plugin may name (`Tools`, retired, is still read as `Other`). */
export const MINIMAX_CATEGORIES: readonly string[] = ['Office', 'Studio', 'Design & Sites', 'Code', 'Business', 'Sales', 'Productivity', 'Science & Healthcare', 'Education', 'Other'];

/** The hook events MiniMax runs. */
export const MINIMAX_HOOK_EVENTS: readonly string[] = [
  'SessionStart',
  'SessionEnd',
  'UserPromptSubmit',
  'PreToolUse',
  'PermissionRequest',
  'PostToolUse',
  'SubagentStart',
  'SubagentStop',
  'Stop',
  'PreCompact',
  'PostCompact',
];

/**
 * The variables a hook command's `${NAME}` may name: what MiniMax passes on from its own environment, and what it sets
 * for a plugin's hook. Any other is left as it is, for the shell (which has none of that name).
 */
export const MINIMAX_HOOK_VARIABLES: readonly string[] = [
  'PATH',
  'HOME',
  'LANG',
  'TERM',
  'SHELL',
  'USER',
  'TMPDIR',
  'TEMP',
  'TMP',
  'PATHEXT',
  'SystemRoot',
  'ComSpec',
  'USERPROFILE',
  'HOMEDRIVE',
  'HOMEPATH',
  'APPDATA',
  'LOCALAPPDATA',
  'MINIMAX_PLUGIN_ROOT',
  'CLAUDE_PLUGIN_ROOT',
  'CODEX_PLUGIN_ROOT',
  'PLUGIN_ROOT',
  'CLAUDE_PLUGIN_DATA',
  'PLUGIN_DATA',
  'MINIMAX_PROJECT_DIR',
  'CLAUDE_PROJECT_DIR',
  'CODEX_PROJECT_DIR',
];

const PLUGIN_NAME = /^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/;
const SEMVER =
  /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(?:-((?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9][0-9]*|[0-9]*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?$/;
const ICON_PATH = /^(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.(?:png|jpe?g|webp)$/;
const APP_PATH = /^(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.app\.json$/;
const MCP_PATH = /^(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.mcp\.json$/;
const SKILL_PATH = /^skills\/[A-Za-z0-9._-]+\/SKILL\.md$/;
const HOOK_PATH = /^(?:[A-Za-z0-9._-]+\/)*[A-Za-z0-9._-]+\.json$/;
const AGENT_PATH = /^agents\/[a-z][a-z0-9_-]*\.md$/;
const SEGMENT = /^[A-Za-z0-9._-]+$/;
const WINDOWS_RESERVED = new Set(['con', 'prn', 'aux', 'nul', ...Array.from({ length: 9 }, (_, i) => `com${i + 1}`), ...Array.from({ length: 9 }, (_, i) => `lpt${i + 1}`)]);
/** The manifest's fields MiniMax reads. */
const MANIFEST_FIELDS = new Set([
  '$schema',
  'schemaVersion',
  'name',
  'displayName',
  'version',
  'description',
  'author',
  'icon',
  'darkIcon',
  'category',
  'exampleQueries',
  'apps',
  'mcpServers',
  'skills',
  'hooks',
  'hostBindings',
  'agents',
  'showcase',
  'postInstall',
  'appearance',
]);
const MCP_FILE_FIELDS = new Set(['$schema', 'schemaVersion', 'mcpServers']);
const STDIO_FIELDS = new Set(['type', 'command', 'args', 'env', 'description', 'timeout', 'tools']);
const REMOTE_FIELDS = new Set(['type', 'url', 'headers', 'description', 'timeout', 'tools']);
const AUTH_FIELDS = new Set(['oauth', 'auth', 'oauth2', 'accessToken', 'refreshToken', 'clientId', 'clientSecret']);
const TOOL_NAME = /^[A-Za-z0-9_.-]+$/;
/** A hook handler's fields MiniMax reads for its own format (`args`, `shell`, `if` and `async` it refuses). */
const HANDLER_FIELDS = new Set(['type', 'command', 'commandWindows', 'command_windows', 'timeout']);
const REFUSED_HANDLER_FIELDS = ['args', 'shell', 'if', 'async', 'asyncRewake'];

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const filled = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

/** Why `path` (inside the plugin, `/`-separated) is not a path MiniMax takes, or `null`. */
export function portablePathProblem(path: string): string | null {
  if (!path) return 'an empty path';
  if (!/^[\x00-\x7f]*$/.test(path)) return 'not ASCII';
  if (path.startsWith('/') || path.startsWith('\\') || /^[A-Za-z]:[\\/]/.test(path)) return 'absolute';
  if (path.includes('\\')) return 'has a backslash';
  if (/[\x00-\x1f\x7f]/.test(path)) return 'has a control character';
  if (Buffer.byteLength(path) > MINIMAX_LIMITS.pathBytes) return `longer than ${MINIMAX_LIMITS.pathBytes} bytes`;
  const segments = path.split('/');
  if (segments.length > MINIMAX_LIMITS.segments) return `more than ${MINIMAX_LIMITS.segments} segments deep`;
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..') return 'has an empty, . or .. segment';
    if (Buffer.byteLength(segment) > MINIMAX_LIMITS.segmentBytes) return `"${segment.slice(0, 40)}…" is longer than ${MINIMAX_LIMITS.segmentBytes} bytes`;
    if (!SEGMENT.test(segment) || segment.endsWith('.')) return `"${segment}" is not letters, digits, ., _ and - (not ending with .)`;
    if (WINDOWS_RESERVED.has((segment.split('.', 1)[0] ?? '').toLowerCase())) return `"${segment}" is a device name on Windows`;
  }
  return null;
}

/** What {@link scan} found in the folder: its files (path → size) and folders. */
interface Scan {
  files: Map<string, number>;
  folders: Set<string>;
}

/** Walks `dir` as MiniMax does before it loads a plugin: the limits, the kinds of entries and every path. */
function scan(dir: string, problems: string[]): Scan {
  const files = new Map<string, number>();
  const folders = new Set<string>();
  const byCase = new Map<string, string>();
  let entries = 0;
  let total = 0;
  const walk = (rel: string): void => {
    let names: string[];
    try {
      names = readdirSync(rel ? join(dir, ...rel.split('/')) : dir).sort();
    } catch (error) {
      problems.push(`${rel || 'the plugin folder'}: cannot be read (${(error as Error).message})`);
      return;
    }
    for (const name of names) {
      const path = rel ? `${rel}/${name}` : name;
      entries++;
      const why = portablePathProblem(path);
      if (why) problems.push(`${path}: not a portable path (${why})`);
      const lower = path.toLowerCase();
      const other = byCase.get(lower);
      if (other !== undefined && other !== path) problems.push(`${path}: differs from ${other} only in case`);
      byCase.set(lower, path);
      let info: Stats;
      try {
        info = lstatSync(join(dir, ...path.split('/')));
      } catch (error) {
        problems.push(`${path}: cannot be read (${(error as Error).message})`);
        continue;
      }
      if (info.isSymbolicLink()) {
        problems.push(`${path}: a symbolic link (MiniMax loads plain files only)`);
      } else if (info.isDirectory()) {
        folders.add(path);
        walk(path);
      } else if (!info.isFile()) {
        problems.push(`${path}: neither a file nor a folder`);
      } else {
        if (info.nlink > 1) problems.push(`${path}: a hard link (MiniMax loads files with one link only)`);
        if (info.size > MINIMAX_LIMITS.fileBytes) problems.push(`${path}: ${info.size} bytes, more than ${MINIMAX_LIMITS.fileBytes}`);
        files.set(path, info.size);
        total += info.size;
      }
    }
  };
  walk('');
  if (entries > MINIMAX_LIMITS.entries) problems.push(`the plugin has ${entries} entries (files and folders), more than ${MINIMAX_LIMITS.entries}`);
  if (files.size > MINIMAX_LIMITS.files) problems.push(`the plugin has ${files.size} files, more than ${MINIMAX_LIMITS.files}`);
  if (total > MINIMAX_LIMITS.totalBytes) problems.push(`the plugin is ${total} bytes, more than ${MINIMAX_LIMITS.totalBytes}`);
  return { files, folders };
}

/** A text file of the plugin: UTF-8 with no byte order mark. `null` with a problem when it cannot be. */
function readText(dir: string, found: Scan, path: string, problems: string[]): string | null {
  if (!found.files.has(path)) {
    problems.push(`${path} is not in the plugin`);
    return null;
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(join(dir, ...path.split('/'))));
  } catch {
    problems.push(`${path} is not UTF-8`);
    return null;
  }
  if (text.charCodeAt(0) === 0xfeff) {
    problems.push(`${path} starts with a byte order mark`);
    return null;
  }
  return text;
}

/** A JSON object file of the plugin, or `null` with a problem. */
function readObject(dir: string, found: Scan, path: string, problems: string[]): Record<string, unknown> | null {
  const text = readText(dir, found, path, problems);
  if (text === null) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    problems.push(`${path} is not JSON`);
    return null;
  }
  if (!isObject(value)) {
    problems.push(`${path} is not a JSON object`);
    return null;
  }
  return value;
}

/** The paths the manifest names under `key` that are of the form `pattern` (a list of unique strings), with a problem for the rest. */
function paths(manifest: Record<string, unknown>, key: string, pattern: RegExp, problems: string[], optional = false): string[] {
  const value = manifest[key];
  if (value === undefined && optional) return [];
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    problems.push(`${MINIMAX_MANIFEST}: ${key} is not a list of paths`);
    return [];
  }
  const list = value as string[];
  if (new Set(list).size !== list.length) problems.push(`${MINIMAX_MANIFEST}: ${key} names a path twice`);
  const bad = list.filter((item) => item.length > MINIMAX_LIMITS.referencePath || !pattern.test(item) || portablePathProblem(item));
  for (const item of bad) problems.push(`${MINIMAX_MANIFEST}: ${key} names "${item}", not a path of the form ${pattern.source}`);
  return list.filter((item) => !bad.includes(item));
}

/** The manifest's problems; the paths it names that are worth reading on. */
function manifestProblems(dir: string, found: Scan, problems: string[]): { mcp: string[]; skills: string[]; hooks: string[] } | null {
  if (found.files.has('plugin.json')) problems.push('plugin.json: MiniMax reads a plugin.json at the root before .minimax-plugin/plugin.json (the "Agent Plugins" format): the plugin carries none');
  const manifest = readObject(dir, found, MINIMAX_MANIFEST, problems);
  if (!manifest) return null;
  const where = MINIMAX_MANIFEST;
  for (const key of Object.keys(manifest)) if (!MANIFEST_FIELDS.has(key)) problems.push(`${where}: ${key} is not a field MiniMax reads`);
  if (Object.hasOwn(manifest, 'hostCapabilities')) problems.push(`${where}: a plugin cannot name hostCapabilities`);
  if (manifest.$schema !== undefined && typeof manifest.$schema !== 'string') problems.push(`${where}: $schema is not a string`);
  if (manifest.schemaVersion !== 1) problems.push(`${where}: schemaVersion is not 1`);
  const { name, version, displayName, description, author, category, exampleQueries } = manifest;
  if (!filled(name)) problems.push(`${where}: name is missing`);
  else if (name.trim().length > MINIMAX_LIMITS.pluginName || !PLUGIN_NAME.test(name.trim())) {
    problems.push(`${where}: name "${name}" is not lowercase letters and digits, with ., _ or - between them (at most ${MINIMAX_LIMITS.pluginName})`);
  }
  if (!filled(version)) problems.push(`${where}: version is missing`);
  else if (version.trim().length > MINIMAX_LIMITS.version || !SEMVER.test(version.trim())) problems.push(`${where}: version "${version}" is not a semantic version`);
  if (displayName !== undefined && !filled(displayName)) problems.push(`${where}: displayName is not a string with text`);
  if (!filled(description)) problems.push(`${where}: description is missing`);
  if (!filled(author)) problems.push(`${where}: author is missing (a string)`);
  for (const key of ['icon', 'darkIcon'] as const) {
    const icon = manifest[key];
    if (icon === undefined && key === 'darkIcon') continue;
    if (!filled(icon)) problems.push(`${where}: ${key} is missing`);
    else if (icon.trim().length > MINIMAX_LIMITS.referencePath || !ICON_PATH.test(icon.trim()) || portablePathProblem(icon.trim())) problems.push(`${where}: ${key} "${icon}" is not the path of a .png, .jpg, .jpeg or .webp in the plugin`);
    else if (!found.files.has(icon.trim())) problems.push(`${where}: ${key} names ${icon}, which is not in the plugin`);
  }
  if (typeof category !== 'string' || (category !== 'Tools' && !MINIMAX_CATEGORIES.includes(category))) problems.push(`${where}: category is not one of ${MINIMAX_CATEGORIES.join(', ')}`);
  if (!Array.isArray(exampleQueries) || exampleQueries.some((query) => typeof query !== 'string')) problems.push(`${where}: exampleQueries is not a list of strings`);
  else {
    if (exampleQueries.some((query) => !filled(query))) problems.push(`${where}: an example query is blank`);
    if (exampleQueries.length > MINIMAX_LIMITS.exampleQueries) problems.push(`${where}: ${exampleQueries.length} example queries, more than ${MINIMAX_LIMITS.exampleQueries}`);
    for (const query of exampleQueries as string[]) if (query.length > MINIMAX_LIMITS.exampleQuery) problems.push(`${where}: an example query is longer than ${MINIMAX_LIMITS.exampleQuery} characters`);
  }
  const apps = paths(manifest, 'apps', APP_PATH, problems);
  const mcp = paths(manifest, 'mcpServers', MCP_PATH, problems);
  const skills = paths(manifest, 'skills', SKILL_PATH, problems);
  const hooks = paths(manifest, 'hooks', HOOK_PATH, problems, true);
  const agents = paths(manifest, 'agents', AGENT_PATH, problems, true);
  for (const path of [...apps, ...agents]) if (!found.files.has(path)) problems.push(`${where}: names ${path}, which is not in the plugin`);
  if (!apps.length && !mcp.length && !skills.length && !hooks.length && !agents.length) problems.push(`${where}: names nothing for MiniMax to load (apps, mcpServers, skills, hooks)`);
  return { mcp, skills, hooks };
}

/** Whether `value` is an absolute path on any system. */
const absolute = (value: string): boolean => posix.isAbsolute(value) || win32.isAbsolute(value);

/** A path the plugin's MCP server names from its folder (`./…`, `../…`): inside it, and there. */
function relativeArgProblem(found: Scan, arg: string): string | null {
  if (!/^\.{1,2}[/\\]/.test(arg)) return null;
  const inside = posix.normalize(arg.replace(/\\/g, '/'));
  if (inside === '..' || inside.startsWith('../')) return `"${arg}" leaves the plugin folder`;
  if (!found.files.has(inside) && !found.folders.has(inside.replace(/\/$/, ''))) return `"${arg}" names ${inside}, which is not in the plugin`;
  return null;
}

/** One MCP file's problems; the names of its servers. */
function mcpFileProblems(dir: string, found: Scan, path: string, problems: string[]): string[] {
  const config = readObject(dir, found, path, problems);
  if (!config) return [];
  for (const key of Object.keys(config)) if (!MCP_FILE_FIELDS.has(key)) problems.push(`${path}: ${key} is not a field of MiniMax's MCP file ($schema, schemaVersion, mcpServers)`);
  if (config.$schema !== undefined && typeof config.$schema !== 'string') problems.push(`${path}: $schema is not a string`);
  if (config.schemaVersion !== 1) problems.push(`${path}: schemaVersion is not 1`);
  if (!isObject(config.mcpServers) || !Object.keys(config.mcpServers).length) {
    problems.push(`${path}: mcpServers names no server`);
    return [];
  }
  for (const [name, server] of Object.entries(config.mcpServers)) {
    const where = `${path}: ${name}`;
    if (name.length > MINIMAX_LIMITS.serverName || !PLUGIN_NAME.test(name)) problems.push(`${where}: the name is not lowercase letters and digits, with ., _ or - between them`);
    if (!isObject(server)) {
      problems.push(`${where} is not an object`);
      continue;
    }
    for (const key of Object.keys(server)) if (AUTH_FIELDS.has(key)) problems.push(`${where}: ${key} (MiniMax's format declares no MCP authorization)`);
    const type = server.type;
    if (type !== 'stdio' && type !== 'streamable-http' && type !== 'sse') {
      problems.push(`${where}: type is not "stdio", "streamable-http" or "sse"`);
      continue;
    }
    const fields = type === 'stdio' ? STDIO_FIELDS : REMOTE_FIELDS;
    for (const key of Object.keys(server)) if (!fields.has(key) && !AUTH_FIELDS.has(key)) problems.push(`${where}: ${key} is not a field of a ${type} server`);
    if (server.timeout !== undefined && (!Number.isInteger(server.timeout) || (server.timeout as number) < 1)) problems.push(`${where}: timeout is not a whole number of milliseconds`);
    if (server.description !== undefined && !filled(server.description)) problems.push(`${where}: description is not a string with text`);
    if (server.tools !== undefined) {
      if (!Array.isArray(server.tools)) problems.push(`${where}: tools is not a list`);
      else {
        const names = new Set<string>();
        for (const tool of server.tools as unknown[]) {
          if (!isObject(tool) || Object.keys(tool).some((key) => key !== 'name' && key !== 'description' && key !== 'inputSchema')) {
            problems.push(`${where}: a tool is not { name, description, inputSchema }`);
            continue;
          }
          if (!filled(tool.name) || tool.name.length > 80 || !TOOL_NAME.test(tool.name)) problems.push(`${where}: a tool's name is not letters, digits, ., _ and -`);
          else if (names.has(tool.name)) problems.push(`${where}: the tool ${tool.name} is named twice`);
          else names.add(tool.name);
        }
      }
    }
    if (type !== 'stdio') {
      let url: URL | null = null;
      try {
        url = typeof server.url === 'string' ? new URL(server.url) : null;
      } catch {
        url = null;
      }
      if (!url || (url.protocol !== 'http:' && url.protocol !== 'https:')) problems.push(`${where}: url is not an http or https address`);
      if (server.headers !== undefined && (!isObject(server.headers) || Object.values(server.headers).some((v) => typeof v !== 'string'))) problems.push(`${where}: headers is not strings by name`);
      continue;
    }
    if (!filled(server.command)) problems.push(`${where}: command is missing`);
    else if (/[/\\]/.test(server.command)) problems.push(`${where}: command "${server.command}" is a path (MiniMax runs a program found on the PATH, such as node, with the plugin's files as arguments)`);
    if (server.args !== undefined) {
      if (!Array.isArray(server.args) || server.args.some((arg) => typeof arg !== 'string')) problems.push(`${where}: args is not a list of strings`);
      else {
        for (const arg of server.args as string[]) {
          if (absolute(arg)) problems.push(`${where}: the argument "${arg}" is an absolute path`);
          const why = relativeArgProblem(found, arg);
          if (why) problems.push(`${where}: the argument ${why}`);
        }
      }
    }
    if (server.env !== undefined && (!isObject(server.env) || Object.values(server.env).some((v) => typeof v !== 'string'))) problems.push(`${where}: env is not strings by name`);
  }
  return Object.keys(config.mcpServers);
}

/** Whether `matcher` is one MiniMax takes for `event` (an approximation of its rules: names, `*`, or a plain pattern). */
function matcherOk(event: string, matcher: string): boolean {
  if (matcher.length > MINIMAX_LIMITS.matcher) return false;
  if (matcher.trim() === '*' || event === 'UserPromptSubmit' || event === 'Stop') return true;
  if (matcher.split(/[|,]/).every((part) => /^[A-Za-z0-9_.:/-]+$/.test(part.trim()))) return true;
  if (/\(\?[^:]/.test(matcher)) return false;
  try {
    new RegExp(matcher, 'u');
    return true;
  } catch {
    return false;
  }
}

/** One hooks file's problems; how many handlers it has. */
function hookFileProblems(dir: string, found: Scan, path: string, problems: string[]): number {
  const document = readObject(dir, found, path, problems);
  if (!document) return 0;
  if (!isObject(document.hooks)) {
    problems.push(`${path}: hooks is not an object of events`);
    return 0;
  }
  for (const key of Object.keys(document)) if (key !== 'hooks' && key !== 'description') problems.push(`${path}: ${key} is not read here (hooks, description)`);
  let handlers = 0;
  for (const [event, groups] of Object.entries(document.hooks)) {
    const where = `${path}: ${event}`;
    if (!MINIMAX_HOOK_EVENTS.includes(event)) {
      problems.push(`${where} is not an event MiniMax runs`);
      continue;
    }
    if (!Array.isArray(groups)) {
      problems.push(`${where} is not a list`);
      continue;
    }
    for (const group of groups as unknown[]) {
      if (!isObject(group) || !Array.isArray(group.hooks)) {
        problems.push(`${where}: an entry has no hooks list`);
        continue;
      }
      if (group.matcher !== undefined && (!filled(group.matcher) || !matcherOk(event, group.matcher))) problems.push(`${where}: the matcher ${JSON.stringify(group.matcher)} is not one MiniMax takes`);
      for (const handler of group.hooks as unknown[]) {
        handlers++;
        if (!isObject(handler)) {
          problems.push(`${where}: a handler is not an object`);
          continue;
        }
        for (const key of REFUSED_HANDLER_FIELDS) if (handler[key] !== undefined) problems.push(`${where}: ${key} (MiniMax's own format refuses it: the command is one string, run by the system shell)`);
        for (const key of Object.keys(handler)) if (!HANDLER_FIELDS.has(key) && !REFUSED_HANDLER_FIELDS.includes(key)) problems.push(`${where}: ${key} is not a field MiniMax reads`);
        if (handler.type !== 'command') problems.push(`${where}: type is not "command"`);
        const timeout = handler.timeout;
        if (timeout !== undefined && (typeof timeout !== 'number' || !Number.isInteger(timeout) || timeout < 1 || timeout > MINIMAX_LIMITS.hookTimeoutSeconds)) {
          problems.push(`${where}: timeout ${JSON.stringify(timeout)} is not a whole number of seconds from 1 to ${MINIMAX_LIMITS.hookTimeoutSeconds} (MiniMax drops the handler)`);
        }
        const commands = ['command', 'commandWindows', 'command_windows'].filter((key) => handler[key] !== undefined);
        if (!filled(handler.command)) problems.push(`${where}: command is missing`);
        for (const key of commands) {
          const command = handler[key];
          if (!filled(command)) {
            problems.push(`${where}: ${key} is not a string with text`);
            continue;
          }
          for (const [, name, rest] of command.matchAll(/\$\{([A-Z][A-Z0-9_]*)\}([^\s"']*)/g)) {
            if (!MINIMAX_HOOK_VARIABLES.includes(name!)) problems.push(`${where}: \${${name}} in ${key} is not a variable a MiniMax hook has`);
            else if (name === 'MINIMAX_PLUGIN_ROOT' || name === 'CLAUDE_PLUGIN_ROOT' || name === 'CODEX_PLUGIN_ROOT' || name === 'PLUGIN_ROOT') {
              const inside = rest!.replace(/^[/\\]+/, '').replace(/\\/g, '/');
              if (inside && !found.files.has(inside) && !found.folders.has(inside)) problems.push(`${where}: ${key} runs \${${name}}/${inside}, which is not in the plugin`);
            }
          }
        }
      }
    }
  }
  return handlers;
}

/** One skill's problems. */
function skillProblems(dir: string, found: Scan, path: string, problems: string[]): void {
  const text = readText(dir, found, path, problems);
  if (text === null) return;
  const front = readFrontmatter(text);
  if (!front) {
    problems.push(`${path} has no front matter (--- … ---)`);
    return;
  }
  problems.push(...front.problems.map((problem) => `${path}: ${problem}`));
  const folder = path.split('/')[1]!;
  const name = front.values.get('name');
  if (typeof name !== 'string' || !name.trim()) problems.push(`${path}: name is missing`);
  else if (name.trim() !== folder) problems.push(`${path}: name "${name}" is not its folder's name "${folder}"`);
  const description = front.values.get('description');
  if (typeof description !== 'string' || !description.trim()) problems.push(`${path}: description is missing`);
}

/**
 * Everything wrong with a MiniMax Code plugin folder, as lines `<where>: <what>` (none: MiniMax loads it): the folder's
 * limits and paths, the manifest, its MCP files, hooks and skills.
 */
export function miniMaxPluginProblems(dir: string): string[] {
  const problems: string[] = [];
  try {
    if (!lstatSync(dir).isDirectory()) return [`${dir} is not a folder`];
  } catch {
    return [`${dir} is not there`];
  }
  const found = scan(dir, problems);
  const named = manifestProblems(dir, found, problems);
  if (!named) return problems;
  const servers = named.mcp.flatMap((path) => mcpFileProblems(dir, found, path, problems));
  for (const name of new Set(servers)) if (servers.filter((n) => n === name).length > 1) problems.push(`the MCP server ${name} is named in two files`);
  for (const path of named.skills) skillProblems(dir, found, path, problems);
  const handlers = named.hooks.reduce((sum, path) => sum + hookFileProblems(dir, found, path, problems), 0);
  if (handlers > MINIMAX_LIMITS.hookHandlers) problems.push(`the hooks have ${handlers} handlers, more than ${MINIMAX_LIMITS.hookHandlers}`);
  return problems;
}
