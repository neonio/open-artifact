/**
 * MiniMax Code: where it is (its `.app`, else its data folder: `$MINIMAX_DATA_DIR`, `$MAVIS_DATA_DIR`, the folder its
 * settings moved it to, `~/.minimax`), what the engine finds in its plugins folder (installed here, copied by hand,
 * outdated, newer, a link it skips, another plugin, Open Artifacts under another folder's name), and what an action does
 * there: the light plugin copied whole with its install mark, built and set aside in the data folder (MiniMax Code
 * loads every folder of `plugins/`, dot folders too), put back when it does not work; and the steps by hand.
 */

import { canSymlink, fakeMiniMaxPlugin, filesUnder, manifestAt, world, writeJsonAt } from './agent-apps-helpers.ts';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync } from 'node:fs';
import { cp } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { test } from 'node:test';
import { agentText, type AgentAppStatus, type AgentGuide } from '../src/agent-apps/contract.ts';
import type { AgentsContext } from '../src/agent-apps/context.ts';
import { guideFor, inspect, runAgentAction } from '../src/agent-apps/engine.ts';
import { miniMaxDataDir } from '../src/agent-apps/drivers/minimax.ts';
import { readLedger } from '../src/agent-apps/ledger.ts';
import { driverOf } from '../src/agent-apps/registry.ts';
import type { World } from './agent-apps-helpers.ts';

const MANIFEST = join('.minimax-plugin', 'plugin.json');
const codes = (status: AgentAppStatus): string[] => status.notes.map((note) => note.code);
const stepCodes = (guide: AgentGuide): string[] => guide.steps.map((step) => step.code);
const statusOf = async (ctx: AgentsContext): Promise<AgentAppStatus> => (await inspect(ctx, driverOf('minimax')!)).status;
/** `~/.minimax`, its data folder when nothing names another. */
const dataOf = (w: World): string => join(w.userHome, '.minimax');
const pluginsOf = (w: World): string => join(dataOf(w), 'plugins');
/** A folder's entries, sorted (`[]`: not there). */
const entries = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).sort() : []);
/** The folders an install builds and sets aside: `.open-artifacts.next-…`, `.open-artifacts.old-…`. */
const staged = (dir: string): string[] => entries(dir).filter((name) => /^\.open-artifacts\.(?:next|old)-/.test(name));

/** A context on macOS whose Applications folder holds `MiniMax Code.app`. */
function onMac(w: World, ctx: AgentsContext = w.ctx): AgentsContext {
  const apps = join(w.userHome, '..', 'Applications');
  mkdirSync(join(apps, 'MiniMax Code.app'), { recursive: true });
  return { ...ctx, platform: 'darwin', appDirs: [apps] };
}

// ---- where it is

test('minimax: found by its .app (macOS) or by its data folder; nothing changed while it is not here', async () => {
  const w = world();
  const none = await statusOf(w.ctx);
  assert.deepEqual([none.app.found, none.method, none.title, none.actions, codes(none)], [false, 'copy', 'MiniMax Code', [], ['app-not-found']]);
  assert.equal((await runAgentAction(w.ctx, 'minimax', 'install')).error?.code, 'not_available');
  assert.equal(existsSync(dataOf(w)), false);

  const ctx = onMac(w);
  const found = await statusOf(ctx);
  assert.deepEqual(found.app, { found: true, by: 'bundle', cli: null, bundle: posix.join(ctx.appDirs[0]!, 'MiniMax Code.app') });
  assert.deepEqual([found.plugin.state, found.actions, codes(found)], ['absent', ['install'], []]);

  // Its data folder alone (Windows, Linux, or the .app elsewhere).
  mkdirSync(dataOf(w));
  for (const platform of ['linux', 'win32'] as const) {
    const there = await statusOf({ ...w.ctx, platform });
    assert.deepEqual([there.app.by, there.actions], ['config', ['install']], platform);
  }
  assert.deepEqual(w.calls, []);
});

