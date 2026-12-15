/**
 * Finding Orca's command line and opening a page with it (src/cli.mjs), and which agents the plugin takes
 * (src/agents.mjs).
 */
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { harnessOf, isLocalWorkspace, toolLine, wakeLine, workspaceHost, DEFAULT_WAKE_LINE } from '../src/agents.mjs';
import { cliCandidates, findCli, openTab, parseEnvelope, runCli, samePage } from '../src/cli.mjs';

describe('the command line', () => {
  it('looks at the setting, PATH, the app it runs in, then the usual places', () => {
    const list = cliCandidates({
      setting: '/opt/orca/bin/orca',
      env: { PATH: '/usr/bin:/opt/bin' },
      platform: 'darwin',
      execPath: '/Applications/Orca Beta.app/Contents/MacOS/Orca Beta',
      resourcesPath: '/Applications/Orca Beta.app/Contents/Resources',
      home: '/Users/me',
    });
    assert.deepEqual(list.slice(0, 4), ['/opt/orca/bin/orca', '/usr/bin/orca', '/opt/bin/orca', '/Applications/Orca Beta.app/Contents/Resources/bin/orca']);
    assert.ok(list.includes('/Applications/Orca.app/Contents/Resources/bin/orca'));
    assert.ok(list.includes('/Users/me/.local/bin/orca'));
    assert.equal(new Set(list).size, list.length);
  });

  it('Linux also knows orca-ide; Windows orca.exe', () => {
    assert.ok(cliCandidates({ env: { PATH: '/usr/bin' }, platform: 'linux', execPath: '/opt/Orca/orca', home: '/h' }).includes('/usr/bin/orca-ide'));
    const win = cliCandidates({ env: { PATH: 'C:\\bin;D:\\tools', LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local' }, platform: 'win32', execPath: 'C:\\Orca\\Orca.exe', resourcesPath: 'C:\\Orca\\resources', home: 'C:\\Users\\me' });
    assert.deepEqual(win, ['C:\\bin\\orca.exe', 'D:\\tools\\orca.exe', 'C:\\Orca\\resources\\bin\\orca.exe', 'C:\\Users\\me\\AppData\\Local\\Programs\\Orca\\resources\\bin\\orca.exe']);
  });

  it('answers the first that exists', () => {
    const exists = (path) => path === '/usr/local/bin/orca';
    assert.equal(findCli({ env: { PATH: '/nowhere' }, platform: 'darwin', execPath: '/usr/bin/node', home: '/h', exists }), '/usr/local/bin/orca');
    assert.equal(findCli({ env: { PATH: '' }, platform: 'darwin', execPath: '/usr/bin/node', home: '/h', exists: () => false }), null);
  });

  it('reads the JSON envelope, from a failing run too', async (t) => {
    assert.deepEqual(parseEnvelope('{"ok":true,"result":{"a":1}}'), { ok: true, result: { a: 1 } });
    assert.equal(parseEnvelope('Created tab page-1'), null);
    if (process.platform === 'win32') return t.skip('a shell script stands in for the command line');
    const dir = mkdtempSync(join(tmpdir(), 'orca-cli-'));
    try {
      const bin = join(dir, 'orca');
      writeFileSync(bin, '#!/bin/sh\necho \'{"ok":false,"error":{"code":"not_found","message":"no worktree"}}\'\nexit 1\n');
      chmodSync(bin, 0o755);
      assert.deepEqual(await runCli(bin, ['tab', 'list', '--json']), { ok: false, error: { code: 'not_found', message: 'no worktree' } });
      assert.equal((await runCli(join(dir, 'missing'), [])).ok, false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('knows the same page by its daemon and artifact id', () => {
    assert.equal(samePage('http://127.0.0.1:7777/a/a1?view=x', 'http://127.0.0.1:7777/a/a1'), true);
    assert.equal(samePage('http://127.0.0.1:7778/a/a1', 'http://127.0.0.1:7777/a/a1'), false);
    assert.equal(samePage('http://127.0.0.1:7777/a/a2', 'http://127.0.0.1:7777/a/a1'), false);
    assert.equal(samePage('about:blank', 'http://127.0.0.1:7777/a/a1'), false);
  });

  it('opens without --focus on an Orca that does not know it', async () => {
    const runs = [];
    const run = async (args) => {
      runs.push(args);
      if (args[1] === 'list') return { ok: false, error: { code: 'unavailable', message: 'no browser' } };
      if (args.includes('--focus')) return { ok: false, error: { code: 'invalid_argument', message: 'Unknown flag --focus' } };
      return { ok: true, result: { browserPageId: 'p1' } };
    };
    assert.equal(await openTab(run, { url: 'http://127.0.0.1:7777/a/a1' }), true);
    assert.deepEqual(runs.at(-1), ['tab', 'create', '--url', 'http://127.0.0.1:7777/a/a1', '--json']);
  });
});

describe('agents', () => {
  it('maps the agents the setting names; pi, omp, opencode and hermes never', () => {
    assert.equal(harnessOf('claude'), 'claude-code');
    assert.equal(harnessOf('claude-agent-teams'), 'claude-code');
    assert.equal(harnessOf('codex', { agents: 'claude' }), null);
    assert.equal(harnessOf('gemini'), null);
    assert.equal(harnessOf('gemini', { otherAgents: true }), 'orca');
    for (const kind of ['pi', 'omp', 'opencode', 'hermes']) assert.equal(harnessOf(kind, { otherAgents: true }), null);
  });

  it('only local workspaces', () => {
    assert.equal(isLocalWorkspace({ path: '/r', hostId: 'local' }), true);
    assert.equal(isLocalWorkspace({ path: '/r', hostId: null }), true);
    assert.equal(isLocalWorkspace({ path: '/r', hostId: 'ssh:box' }), false);
    assert.equal(isLocalWorkspace({ path: '\\\\wsl.localhost\\Ubuntu\\r', hostId: 'local' }), false);
    assert.equal(isLocalWorkspace({ path: '\\\\WSL$\\Ubuntu\\r', hostId: 'local' }), false);
    assert.equal(isLocalWorkspace({ path: '/home/me/r', hostId: 'runtime:srv' }), false);
    assert.equal(isLocalWorkspace({ path: '', hostId: 'local' }), false);
  });

  it('says where a workspace runs', () => {
    assert.equal(workspaceHost({ path: '/r', hostId: 'local' }), 'local');
    assert.equal(workspaceHost({ path: '/r', hostId: null }), 'local');
    assert.equal(workspaceHost({ path: '/r' }), 'local');
    assert.equal(workspaceHost({ path: '/r', hostId: 'ssh:box' }), 'ssh');
    assert.equal(workspaceHost({ path: '/home/me/r', hostId: 'runtime:srv' }), 'runtime');
    assert.equal(workspaceHost({ path: '/r', hostId: 'elsewhere:x' }), 'runtime', 'another host Orca reaches is not this computer');
    assert.equal(workspaceHost({ path: '\\\\wsl.localhost\\Ubuntu\\r', hostId: 'local' }), 'wsl');
    assert.equal(workspaceHost({ path: '\\\\WSL$\\Ubuntu\\r', hostId: null }), 'wsl');
    assert.equal(workspaceHost({ path: '//wsl.localhost/Ubuntu/r', hostId: 'local' }), 'wsl');
    assert.equal(workspaceHost(null), null);
  });

  it('the typed lines carry nothing from a page', () => {
    assert.equal(wakeLine(undefined), DEFAULT_WAKE_LINE);
    assert.equal(wakeLine('x'.repeat(201)), DEFAULT_WAKE_LINE);
    assert.equal(wakeLine('Handle the artifact messages.'), 'Handle the artifact messages.');
    assert.match(toolLine('a1'), /url: "open-artifacts:\/\/artifact\/a1"/);
    assert.match(toolLine('a1"; rm -rf /'), /\{action: "wait"\}/);
  });
});
