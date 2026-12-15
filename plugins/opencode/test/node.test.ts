/**
 * Finding Node.js to start the daemon with (OpenCode's own executable is Bun-compiled), against a fake computer: the
 * files given, and each one's `--version` answered by the test.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { findNode, NO_NODE_MESSAGE, nodeVersionOk, spawnDaemon, type FindNodeOptions } from '../src/node.ts';

let cleanup: Array<() => void> = [];
afterEach(() => {
  for (const step of cleanup.reverse()) step();
  cleanup = [];
});

/** A fake computer: the Node.js files it has, by path, with the version each prints. */
function computer(versions: Record<string, string>, more: FindNodeOptions = {}) {
  const asked: string[] = [];
  const options: FindNodeOptions = {
    platform: 'darwin',
    self: null,
    env: { PATH: '' },
    home: '/home/me',
    exists: (path) => path in versions,
    run: (file, args) => {
      asked.push([file, ...args].join(' '));
      return versions[file] ?? null;
    },
    ...more,
  };
  return { options, asked };
}

describe('findNode', () => {
  it('takes OPEN_ARTIFACTS_NODE first, when it is new enough', () => {
    const named = join('/opt', 'node24', 'bin', 'node');
    const onPath = join('/usr', 'local', 'bin', 'node');
    const { options } = computer({ [named]: 'v24.1.0', [onPath]: 'v22.20.0' }, { env: { OPEN_ARTIFACTS_NODE: named, PATH: join('/usr', 'local', 'bin') } });
    assert.equal(findNode(options), named);
    const old = computer({ [named]: 'v20.11.0', [onPath]: 'v22.20.0' }, { env: { OPEN_ARTIFACTS_NODE: named, PATH: join('/usr', 'local', 'bin') } });
    assert.equal(findNode(old.options), onPath);
  });

  it('takes the first node on PATH that is 22.18 or later', () => {
    const [a, b, c] = ['/a/bin', '/b/bin', '/c/bin'].map((dir) => join(dir));
    const { options } = computer({ [join(a!, 'node')]: 'v22.17.9', [join(c!, 'node')]: 'v22.18.0\n' }, { env: { PATH: [a, b, c].join(':') } });
    assert.equal(findNode(options), join(c!, 'node'));
  });

  it('asks the login shell when PATH has none, keeping the last line that is a path', () => {
    const fromShell = '/Users/me/.fnm/node-versions/v24/bin/node';
    const { options, asked } = computer({ [fromShell]: 'v24.0.0' }, { env: { PATH: '/usr/bin', SHELL: '/bin/zsh' } });
    options.run = (file, args) => {
      asked.push([file, ...args].join(' '));
      if (file === '/bin/zsh') return `Welcome back\n${fromShell}\n`;
      return file === fromShell ? 'v24.0.0' : null;
    };
    assert.equal(findNode(options), fromShell);
    assert.ok(asked.includes('/bin/zsh -ilc command -v node'));
  });

  it('looks in the usual places last, the newest nvm version first', () => {
    const home = mkdtempSync(join(tmpdir(), 'oa-oc-node-'));
    cleanup.push(() => rmSync(home, { recursive: true, force: true }));
    for (const version of ['v22.17.0', 'v24.2.0', 'v22.19.1']) mkdirSync(join(home, '.nvm', 'versions', 'node', version, 'bin'), { recursive: true });
    const nvm = (version: string) => join(home, '.nvm', 'versions', 'node', version, 'bin', 'node');
    const { options, asked } = computer({ [nvm('v22.17.0')]: 'v22.17.0', [nvm('v24.2.0')]: 'v24.2.0', [nvm('v22.19.1')]: 'v22.19.1' }, { home, env: { PATH: '' } });
    assert.equal(findNode(options), nvm('v24.2.0'));
    assert.ok(!asked.some((line) => line.startsWith(nvm('v22.17.0'))), 'an older one is not asked before a newer one');

    const homebrew = computer({ '/opt/homebrew/bin/node': 'v23.0.0', [nvm('v24.2.0')]: 'v24.2.0' }, { home, env: { PATH: '' } });
    assert.equal(findNode(homebrew.options), '/opt/homebrew/bin/node');
  });

  it('finds Program Files on Windows, and never asks a login shell there', () => {
    const programFiles = join('C:', 'Program Files');
    const exe = join(programFiles, 'nodejs', 'node.exe');
    const { options, asked } = computer({ [exe]: 'v22.18.0' }, { platform: 'win32', env: { Path: '', ProgramFiles: programFiles, SHELL: '/bin/bash' } });
    assert.equal(findNode(options), exe);
    assert.ok(!asked.some((line) => line.startsWith('/bin/bash')));
  });

  it('uses this process when it is Node itself', () => {
    const { options } = computer({ '/self/node': 'v22.18.0' }, { self: '/self/node' });
    assert.equal(findNode(options), '/self/node');
  });

  it('finds none when nothing is new enough', () => {
    const { options } = computer({ '/usr/local/bin/node': 'v18.20.0' }, { env: { PATH: '/usr/local/bin' } });
    assert.equal(findNode(options), null);
  });
});

describe('nodeVersionOk', () => {
  it('wants 22.18 or later', () => {
    for (const ok of ['v22.18.0', 'v22.18.1', 'v22.19.0', 'v23.0.0', 'v24.11.1', '25.0.0']) assert.equal(nodeVersionOk(ok), true, ok);
    for (const no of ['v22.17.9', 'v20.19.0', 'v18.0.0', 'garbage', '', null]) assert.equal(nodeVersionOk(no), false, String(no));
  });
});

describe('spawnDaemon', () => {
  it('runs the entry with the Node given, detached, its output appended to the log file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'oa-oc-spawn-'));
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    const bin = join(dir, 'entry.mjs');
    writeFileSync(bin, 'console.log(JSON.stringify({ args: process.argv.slice(2), home: process.env.OPEN_ARTIFACTS_HOME }));\n');
    const logFile = join(dir, 'logs', 'daemon.out');
    const child = spawnDaemon({ bin, args: ['daemon', 'run'], env: { ...process.env, OPEN_ARTIFACTS_HOME: dir }, logFile }, process.execPath);
    // The daemon is let go of (`unref`); the test waits for this one.
    child.ref();
    await new Promise((done) => child.once('exit', done));
    assert.ok(existsSync(logFile));
    assert.deepEqual(JSON.parse(readFileSync(logFile, 'utf8').trim()), { args: ['daemon', 'run'], home: dir });
  });

  it('says how to fix it when there is no Node.js', () => {
    assert.throws(() => spawnDaemon({ bin: 'x', args: [], env: {}, logFile: join(tmpdir(), 'none.log') }, null), (error: Error) => error.message === NO_NODE_MESSAGE);
    assert.match(NO_NODE_MESSAGE, /OPEN_ARTIFACTS_NODE/);
  });
});