test('minimax: its data folder is $MINIMAX_DATA_DIR, else $MAVIS_DATA_DIR, else the one its settings moved it to, else ~/.minimax', async () => {
  const w = world();
  const mac: AgentsContext = { ...w.ctx, platform: 'darwin' };
  assert.equal(miniMaxDataDir(mac), dataOf(w));
  const named = join(w.userHome, 'minimax data');
  const old = join(w.userHome, 'mavis');
  assert.equal(miniMaxDataDir({ ...mac, env: { MINIMAX_DATA_DIR: ` ${named} `, MAVIS_DATA_DIR: old } }), named, 'trimmed, as the app reads it');
  assert.equal(miniMaxDataDir({ ...mac, env: { MAVIS_DATA_DIR: old } }), old, 'its old name');
  assert.equal(miniMaxDataDir({ ...mac, env: { MINIMAX_DATA_DIR: '  ', MAVIS_DATA_DIR: old } }), old, 'a blank one says nothing');
  assert.equal(miniMaxDataDir({ ...mac, env: { MINIMAX_DATA_DIR: join('relative', 'data') } }), dataOf(w), 'a relative one is not followed');

  // Moved by its settings: the desktop store names the folder it lives in.
  w.plant('minimax/moved');
  const moved = join(w.userHome, 'Data', '.minimax');
  assert.equal(miniMaxDataDir(mac), moved);
  const status = await statusOf(mac);
  assert.deepEqual([status.app.by, status.plugin.state, status.plugin.path, status.plugin.source], ['config', 'current', join(moved, 'plugins', 'open-artifacts'), 'managed']);
  assert.equal(miniMaxDataDir({ ...mac, env: { MINIMAX_DATA_DIR: named } }), named, 'a variable wins over the settings');
  assert.equal(miniMaxDataDir({ ...mac, platform: 'linux' }), dataOf(w), 'the store is looked for on macOS and Windows only');
  // The Chinese build's store, and Electron's folder on Windows.
  const cn = world();
  writeJsonAt(join(cn.userHome, 'Library', 'Application Support', 'MiniMax', 'minimax-agent-cn-config.json'), { config: { localRuntimeDataParentDir: join(cn.userHome, 'D') } });
  assert.equal(miniMaxDataDir({ ...cn.ctx, platform: 'darwin' }), join(cn.userHome, 'D', '.minimax'));
  const appData = join(cn.userHome, 'AppData', 'Roaming');
  writeJsonAt(join(appData, 'MiniMax Agent', 'minimax-agent-config.json'), { config: { localRuntimeDataParentDir: join(cn.userHome, 'E') } });
  assert.equal(miniMaxDataDir({ ...cn.ctx, platform: 'win32', env: { APPDATA: appData } }), join(cn.userHome, 'E', '.minimax'));
  writeJsonAt(join(appData, 'MiniMax Agent', 'minimax-agent-config.json'), { config: { localRuntimeDataParentDir: 'E' } });
  assert.equal(miniMaxDataDir({ ...cn.ctx, platform: 'win32', env: { APPDATA: appData } }), join(cn.userHome, '.minimax'), 'a relative one is not followed');
});

// ---- what is in its plugins folder

