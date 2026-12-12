/**
 * The Open Artifacts plugin for Doubao Work (豆包工作) as the ZIP a person uploads there (`open-artifacts-doubao.zip`),
 * and the checks it has to pass first.
 *
 * Doubao's personal plugins carry skills only: hooks and the app module are refused at upload, a CLI connector
 * (`com.doubao/cli.json`) is dropped, and MCP servers must be remote HTTPS ones. So the plugin is a light skill: a
 * SKILL.md rendered for the `doubao` harness, `reference/new-type.md`, and a launcher (`scripts/open-artifacts.mjs`,
 * `plugins/doubao/src/`) that finds or downloads the runtime and runs it. The package's limits, as Doubao states them
 * (and as measured): the ZIP at most 16 MB with at most 1024 entries, no file over 2 MB; `plugin.json`'s `name` of 1–64
 * lowercase letters, digits, `-` and `.`; its `extensions["com.doubao"]` display texts (`{ "zh": …, "en": … }`) and an
 * icon (PNG or JPEG, 512×512, at most 500 KB); each `skills/<name>/SKILL.md` with `name` equal to its folder, a
 * `description` of at most 300 characters (Unicode code points) and `metadata.display_name` and
 * `metadata.display_description`. Sizes are counted in decimal units (1 MB = 1 000 000 bytes), the stricter reading.
 *
 * Used by the build (`scripts/plugin-wrappers.mjs` renders the SKILL.md with {@link doubaoSkillFile};
 * `scripts/build-plugins.mjs` writes `dist/plugins/open-artifacts-doubao.zip` with {@link writeDoubaoZip} and fails on
 * any problem), and meant for the command line, to zip the plugin a runtime carries (`vendor/agent-plugins/doubao/`)
 * the same way.
 */

import { lstat, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, posix } from 'node:path';
import { unpackEntrySync, zipBytes, zipEntries, type ArchiveEntry, type ZipEntry } from '@openartifactsai/server-sdk/zip';

/** The file name of the package. */
export const DOUBAO_ZIP_NAME = 'open-artifacts-doubao.zip';

/** Doubao's limits on a plugin package (bytes in decimal units, lengths in Unicode code points). */
export const DOUBAO_LIMITS = Object.freeze({
  zipBytes: 16_000_000,
  entries: 1024,
  fileBytes: 2_000_000,
  iconBytes: 500_000,
  iconSide: 512,
  pluginName: 64,
  pluginDescription: 300,
  skillDescription: 300,
  displayName: 128,
  displayDescription: 1024,
});

/** How the light skill's SKILL.md tells the agent to run the launcher: quoted, as Doubao's skill folder has a space. */
export const DOUBAO_CLI = 'node "<skill>/scripts/open-artifacts.mjs"';

/** The skill's `description`, which Doubao reads to choose it: Chinese first, with the English words people use too. */
export const DOUBAO_SKILL_DESCRIPTION =
  '做要长期保留、修改、评论或导出的作品时用：PPT/幻灯片/演示文稿，设计稿/海报/界面/落地页，白板/流程图/头脑风暴，数据看板/报表，文档/方案/报告/纪要，表格，动画短片。作品存成本机文件夹，在浏览器里打开，能直接改、评论、导出。Open Artifacts: slides, deck, design, mockup, poster, whiteboard, flowchart, dashboard, report, doc, spreadsheet, motion. 只看一次的回答、解释、代码，或点名要的文件格式（如 .docx、.xlsx）不用。';

/** What Doubao shows the person about the skill. */
export const DOUBAO_SKILL_DISPLAY_DESCRIPTION = '在本机做幻灯片、设计稿、白板、数据看板、文档和动画短片，在浏览器里查看、修改、评论和导出。';

/** The section the light skill adds before its list of types: what the launcher does on first use, and how to check it. */
const LAUNCHER_SECTION = `## When the command line does not start

The first call on a computer downloads the Open Artifacts runtime this skill runs on (once, tens of MB), and prints how
it goes on stderr: let it finish. \`${DOUBAO_CLI} runtime-path\` prints which runtime runs and its version, without
downloading anything. When the download fails or is refused, tell the person what the command printed: it says how to
install the runtime by hand.`;

/** Unicode code points in a string: how Doubao counts lengths. */
const length = (text: string): number => [...text].length;

