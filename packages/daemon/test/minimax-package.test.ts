/**
 * The checks of a MiniMax Code plugin (`src/minimax-package.ts`), rule by rule: a plugin made of `plugins/minimax`'s own
 * files and a small skill passes; each change below breaks one of the rules MiniMax Code 3.1.24 loads a local plugin
 * by, and is reported. (The plugin the build writes, checked whole, is in minimax-plugin.test.ts.)
 */

import { tempDir } from './helpers.ts';
import assert from 'node:assert/strict';
import { cpSync, existsSync, linkSync, mkdirSync, readFileSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { MINIMAX_LIMITS, MINIMAX_MANIFEST, miniMaxPluginProblems, portablePathProblem } from '../src/minimax-package.ts';

const SOURCE = resolve(import.meta.dirname, '..', '..', '..', 'plugins', 'minimax');
const SKILL = '---\nname: open-artifacts\ndescription: Make an artifact.\n---\n\n# Open Artifacts\n';

/** A plugin MiniMax loads: `plugins/minimax`'s own files, a skill and its launcher. */
function plugin(): string {
  const dir = join(tempDir('open-artifacts-minimax-check-'), 'open-artifacts');
  cpSync(SOURCE, dir, { recursive: true, filter: (path) => !/[/\\](src|test|README[^/\\]*)$/.test(path.slice(SOURCE.length)) });
  mkdirSync(join(dir, 'skills', 'open-artifacts', 'scripts'), { recursive: true });
  writeFileSync(join(dir, 'skills', 'open-artifacts', 'SKILL.md'), SKILL);
  writeFileSync(join(dir, 'skills', 'open-artifacts', 'scripts', 'open-artifacts.mjs'), '#!/usr/bin/env node\n');
  return dir;
}

type Json = Record<string, any>;
/** Changes the JSON file `file` of `dir`. */
function edit(dir: string, file: string, change: (value: Json) => void): void {
  const path = join(dir, ...file.split('/'));
  const value = JSON.parse(readFileSync(path, 'utf8')) as Json;
  change(value);
  writeFileSync(path, JSON.stringify(value, null, 2));
}
const manifest = (change: (value: Json) => void) => (dir: string) => edit(dir, MINIMAX_MANIFEST, change);
const mcp = (change: (server: Json, file: Json) => void) => (dir: string) => edit(dir, 'open-artifacts.mcp.json', (file) => change(file.mcpServers['open-artifacts'], file));
const stopHook = (change: (handler: Json, file: Json) => void) => (dir: string) => edit(dir, 'hooks/hooks.json', (file) => change(file.hooks.Stop[0].hooks[0], file));
/** Writes `size` bytes of nothing at `file` (a sparse file where the file system has them). */
function sized(path: string, size: number): void {
  writeFileSync(path, '');
  truncateSync(path, size);
}

/** Asserts that `change` makes the plugin break a rule, reported as a problem matching `expected`. */
function breaks(change: (dir: string) => void, expected: RegExp): void {
  const dir = plugin();
  change(dir);
  const problems = miniMaxPluginProblems(dir);
  assert.ok(
    problems.some((problem) => expected.test(problem)),
    `expected a problem matching ${expected}, got:\n${problems.join('\n') || '(none)'}`,
  );
}

test('a plugin of plugins/minimax’s files and a skill has no problem', () => {
  assert.deepEqual(miniMaxPluginProblems(plugin()), []);
  const missing = join(tempDir(), 'nothing');
  assert.deepEqual(miniMaxPluginProblems(missing), [`${missing} is not there`]);
});

test('the folder’s limits: files, entries, the size of a file and of the whole', () => {
  breaks((dir) => {
    mkdirSync(join(dir, 'many'));
    for (let i = 0; i <= MINIMAX_LIMITS.files; i++) writeFileSync(join(dir, 'many', `f${i}.txt`), '');
  }, /the plugin has \d+ files, more than 1024/);
  breaks((dir) => {
    for (let i = 0; i <= MINIMAX_LIMITS.entries; i++) mkdirSync(join(dir, 'skills', `d${i}`));
  }, /the plugin has \d+ entries \(files and folders\), more than 2048/);
  breaks((dir) => sized(join(dir, 'assets', 'big.bin'), MINIMAX_LIMITS.fileBytes + 1), /^assets\/big\.bin: 16777217 bytes, more than 16777216$/);
  breaks((dir) => {
    for (let i = 0; i < 5; i++) sized(join(dir, 'assets', `part${i}.bin`), 14 * 1024 * 1024);
  }, /the plugin is \d+ bytes, more than 67108864/);
});

test('every path portable: ASCII, plain segments, within the lengths, no device name', () => {
  breaks((dir) => writeFileSync(join(dir, 'assets', 'ícone.png'), 'x'), /^assets\/ícone\.png: not a portable path \(not ASCII\)$/);
  breaks((dir) => writeFileSync(join(dir, 'assets', 'my icon.png'), 'x'), /^assets\/my icon\.png: not a portable path \("my icon\.png" is not letters/);
  breaks((dir) => writeFileSync(join(dir, 'assets', 'a+b.png'), 'x'), /a\+b\.png: not a portable path/);
  // Names Windows cannot hold, and lengths, by the rule alone.
  assert.match(portablePathProblem('assets/aux.png')!, /device name on Windows/);
  assert.match(portablePathProblem('CON')!, /device name on Windows/);
  assert.match(portablePathProblem('lpt9.txt')!, /device name on Windows/);
  assert.equal(portablePathProblem('console.txt'), null, 'only the name before the first dot counts');
  assert.match(portablePathProblem('assets/icon.')!, /not ending with \./);
  assert.match(portablePathProblem('a//b')!, /empty, \. or \.\. segment/);
  assert.match(portablePathProblem('a/../b')!, /empty, \. or \.\. segment/);
  assert.match(portablePathProblem('a\\b')!, /backslash/);
  assert.match(portablePathProblem('/abs')!, /absolute/);
  assert.match(portablePathProblem('C:/abs')!, /absolute/);
  assert.match(portablePathProblem('a\tb')!, /control character/);
  assert.match(portablePathProblem('x'.repeat(MINIMAX_LIMITS.segmentBytes + 1))!, /longer than 128 bytes/);
  assert.equal(portablePathProblem('x'.repeat(MINIMAX_LIMITS.segmentBytes)), null);
  assert.match(portablePathProblem(Array.from({ length: 5 }, () => 'x'.repeat(110)).join('/'))!, /longer than 512 bytes/);
  assert.match(portablePathProblem(Array.from({ length: MINIMAX_LIMITS.segments + 1 }, () => 'd').join('/'))!, /more than 16 segments/);
  assert.equal(portablePathProblem(Array.from({ length: MINIMAX_LIMITS.segments }, () => 'd').join('/')), null);
  assert.equal(portablePathProblem('.minimax-plugin/plugin.json'), null);
});

test('no two paths that differ only in case (where the file system can hold both)', () => {
  const dir = plugin();
  writeFileSync(join(dir, 'assets', 'Icon.png'), 'x');
  if (existsSync(join(dir, 'assets', 'icon.png')) && readFileSync(join(dir, 'assets', 'icon.png'), 'utf8') === 'x') return; // one file: a case-insensitive file system
  assert.ok(miniMaxPluginProblems(dir).some((problem) => /^assets\/icon\.png: differs from assets\/Icon\.png only in case$/.test(problem)));
});

test('plain files and folders only: no symbolic link, no hard link', () => {
  breaks((dir) => linkSync(join(dir, 'hooks', 'hooks.json'), join(dir, 'hooks', 'copy.json')), /^hooks\/copy\.json: a hard link/);
  if (process.platform !== 'win32') breaks((dir) => symlinkSync('icon.png', join(dir, 'assets', 'link.png')), /^assets\/link\.png: a symbolic link/);
});

test('the manifest: no plugin.json at the root, MiniMax’s own manifest with every field it asks for', () => {
  breaks((dir) => writeFileSync(join(dir, 'plugin.json'), '{}'), /^plugin\.json: MiniMax reads a plugin\.json at the root/);
  breaks((dir) => rmSync(join(dir, '.minimax-plugin'), { recursive: true }), /^\.minimax-plugin\/plugin\.json is not in the plugin$/);
  breaks((dir) => writeFileSync(join(dir, '.minimax-plugin', 'plugin.json'), '{ not json'), /plugin\.json is not JSON$/);
  breaks((dir) => writeFileSync(join(dir, '.minimax-plugin', 'plugin.json'), `\ufeff${readFileSync(join(dir, '.minimax-plugin', 'plugin.json'), 'utf8')}`), /starts with a byte order mark/);
  breaks(manifest((m) => (m.schemaVersion = 2)), /schemaVersion is not 1/);
  breaks(manifest((m) => (m.name = 'Open Artifacts')), /name "Open Artifacts" is not lowercase/);
  breaks(manifest((m) => (m.name = 'a'.repeat(81))), /is not lowercase letters and digits/);
  breaks(manifest((m) => (m.version = '1.0')), /version "1\.0" is not a semantic version/);
  breaks(manifest((m) => delete m.description), /description is missing/);
  breaks(manifest((m) => (m.author = { name: 'Open Artifacts' })), /author is missing \(a string\)/);
  breaks(manifest((m) => (m.displayName = ' ')), /displayName is not a string with text/);
  breaks(manifest((m) => (m.icon = 'assets/icon.svg')), /icon "assets\/icon\.svg" is not the path of a \.png/);
  breaks(manifest((m) => (m.icon = 'assets/missing.png')), /icon names assets\/missing\.png, which is not in the plugin/);
  breaks(manifest((m) => (m.darkIcon = '../icon.png')), /darkIcon "\.\.\/icon\.png" is not the path/);
  breaks(manifest((m) => (m.category = 'Tooling')), /category is not one of Office, Studio/);
  breaks(manifest((m) => m.exampleQueries.push('A fourth')), /4 example queries, more than 3/);
  breaks(manifest((m) => (m.exampleQueries[0] = ' ')), /an example query is blank/);
  breaks(manifest((m) => (m.exampleQueries[0] = 'x'.repeat(MINIMAX_LIMITS.exampleQuery + 1))), /an example query is longer than 4096 characters/);
  breaks(manifest((m) => (m.homepage = 'https://example.com')), /homepage is not a field MiniMax reads/);
  breaks(manifest((m) => (m.hostCapabilities = [])), /a plugin cannot name hostCapabilities/);
  breaks(manifest((m) => (m.mcpServers = ['open-artifacts.json'])), /mcpServers names "open-artifacts\.json", not a path of the form/);
  breaks(manifest((m) => (m.skills = ['open-artifacts/SKILL.md'])), /skills names "open-artifacts\/SKILL\.md", not a path of the form/);
  breaks(manifest((m) => (m.hooks = ['hooks/hooks.json', 'hooks/hooks.json'])), /hooks names a path twice/);
  breaks(manifest((m) => (m.apps = 'none')), /apps is not a list of paths/);
  breaks(manifest((m) => (m.hooks = ['../hooks.json'])), /hooks names "\.\.\/hooks\.json", not a path of the form/);
  breaks(manifest((m) => (m.agents = ['agents/helper.md'])), /names agents\/helper\.md, which is not in the plugin/);
  breaks(
    manifest((m) => {
      m.mcpServers = [];
      m.skills = [];
      delete m.hooks;
    }),
    /names nothing for MiniMax to load/,
  );
  // `Tools`, retired, is still read (as `Other`).
  const dir = plugin();
  manifest((m) => (m.category = 'Tools'))(dir);
  assert.deepEqual(miniMaxPluginProblems(dir), []);
});

test('an MCP file: its fields, a stdio server MiniMax starts, args from the plugin’s folder that are there', () => {
  breaks(mcp((_, file) => (file.version = 1)), /version is not a field of MiniMax's MCP file/);
  breaks(mcp((_, file) => (file.schemaVersion = 2)), /open-artifacts\.mcp\.json: schemaVersion is not 1/);
  breaks(mcp((_, file) => (file.mcpServers = {})), /mcpServers names no server/);
  breaks(
    mcp((server, file) => {
      file.mcpServers = { 'Open Artifacts': server };
    }),
    /Open Artifacts: the name is not lowercase/,
  );
  breaks(mcp((server) => (server.type = 'http')), /type is not "stdio", "streamable-http" or "sse"/);
  breaks(mcp((server) => delete server.type), /type is not "stdio"/);
  breaks(mcp((server) => (server.command = '/usr/local/bin/node')), /command "\/usr\/local\/bin\/node" is a path/);
  breaks(mcp((server) => (server.command = 'bin\\node')), /is a path/);
  breaks(mcp((server) => delete server.command), /command is missing/);
  breaks(mcp((server) => (server.args[0] = '/opt/open-artifacts.mjs')), /the argument "\/opt\/open-artifacts\.mjs" is an absolute path/);
  breaks(mcp((server) => (server.args[0] = 'C:\\open-artifacts.mjs')), /is an absolute path/);
  breaks(mcp((server) => (server.args[0] = './scripts/open-artifacts.mjs')), /the argument "\.\/scripts\/open-artifacts\.mjs" names scripts\/open-artifacts\.mjs, which is not in the plugin/);
  breaks(mcp((server) => (server.args[0] = '../open-artifacts.mjs')), /the argument "\.\.\/open-artifacts\.mjs" leaves the plugin folder/);
  breaks(mcp((server) => (server.timeout = 1.5)), /timeout is not a whole number of milliseconds/);
  breaks(mcp((server) => (server.cwd = '.')), /cwd is not a field of a stdio server/);
  breaks(mcp((server) => (server.oauth = {})), /oauth \(MiniMax's format declares no MCP authorization\)/);
  breaks(mcp((server) => (server.env = { PORT: 1 })), /env is not strings by name/);
  breaks(mcp((server) => (server.tools = [{ name: 'Artifact' }, { name: 'Artifact' }])), /the tool Artifact is named twice/);
  breaks(mcp((server) => (server.tools = [{ name: 'Artifact', title: 'x' }])), /a tool is not \{ name, description, inputSchema \}/);
  breaks(
    mcp((_, file) => (file.mcpServers = { 'open-artifacts': { type: 'sse', url: 'file:///x' } })),
    /url is not an http or https address/,
  );
  breaks(
    (dir) => {
      cpSync(join(dir, 'open-artifacts.mcp.json'), join(dir, 'second.mcp.json'));
      manifest((m) => m.mcpServers.push('second.mcp.json'))(dir);
    },
    /the MCP server open-artifacts is named in two files/,
  );
});

test('the hooks: events MiniMax runs, command handlers with a timeout from 1 to 10 seconds, and nothing MiniMax refuses', () => {
  breaks(stopHook((handler) => (handler.timeout = 30)), /^hooks\/hooks\.json: Stop: timeout 30 is not a whole number of seconds from 1 to 10 \(MiniMax drops the handler\)$/);
  breaks(stopHook((handler) => (handler.timeout = 0)), /timeout 0 is not a whole number/);
  breaks(stopHook((handler) => (handler.timeout = '10')), /timeout "10" is not a whole number/);
  breaks(stopHook((handler) => (handler.timeout = 2.5)), /timeout 2\.5 is not/);
  breaks(stopHook((handler) => (handler.args = ['hook'])), /Stop: args \(MiniMax's own format refuses it/);
  breaks(stopHook((handler) => (handler.shell = 'bash')), /Stop: shell \(MiniMax's own format refuses it/);
  breaks(stopHook((handler) => (handler.if = 'Bash(*)')), /Stop: if \(MiniMax's own format refuses it/);
  breaks(stopHook((handler) => (handler.async = true)), /Stop: async \(MiniMax's own format refuses it/);
  breaks(stopHook((handler) => (handler.statusMessage = 'Working')), /statusMessage is not a field MiniMax reads/);
  breaks(stopHook((handler) => (handler.type = 'prompt')), /type is not "command"/);
  breaks(stopHook((handler) => delete handler.command), /Stop: command is missing/);
  breaks(stopHook((handler) => (handler.command = 'node "${OPEN_ARTIFACTS_HOME}/x.mjs"')), /\$\{OPEN_ARTIFACTS_HOME\} in command is not a variable a MiniMax hook has/);
  breaks(stopHook((handler) => (handler.command = 'node "${MINIMAX_PLUGIN_ROOT}/scripts/open-artifacts.mjs" hook Stop')), /command runs \$\{MINIMAX_PLUGIN_ROOT\}\/scripts\/open-artifacts\.mjs, which is not in the plugin/);
  breaks(stopHook((_, file) => (file.hooks.Notification = file.hooks.Stop)), /Notification is not an event MiniMax runs/);
  breaks(stopHook((_, file) => (file.hooks.Stop[0].matcher = ' ')), /the matcher " " is not one MiniMax takes/);
  breaks(stopHook((_, file) => (file.hooks.Stop = [{ command: 'x' }])), /Stop: an entry has no hooks list/);
  breaks(stopHook((_, file) => (file.hooks = [])), /hooks is not an object of events/);
  breaks(stopHook((handler, file) => (file.hooks.Stop = Array.from({ length: MINIMAX_LIMITS.hookHandlers + 1 }, () => ({ hooks: [handler] })))), /the hooks have \d+ handlers, more than 64/);
  // What MiniMax does take: a `*` matcher, a timeout of 1, the Windows command, a placeholder for a file that is there.
  const dir = plugin();
  stopHook((handler, file) => {
    file.hooks.Stop[0].matcher = '*';
    handler.timeout = 1;
    handler.commandWindows = 'node "${CLAUDE_PLUGIN_ROOT}\\skills\\open-artifacts\\scripts\\open-artifacts.mjs" hook Stop';
  })(dir);
  assert.deepEqual(miniMaxPluginProblems(dir), []);
});

test('each skill: front matter whose name is its folder’s, a description, no byte order mark', () => {
  const skill = (text: string) => (dir: string) => writeFileSync(join(dir, 'skills', 'open-artifacts', 'SKILL.md'), text);
  breaks(skill(SKILL.replace('name: open-artifacts', 'name: artifacts')), /^skills\/open-artifacts\/SKILL\.md: name "artifacts" is not its folder's name "open-artifacts"$/);
  breaks(skill(SKILL.replace('description: Make an artifact.\n', '')), /SKILL\.md: description is missing/);
  breaks(skill('# Open Artifacts\n'), /SKILL\.md has no front matter/);
  breaks(skill(`\ufeff${SKILL}`), /SKILL\.md starts with a byte order mark/);
  breaks((dir) => rmSync(join(dir, 'skills', 'open-artifacts', 'SKILL.md')), /^skills\/open-artifacts\/SKILL\.md is not in the plugin$/);
});