test('minimax: installed here (current, outdated, newer), copied by hand, another plugin in its folder', async () => {
  const w = world();
  w.plant('minimax/installed');
  const target = join(pluginsOf(w), 'open-artifacts');
  const current = await statusOf(w.ctx);
  assert.deepEqual(current.plugin, { state: 'current', version: '0.25.0', path: target, source: 'managed', legacy: null });
  assert.deepEqual([current.app.by, current.actions, codes(current)], ['config', ['uninstall', 'repair'], []]);
  const older = await statusOf(w.withVersion('0.26.0'));
  assert.deepEqual([older.plugin.state, older.actions], ['outdated', ['update', 'uninstall', 'repair']]);
  const newer = await statusOf(w.withVersion('0.24.0'));
  assert.deepEqual([newer.plugin.state, newer.actions, codes(newer)], ['newer', ['uninstall'], ['newer-than-here']]);

  // Copied by hand (MiniMax Code's import from GitHub, a copy of the build): another source, replaced only when asked.
  const hand = world();
  manifestAt(join(pluginsOf(hand), 'open-artifacts'), MANIFEST, 'open-artifacts', '0.24.0');
  const copied = await statusOf(hand.ctx);
  assert.deepEqual([copied.plugin.state, copied.plugin.source, codes(copied)], ['outdated', 'copy', ['replaces-other-source']]);
  assert.equal((await runAgentAction(hand.ctx, 'minimax', 'update')).error?.code, 'needs_replace');

  // Another plugin in its folder: left alone.
  const other = world();
  manifestAt(join(pluginsOf(other), 'open-artifacts'), MANIFEST, 'someone-else', '1.0.0');
  const foreign = await statusOf(other.ctx);
  assert.deepEqual([foreign.actions, codes(foreign)], [[], ['foreign-folder']]);
  assert.equal((await runAgentAction(other.ctx, 'minimax', 'install')).error?.code, 'foreign_folder');
  assert.deepEqual(filesUnder(join(pluginsOf(other), 'open-artifacts')), ['.minimax-plugin/plugin.json']);
});

test('minimax: Open Artifacts in another folder of its plugins folder is a note (MiniMax Code loads one plugin of a name)', async () => {
  const w = world();
  w.plant('minimax/namesake');
  const claudeCopy = join(pluginsOf(w), 'claude-code');
  const status = await statusOf(w.ctx);
  assert.equal(status.plugin.state, 'absent');
  assert.deepEqual(status.notes, [{ code: 'minimax-name-taken', args: { path: claudeCopy } }]);
  assert.equal(agentText(status.notes[0]!), `${claudeCopy} holds Open Artifacts too, and MiniMax Code loads only one plugin of a name: remove that folder.`);
  // The build's folder copied under its own name, in MiniMax Code's format: the same.
  fakeMiniMaxPlugin(join(pluginsOf(w), 'minimax'), '0.25.0');
  // A manifest MiniMax Code does not read, and another plugin: not Open Artifacts to it.
  manifestAt(join(pluginsOf(w), 'cursor'), join('.cursor-plugin', 'plugin.json'), 'open-artifacts', '0.25.0');
  manifestAt(join(pluginsOf(w), 'other'), MANIFEST, 'other', '1.0.0');
  assert.deepEqual((await statusOf(w.ctx)).notes.map((note) => note.args?.path), [claudeCopy, join(pluginsOf(w), 'minimax')]);
  // Still said once installed here.
  const installed = await runAgentAction(w.ctx, 'minimax', 'install');
  assert.equal(installed.ok, true, JSON.stringify(installed.error));
  assert.deepEqual(codes(installed.app!), ['minimax-name-taken', 'minimax-name-taken']);
});

test('minimax: a link in its plugins folder is dev, never changed, and said to be skipped; a link under another name is not read', { skip: !canSymlink && 'symbolic links need privileges here' }, async () => {
  const w = world();
  const checkout = join(w.other, 'minimax');
  fakeMiniMaxPlugin(checkout, '0.26.0');
  mkdirSync(pluginsOf(w), { recursive: true });
  const link = join(pluginsOf(w), 'open-artifacts');
  symlinkSync(checkout, link, 'dir');
  const status = await statusOf(w.ctx);
  assert.equal(status.plugin.state, 'dev');
  assert.deepEqual(status.actions, []);
  assert.deepEqual(codes(status), ['dev-link', 'minimax-link-skipped']);
  assert.deepEqual(status.notes[1], { code: 'minimax-link-skipped', args: { path: link } });
  assert.equal((await runAgentAction(w.ctx, 'minimax', 'update')).error?.code, 'dev_install');
  assert.ok(existsSync(join(checkout, MANIFEST)));

  const other = world();
  mkdirSync(pluginsOf(other), { recursive: true });
  symlinkSync(checkout, join(pluginsOf(other), 'checkout'), 'dir');
  assert.deepEqual(codes(await statusOf(other.ctx)), [], 'MiniMax Code skips it');
});