/**
 * The light skill's SKILL.md: the body rendered for the `doubao` harness (`renderSkillFor({ harness: 'doubao', cli:
 * DOUBAO_CLI })`), with the section about the launcher before its list of types, under the front matter Doubao takes
 * (`name`, `description`, `metadata`). `metadata.generated-by` says which runtime rendered it, as the top-level key does
 * in other skills (`skillFileKey` reads it there too). Throws when the description is too long.
 */
export function doubaoSkillFile(options: { body: string; version: string; name?: string }): string {
  const name = options.name ?? 'open-artifacts';
  if (length(DOUBAO_SKILL_DESCRIPTION) > DOUBAO_LIMITS.skillDescription) {
    throw new Error(`The Doubao skill's description is ${length(DOUBAO_SKILL_DESCRIPTION)} characters, more than ${DOUBAO_LIMITS.skillDescription}.`);
  }
  const body = options.body.replace(/\s+$/, '');
  const at = body.indexOf('\n## Installed types');
  const withLauncher = at >= 0 ? `${body.slice(0, at)}\n${LAUNCHER_SECTION}\n${body.slice(at)}` : `${body}\n\n${LAUNCHER_SECTION}`;
  return [
    '---',
    `name: ${name}`,
    `description: ${JSON.stringify(DOUBAO_SKILL_DESCRIPTION)}`,
    'metadata:',
    '  display_name: Open Artifacts',
    `  display_description: ${JSON.stringify(DOUBAO_SKILL_DISPLAY_DESCRIPTION)}`,
    `  generated-by: open-artifacts ${options.version}`,
    '---',
    '',
    `${withLauncher}\n`,
  ].join('\n');
}

// ---- front matter -----------------------------------------------------------------------------------------------------

/** A skill file's front matter: its top-level values, a map for a key with indented keys under it. */
export interface Frontmatter {
  values: Map<string, string | Map<string, string>>;
  problems: string[];
}

const KEY = /^([A-Za-z0-9_.-]+):(?:[ \t]+(.*?))?[ \t]*$/;

/** One scalar of the front matter: plain, single- or double-quoted; `null` with a problem for anything else. */
function scalar(raw: string, where: string, problems: string[]): string | null {
  if (raw.startsWith('"')) {
    try {
      const value: unknown = JSON.parse(raw);
      if (typeof value === 'string') return value;
    } catch {
      /* below */
    }
    problems.push(`${where}: a double-quoted value this check cannot read`);
    return null;
  }
  if (raw.startsWith("'")) {
    const inner = raw.slice(1, -1);
    if (raw.length >= 2 && raw.endsWith("'") && !inner.replace(/''/g, '').includes("'")) return inner.replace(/''/g, "'");
    problems.push(`${where}: a single-quoted value this check cannot read`);
    return null;
  }
  if (/^[[{>|&*!%@`]/.test(raw) || / #|: /.test(raw) || raw.endsWith(':')) {
    problems.push(`${where}: write the value as a plain or quoted string (block, flow and tagged values are not read here)`);
    return null;
  }
  if (/^(true|false|yes|no|on|off|null|~|[-+]?(\d[\d_]*(\.\d*)?|\.\d+)([eE][-+]?\d+)?|0x[0-9a-fA-F]+|0o[0-7]+)$/i.test(raw)) {
    problems.push(`${where}: ${raw} is not read as a string (a number, a boolean or null): quote it`);
    return null;
  }
  return raw;
}

/**
 * Reads the front matter of a skill file: `key: value` lines, and maps one level deep (`metadata:` with indented
 * `key: value` lines under it). Values are plain, single- or double-quoted strings. Reports duplicate keys and what it
 * does not read (block scalars, lists, deeper nesting). `null` when the file has no front matter.
 */
export function readFrontmatter(text: string): Frontmatter | null {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!match) return null;
  const values = new Map<string, string | Map<string, string>>();
  const problems: string[] = [];
  let map: Map<string, string> | null = null;
  let mapKey = '';
  for (const line of match[1]!.split(/\r?\n/)) {
    if (!line.trim() || /^\s*#/.test(line)) continue;
    const indented = /^[ \t]+/.test(line);
    const kv = KEY.exec(line.trim());
    if (!kv) {
      problems.push(`front matter: "${line.trim().slice(0, 40)}" is not a key: value line`);
      continue;
    }
    const [, key, raw = ''] = kv as unknown as [string, string, string | undefined];
    if (indented) {
      if (!map) {
        problems.push(`front matter: ${key} is indented under a key that has a value`);
        continue;
      }
      if (map.has(key)) problems.push(`front matter: ${mapKey}.${key} is given twice`);
      if (!raw) {
        problems.push(`front matter: ${mapKey}.${key} has no value (maps go one level deep)`);
        continue;
      }
      const value = scalar(raw, `${mapKey}.${key}`, problems);
      if (value !== null) map.set(key, value);
      continue;
    }
    if (values.has(key)) problems.push(`front matter: ${key} is given twice`);
    if (!raw) {
      map = new Map();
      mapKey = key;
      values.set(key, map);
      continue;
    }
    map = null;
    const value = scalar(raw, key, problems);
    if (value !== null) values.set(key, value);
  }
  return { values, problems };
}

// ---- the checks -------------------------------------------------------------------------------------------------------

const PLUGIN_NAME = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/;
const SKILL_NAME = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const LANGUAGE_TAG = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*$/;
const blank = (value: string): boolean => !value.trim();
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Width and height of a PNG or a JPEG, with its kind; `null` when it is neither. */
export function imageSize(data: Uint8Array): { kind: 'png' | 'jpeg'; width: number; height: number } | null {
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) && bytes.toString('latin1', 12, 16) === 'IHDR') {
    return { kind: 'png', width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let at = 2;
    while (at + 9 <= bytes.length) {
      if (bytes[at] !== 0xff) return null;
      const marker = bytes[at + 1]!;
      if (marker === 0xff) {
        at++;
        continue;
      }
      const size = bytes.readUInt16BE(at + 2);
      // SOF0–SOF15, but DHT (C4), JPG (C8) and DAC (CC).
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { kind: 'jpeg', width: bytes.readUInt16BE(at + 7), height: bytes.readUInt16BE(at + 5) };
      }
      at += 2 + size;
    }
  }
  return null;
}

/** A display text of `plugin.json` (`{ "zh": …, "en": … }`): its problems. */
function multilingual(value: unknown, where: string, max: number): string[] {
  if (!isObject(value)) return [`${where} is an object of texts by language ({ "zh": …, "en": … })`];
  const problems: string[] = [];
  const entries = Object.entries(value);
  for (const [tag, text] of entries) {
    if (!LANGUAGE_TAG.test(tag)) problems.push(`${where}: "${tag}" is not a language tag (zh, en, zh-Hant, fr-FR)`);
    if (typeof text !== 'string') problems.push(`${where}.${tag} is not a string`);
    else if (length(text) > max) problems.push(`${where}.${tag} is ${length(text)} characters, more than ${max}`);
  }
  if (!entries.some(([, text]) => typeof text === 'string' && !blank(text))) problems.push(`${where} has no text`);
  return problems;
}

/** An icon a manifest names (`./…`, from `base`): its problems. */
function iconProblems(path: unknown, where: string, base: string, files: ReadonlyMap<string, () => Buffer>): string[] {
  if (typeof path !== 'string' || !path.startsWith('./')) return [`${where} is a path that starts with ./`];
  const inside = posix.normalize(posix.join(base, path.slice(2)));
  if (inside.startsWith('../') || inside === '..') return [`${where} (${path}) leaves its folder`];
  const read = files.get(inside);
  if (!read) return [`${where} names ${path}, which is not in the package`];
  const data = read();
  const size = imageSize(data);
  const problems: string[] = [];
  if (!size) problems.push(`${where} (${inside}) is not a PNG or JPEG`);
  else if (size.width !== DOUBAO_LIMITS.iconSide || size.height !== DOUBAO_LIMITS.iconSide) {
    problems.push(`${where} (${inside}) is ${size.width}×${size.height}, not ${DOUBAO_LIMITS.iconSide}×${DOUBAO_LIMITS.iconSide}`);
  }
  if (data.length > DOUBAO_LIMITS.iconBytes) problems.push(`${where} (${inside}) is ${data.length} bytes, more than ${DOUBAO_LIMITS.iconBytes}`);
  return problems;
}

/** `plugin.json`'s problems. */
function manifestProblems(files: ReadonlyMap<string, () => Buffer>): string[] {
  const read = files.get('plugin.json');
  if (!read) return ['plugin.json is missing at the top of the package'];
  let manifest: unknown;
  try {
    manifest = JSON.parse(read().toString('utf8'));
  } catch {
    return ['plugin.json is not JSON'];
  }
  if (!isObject(manifest)) return ['plugin.json is not a JSON object'];
  const problems: string[] = [];
  const { name, description, version, extensions } = manifest;
  if (typeof name !== 'string' || !name) problems.push('plugin.json: name is missing');
  else if (length(name) > DOUBAO_LIMITS.pluginName || !PLUGIN_NAME.test(name) || name.includes('--') || name.includes('..')) {
    problems.push(`plugin.json: name "${name}" is not 1–64 lowercase letters, digits, - and . (starting and ending with a letter or digit, no -- or ..)`);
  }
  if (description !== undefined) {
    if (typeof description !== 'string') problems.push('plugin.json: description is not a string');
    else if (length(description) > DOUBAO_LIMITS.pluginDescription) problems.push(`plugin.json: description is ${length(description)} characters, more than ${DOUBAO_LIMITS.pluginDescription}`);
  }
  if (version !== undefined && (typeof version !== 'string' || !version)) problems.push('plugin.json: version is not a string');
  if (extensions === undefined) return problems;
  if (!isObject(extensions) || !Object.values(extensions).every(isObject)) return [...problems, 'plugin.json: extensions is an object of objects'];
  const doubao = extensions['com.doubao'];
  if (doubao === undefined) return problems;
  if (!isObject(doubao)) return [...problems, 'plugin.json: extensions["com.doubao"] is not an object'];
  if (doubao.displayName !== undefined) problems.push(...multilingual(doubao.displayName, 'plugin.json: com.doubao displayName', DOUBAO_LIMITS.displayName));
  if (doubao.displayDescription !== undefined) problems.push(...multilingual(doubao.displayDescription, 'plugin.json: com.doubao displayDescription', DOUBAO_LIMITS.displayDescription));
  if (doubao.icon !== undefined) problems.push(...iconProblems(doubao.icon, 'plugin.json: com.doubao icon', '', files));
  if (doubao.chatIcon !== undefined) problems.push(...iconProblems(doubao.chatIcon, 'plugin.json: com.doubao chatIcon', '', files));
  const platforms = doubao.pluginVisiblePlatforms;
  if (platforms !== undefined && (!Array.isArray(platforms) || !platforms.every((p) => p === 'pc' || p === 'web' || p === 'mobile'))) {
    problems.push('plugin.json: com.doubao pluginVisiblePlatforms lists only "pc", "web" and "mobile"');
  }
  return problems;
}

/** `mcp.json`'s problems: Doubao takes remote HTTPS servers only. */
function mcpProblems(files: ReadonlyMap<string, () => Buffer>): string[] {
  const read = files.get('mcp.json');
  if (!read) return [];
  let config: unknown;
  try {
    config = JSON.parse(read().toString('utf8'));
  } catch {
    return ['mcp.json is not JSON'];
  }
  if (!isObject(config) || !isObject(config.mcpServers)) return ['mcp.json: mcpServers is missing'];
  const problems: string[] = [];
  for (const [key, server] of Object.entries(config.mcpServers)) {
    const where = `mcp.json: ${key}`;
    if (!isObject(server)) {
      problems.push(`${where} is not an object`);
      continue;
    }
    if (server.type !== 'streamable-http' && server.type !== 'sse') problems.push(`${where}: type is "streamable-http" or "sse" (Doubao runs no local server)`);
    let url: URL | null = null;
    try {
      url = typeof server.url === 'string' ? new URL(server.url) : null;
    } catch {
      url = null;
    }
    if (!url) {
      problems.push(`${where}: url is not an address`);
      continue;
    }
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:') problems.push(`${where}: ${url.origin} is not https`);
    if (host === 'localhost' || host.endsWith('.localhost') || /^127\./.test(host) || host === '[::1]' || host === '0.0.0.0') problems.push(`${where}: ${url.origin} is this computer, which Doubao does not reach`);
    if (url.username || url.password || url.hash) problems.push(`${where}: the url carries a user name, password or fragment`);
  }
  return problems;
}

/** The problems of every `skills/<name>/SKILL.md`, and of files in `skills/` outside a skill. */
function skillProblems(files: ReadonlyMap<string, () => Buffer>): string[] {
  const problems: string[] = [];
  const folders = new Set<string>();
  for (const path of files.keys()) {
    if (!path.startsWith('skills/')) continue;
    const parts = path.split('/');
    if (parts.length < 3) problems.push(`${path}: a file in skills/ belongs in a skill's folder (skills/<name>/)`);
    else folders.add(parts[1]!);
  }
  for (const folder of [...folders].sort()) {
    const file = `skills/${folder}/SKILL.md`;
    const read = files.get(file);
    if (!read) {
      problems.push(`skills/${folder}/ has no SKILL.md`);
      continue;
    }
    const front = readFrontmatter(read().toString('utf8'));
    if (!front) {
      problems.push(`${file} has no front matter (--- … ---)`);
      continue;
    }
    problems.push(...front.problems.map((p) => `${file}: ${p}`));
    const { values } = front;
    for (const key of values.keys()) if (key !== 'name' && key !== 'description' && key !== 'metadata') problems.push(`${file}: ${key} is not a key Doubao's skills take (name, description, metadata)`);
    const name = values.get('name');
    if (typeof name !== 'string') problems.push(`${file}: name is missing`);
    else {
      if (name !== folder) problems.push(`${file}: name "${name}" is not its folder's name "${folder}"`);
      if (length(name) > 64 || !SKILL_NAME.test(name) || name.includes('--')) problems.push(`${file}: name "${name}" is not 1–64 lowercase letters, digits and - (no -- , not at either end)`);
    }
    const description = values.get('description');
    if (typeof description !== 'string' || blank(description)) problems.push(`${file}: description is missing`);
    else if (length(description) > DOUBAO_LIMITS.skillDescription) problems.push(`${file}: description is ${length(description)} characters, more than ${DOUBAO_LIMITS.skillDescription}`);
    const metadata = values.get('metadata');
    if (!(metadata instanceof Map)) {
      problems.push(`${file}: metadata (display_name, display_description) is missing`);
      continue;
    }
    const displayName = metadata.get('display_name');
    if (displayName === undefined || blank(displayName)) problems.push(`${file}: metadata.display_name is missing`);
    else if (length(displayName) > DOUBAO_LIMITS.displayName) problems.push(`${file}: metadata.display_name is ${length(displayName)} characters, more than ${DOUBAO_LIMITS.displayName}`);
    const displayDescription = metadata.get('display_description');
    if (displayDescription === undefined || blank(displayDescription)) problems.push(`${file}: metadata.display_description is missing`);
    else if (length(displayDescription) > DOUBAO_LIMITS.displayDescription) {
      problems.push(`${file}: metadata.display_description is ${length(displayDescription)} characters, more than ${DOUBAO_LIMITS.displayDescription}`);
    }
    const icon = metadata.get('icon');
    if (icon !== undefined) problems.push(...iconProblems(icon, `${file}: metadata.icon`, `skills/${folder}`, files));
  }
  return problems;
}

/** Paths Doubao refuses at upload (hooks, the app module) or drops (a CLI connector), as problems. */
function refusedPaths(paths: readonly string[]): string[] {
  const problems: string[] = [];
  const say = (prefix: string, why: string): void => {
    if (paths.some((path) => path === prefix || path.startsWith(`${prefix}/`))) problems.push(`${prefix}: ${why}`);
  };
  say('com.doubao/hooks', 'Doubao refuses hooks in a plugin it is given');
  say('com.doubao/hooks.json', 'Doubao refuses hooks in a plugin it is given');
  say('hooks', 'Doubao refuses hooks in a plugin it is given');
  say('hooks.json', 'Doubao refuses hooks in a plugin it is given');
  say('com.doubao/app', 'Doubao refuses the app module in a plugin it is given');
  say('com.doubao/cli.json', 'Doubao drops a CLI connector from a plugin it is given');
  return problems;
}

/** Whether a zip entry is a symbolic link (Unix mode in its external attributes). */
const isLink = (entry: ZipEntry): boolean => entry.madeBy >> 8 === 3 && ((entry.externalAttributes >>> 16) & 0o170000) === 0o120000;

/**
 * Everything wrong with a Doubao plugin ZIP, as lines `<where>: <what>` (none: Doubao takes it): its size and number
 * of entries, each file's size and path, `plugin.json` (name, description, the `com.doubao` display texts and icon),
 * `mcp.json` (remote HTTPS servers only), every skill's SKILL.md front matter, and the files Doubao refuses or drops.
 */
export function doubaoZipProblems(zip: Uint8Array): string[] {
  const problems: string[] = [];
  let entries: ZipEntry[];
  try {
    const directory = zipEntries(zip);
    entries = directory.entries;
    if (directory.declared !== entries.length) problems.push(`the zip says it has ${directory.declared} entries but ${entries.length} can be read`);
  } catch (error) {
    return [`the package is not a zip: ${(error as Error).message}`];
  }
  if (zip.byteLength > DOUBAO_LIMITS.zipBytes) problems.push(`the zip is ${zip.byteLength} bytes, more than ${DOUBAO_LIMITS.zipBytes}`);
  if (entries.length > DOUBAO_LIMITS.entries) problems.push(`the zip has ${entries.length} entries, more than ${DOUBAO_LIMITS.entries}`);
  const files = new Map<string, () => Buffer>();
  for (const entry of entries) {
    const name = entry.name;
    const parts = name.replace(/\/$/, '').split('/');
    if (!name || name.startsWith('/') || name.includes('\\') || /^[A-Za-z]:/.test(name) || parts.some((part) => part === '..' || part === '.' || part === '')) {
      problems.push(`${name || '(no name)'}: not a plain relative path`);
      continue;
    }
    if (name.endsWith('/')) continue;
    if (isLink(entry)) {
      problems.push(`${name}: a symbolic link (Doubao packs plain files)`);
      continue;
    }
    if (entry.flags & 1) problems.push(`${name}: encrypted`);
    if (entry.size > DOUBAO_LIMITS.fileBytes) problems.push(`${name}: ${entry.size} bytes, more than ${DOUBAO_LIMITS.fileBytes}`);
    if (files.has(name)) problems.push(`${name}: in the zip twice`);
    files.set(name, () => unpackEntrySync(zip, entry, Math.max(entry.size, DOUBAO_LIMITS.fileBytes) + 1));
  }
  const readable = new Map<string, () => Buffer>();
  for (const [name, read] of files) {
    readable.set(name, () => {
      try {
        return read();
      } catch (error) {
        throw new Error(`${name} cannot be read from the zip: ${(error as Error).message}`);
      }
    });
  }
  try {
    problems.push(...refusedPaths([...files.keys()]), ...manifestProblems(readable), ...mcpProblems(readable), ...skillProblems(readable));
  } catch (error) {
    problems.push((error as Error).message);
  }
  return problems;
}

/** Names the package never carries, at any depth. */
const JUNK = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);
/** The date every file of the package has, so the same folder zips to the same bytes. */
const ZIP_DATE = new Date(2000, 0, 1, 0, 0, 0);

/**
 * The ZIP of a plugin folder: its files at the top of the ZIP (`plugin.json`, `skills/…`), sorted, with their
 * permissions and one date; `.DS_Store` and the like left out. Throws on a symbolic link (Doubao packs plain files).
 */
export async function doubaoZipBytes(dir: string): Promise<Buffer> {
  const entries: ArchiveEntry[] = [];
  const walk = async (folder: string, rel: string): Promise<void> => {
    const names = (await readdir(folder)).sort();
    for (const name of names) {
      if (JUNK.has(name)) continue;
      const file = join(folder, name);
      const inner = rel ? `${rel}/${name}` : name;
      const info = await lstat(file);
      if (info.isSymbolicLink()) throw new Error(`${inner} is a symbolic link: the Doubao package holds plain files only`);
      if (info.isDirectory()) await walk(file, inner);
      else if (info.isFile()) entries.push({ name: inner, file, size: info.size, mode: info.mode & 0o777, mtime: ZIP_DATE });
    }
  };
  await walk(dir, '');
  return zipBytes(entries);
}

/** Everything wrong with a Doubao plugin folder: the problems of its ZIP ({@link doubaoZipProblems}). */
export async function doubaoFolderProblems(dir: string): Promise<string[]> {
  let zip: Buffer;
  try {
    zip = await doubaoZipBytes(dir);
  } catch (error) {
    return [(error as Error).message];
  }
  return doubaoZipProblems(zip);
}

/**
 * Zips a Doubao plugin folder to `out` (through a temp file beside it, so a failure leaves nothing), after checking it:
 * throws, listing every problem, when Doubao would not take it ({@link doubaoZipProblems}).
 */
export async function writeDoubaoZip(dir: string, out: string): Promise<{ file: string; files: number; bytes: number }> {
  const zip = await doubaoZipBytes(dir);
  const problems = doubaoZipProblems(zip);
  if (problems.length) throw new Error(`The Doubao plugin in ${dir} is not one Doubao takes:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  const temp = join(dirname(out), `.${basename(out)}.${process.pid}.tmp`);
  try {
    await writeFile(temp, zip);
    await rename(temp, out);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
  return { file: out, files: zipEntries(zip).entries.length, bytes: zip.length };
}