// ---- what an action does

test('minimax install, update, uninstall: the light plugin whole with its mark; built and set aside in the data folder, never in plugins/', async () => {
  const w = world();
  mkdirSync(dataOf(w));
  /** What its plugins folder and its data folder held each time the engine had copied (while it builds the new folder). */
  const seen: Array<{ plugins: string[]; data: string[] }> = [];
  const watched = (ctx: AgentsContext): AgentsContext => ({
    ...ctx,
    copyTree: async (from, to) => {
      await cp(from, to, { recursive: true, verbatimSymlinks: true, errorOnExist: true, force: false });
      seen.push({ plugins: entries(pluginsOf(w)), data: staged(dataOf(w)) });
    },
  });
  const target = join(pluginsOf(w), 'open-artifacts');
  const wrapper = join(w.runtimeDir, 'vendor', 'agent-plugins', 'minimax');

  const old = w.withVersion('0.24.0');
  const installed = await runAgentAction(watched(old), 'minimax', 'install');
  assert.equal(installed.ok, true, JSON.stringify(installed.error));
  assert.deepEqual(installed.steps.map((step) => step.label), ['step-swap']);
  assert.deepEqual(installed.next, [{ code: 'minimax-new-session' }]);
  assert.deepEqual(installed.app?.plugin, { state: 'current', version: '0.24.0', path: target, source: 'managed', legacy: null });
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0]!.plugins, [], 'nothing in plugins/ while it is built');
  assert.equal(seen[0]!.data.length, 1);
  assert.match(seen[0]!.data[0]!, /^\.open-artifacts\.next-/);
  // The wrapper is the whole plugin (its light skill included): copied as it is, nothing added but the mark.
  assert.deepEqual(filesUnder(target), [...filesUnder(join(old.runtimeDir!, 'vendor', 'agent-plugins', 'minimax')), '.open-artifacts-install.json'].sort());
  assert.equal(existsSync(join(target, 'skills', 'open-artifacts', 'vendor')), false, 'no whole skill');
  assert.equal(JSON.parse(readFileSync(join(target, '.open-artifacts-install.json'), 'utf8')).version, '0.24.0');
  assert.equal(readLedger(w.ctx).apps.minimax?.method, 'copy');

  seen.length = 0;
  const updated = await runAgentAction(watched(w.ctx), 'minimax', 'update');
  assert.equal(updated.ok, true, JSON.stringify(updated.error));
  assert.deepEqual(seen.map((at) => at.plugins), [['open-artifacts']], 'the old one stays in place while the new one is built');
  assert.deepEqual([updated.app?.plugin.state, updated.app?.plugin.version], ['current', '0.25.0']);
  assert.deepEqual(filesUnder(target), [...filesUnder(wrapper), '.open-artifacts-install.json'].sort());
  assert.deepEqual(updated.next, [{ code: 'minimax-new-session' }]);
  assert.equal(agentText(updated.next[0]!), 'Start a new session in MiniMax Code: it picks up the change to its plugins folder by itself, with no restart.');

  const removed = await runAgentAction(w.ctx, 'minimax', 'uninstall');
  assert.equal(removed.ok, true, JSON.stringify(removed.error));
  assert.deepEqual(removed.steps.map((step) => step.label), ['step-remove-folder']);
  assert.deepEqual(removed.next, [{ code: 'minimax-new-session' }]);
  assert.equal(removed.app?.plugin.state, 'absent');
  assert.deepEqual(entries(pluginsOf(w)), []);
  assert.deepEqual(staged(dataOf(w)), [], 'nothing is left aside');
  assert.equal(readLedger(w.ctx).apps.minimax, undefined);
  assert.deepEqual(w.calls, [], 'no command line of the app’s');
});

test('minimax: an update that does not work puts the old folder back from the data folder; a copy that fails leaves it alone', async () => {
  const w = world();
  w.plant('minimax/installed');
  const target = join(pluginsOf(w), 'open-artifacts');
  const before = filesUnder(target);
  // The engine looks for the .app each time it finds the app: before the action, and again with the new folder in
  // place and the old one aside, before it commits or puts it back. MiniMax Code would see only `open-artifacts` then.
  const seen: Array<{ plugins: string[]; data: string[] }> = [];
  const ctx = onMac(w, w.withVersion('0.26.0'));
  const watching: AgentsContext = { ...ctx, exists: (path) => (seen.push({ plugins: entries(pluginsOf(w)), data: staged(dataOf(w)) }), ctx.exists(path)) };
  // A runtime whose plugin is not the version it says: the folder put in place is outdated, so it is taken back.
  const wrong: AgentsContext = { ...watching, runtimeDir: w.runtimeDir };
  const failed = await runAgentAction(wrong, 'minimax', 'update');
  assert.equal(failed.error?.code, 'verify_failed');
  assert.ok(seen.every((at) => at.plugins.join() === 'open-artifacts'), JSON.stringify(seen));
  assert.ok(seen.some((at) => at.data.some((name) => /^\.open-artifacts\.old-/.test(name))), 'seen while the old folder was aside');
  assert.deepEqual(filesUnder(target), before);
  assert.deepEqual(entries(pluginsOf(w)), ['open-artifacts']);
  assert.deepEqual(staged(dataOf(w)), []);

  const broken: AgentsContext = { ...ctx, copyTree: async () => Promise.reject(new Error('disk full')) };
  const copyFailed = await runAgentAction(broken, 'minimax', 'update');
  assert.equal(copyFailed.error?.code, 'copy_failed');
  assert.deepEqual(filesUnder(target), before);
  assert.deepEqual(entries(pluginsOf(w)), ['open-artifacts']);
  assert.deepEqual(staged(dataOf(w)), []);
});

test('minimax: install into the data folder MINIMAX_DATA_DIR names', async () => {
  const w = world();
  const data = join(w.userHome, 'elsewhere', '.minimax');
  mkdirSync(data, { recursive: true });
  const ctx: AgentsContext = { ...w.ctx, env: { ...w.ctx.env, MINIMAX_DATA_DIR: data } };
  const result = await runAgentAction(ctx, 'minimax', 'install');
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.app?.plugin.path, join(data, 'plugins', 'open-artifacts'));
  assert.ok(existsSync(join(data, 'plugins', 'open-artifacts', MANIFEST)));
  assert.equal(existsSync(dataOf(w)), false);
});

// ---- by hand

test('minimax guide: let Open Artifacts do it, or copy the folder into its plugins folder', async () => {
  const w = world();
  mkdirSync(dataOf(w));
  const guide = await guideFor(w.ctx, 'minimax');
  assert.deepEqual(stepCodes(guide), ['guide-use-install', 'guide-copy-folder']);
  assert.equal(guide.steps[0]!.command, 'open-artifacts agents install minimax');
  assert.deepEqual(guide.steps[1], { code: 'guide-copy-folder', args: { from: join(w.market, 'minimax'), to: join(pluginsOf(w), 'open-artifacts') }, path: join(pluginsOf(w), 'open-artifacts') });
  const data = join(w.userHome, 'other-data');
  assert.equal((await guideFor({ ...w.ctx, env: { MINIMAX_DATA_DIR: data } }, 'minimax')).steps[1]!.path, join(data, 'plugins', 'open-artifacts'));
});
