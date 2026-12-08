/**
 * The names from before 0.23 (`src/legacy.ts`): the variables by their old names, the home `~/.agents/open-artifact`
 * moved to `~/.agents/open-artifacts` once (or kept while both are there), and the old Open Artifacts folder
 * `~/OpenArtifact`. Every case runs on a user folder of its own in the temp folder, never this computer's home.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs, { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  DEFAULT_HOME,
  LEGACY_HOME,
  adoptLegacyEnv,
  defaultHomeWorkspace,
  envValue,
  ensureDaemon,
  expandUserHome,
  homeFromEnv,
  legacyEnvName,
  resolveHome,
  resolveHomeDetail,
  withLegacyEnv,
  type DaemonStart,
} from '../src/index.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    try {
      chmodSync(dir, 0o755);
      chmodSync(join(dir, '.agents'), 0o755);
    } catch {
      /* not made read-only */
    }
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A user folder of its own (its real path: macOS's /var is /private/var). */
function userFolder(): { user: string; fresh: string; old: string } {
  const user = realpathSync(mkdtempSync(join(tmpdir(), 'oa-kit-legacy-')));
  dirs.push(user);
  return { user, fresh: join(user, '.agents', 'open-artifacts'), old: join(user, '.agents', 'open-artifact') };
}

/** A library in `dir`: a file that has to come along. */
function library(dir: string, text = 'library\n'): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'settings.json'), text);
}

const isLink = (path: string) => lstatSync(path).isSymbolicLink();

describe('the variables by their names before 0.23', () => {
  it('legacyEnvName maps our variables only', () => {
    assert.equal(legacyEnvName('OPEN_ARTIFACTS_HOME'), 'OPEN_ARTIFACT_HOME');
    assert.equal(legacyEnvName('OPEN_ARTIFACTS_DAEMON_BIN'), 'OPEN_ARTIFACT_DAEMON_BIN');
    assert.equal(legacyEnvName('PATH'), undefined);
    assert.equal(legacyEnvName('OPEN_ARTIFACT_HOME'), undefined);
  });

  it('adoptLegacyEnv gives an old variable its new name, unless the new one is set (an empty one too)', () => {
    const env: NodeJS.ProcessEnv = {
      OPEN_ARTIFACT_HOME: '/old/home',
      OPEN_ARTIFACT_PORT: '4801',
      OPEN_ARTIFACTS_PORT: '4802',
      OPEN_ARTIFACT_SESSION: 'old-session',
      OPEN_ARTIFACTS_SESSION: '',
      OPEN_ARTIFACT_RUNTIME_UPDATE: undefined,
      PATH: '/bin',
    };
    assert.deepEqual(adoptLegacyEnv(env), ['OPEN_ARTIFACTS_HOME']);
    assert.equal(env.OPEN_ARTIFACTS_HOME, '/old/home');
    assert.equal(env.OPEN_ARTIFACTS_PORT, '4802', 'the new name decides');
    assert.equal(env.OPEN_ARTIFACTS_SESSION, '', 'a variable cleared by its new name stays cleared');
    assert.equal('OPEN_ARTIFACTS_RUNTIME_UPDATE' in env, false);
    assert.equal(env.OPEN_ARTIFACT_HOME, '/old/home', 'the old name is left as it was');
    // Run again: nothing more to adopt.
    assert.deepEqual(adoptLegacyEnv(env), []);
  });

  it('withLegacyEnv gives a child both names, the new ones deciding; an old one alone is dropped', () => {
    const source: NodeJS.ProcessEnv = { OPEN_ARTIFACTS_HOME: '/h', OPEN_ARTIFACT_HOME: '/stale', OPEN_ARTIFACT_DAEMON_BIN: '/deleted-by-new-name', PATH: '/bin' };
    const child = withLegacyEnv(source);
    assert.deepEqual(child, { OPEN_ARTIFACTS_HOME: '/h', OPEN_ARTIFACT_HOME: '/h', PATH: '/bin' });
    assert.equal(source.OPEN_ARTIFACT_HOME, '/stale', 'the source is left alone');
  });

  it('envValue and homeFromEnv read either name, the new one first', () => {
    assert.equal(envValue({ OPEN_ARTIFACT_HOME: '/old' }, 'OPEN_ARTIFACTS_HOME'), '/old');
    assert.equal(envValue({ OPEN_ARTIFACTS_HOME: '', OPEN_ARTIFACT_HOME: '/old' }, 'OPEN_ARTIFACTS_HOME'), '');
    assert.equal(envValue(undefined, 'OPEN_ARTIFACTS_HOME'), undefined);
    assert.equal(homeFromEnv({ OPEN_ARTIFACTS_HOME: '/new', OPEN_ARTIFACT_HOME: '/old' }), '/new');
    assert.equal(homeFromEnv({ OPEN_ARTIFACT_HOME: '/old' }), '/old');
    assert.equal(homeFromEnv({}), undefined);
  });

  it('expandUserHome: ~ and ~/…, and ~\\… on Windows', () => {
    assert.equal(expandUserHome('~', '/u'), '/u');
    assert.equal(expandUserHome('~/x/y', '/u'), join('/u', 'x/y'));
    assert.equal(expandUserHome('/abs', '/u'), '/abs');
    if (process.platform === 'win32') assert.equal(expandUserHome('~\\x', 'C:\\Users\\u'), win32.join('C:\\Users\\u', 'x'));
    else assert.equal(expandUserHome('~\\x', '/u'), '~\\x');
  });
});

describe('resolveHome: the home before 0.23 moved once, or kept', () => {
  it('a home named is used as it is, by the option or by either variable', () => {
    const { user, fresh, old } = userFolder();
    library(old);
    const mine = join(user, 'mine');
    assert.deepEqual(resolveHomeDetail({ home: mine, userHome: user, cache: false }), { path: mine, choice: 'explicit', defaultPath: fresh, legacyPath: old });
    assert.equal(resolveHome({ env: { OPEN_ARTIFACT_HOME: mine }, userHome: user, cache: false }), mine);
    assert.equal(resolveHome({ env: { OPEN_ARTIFACTS_HOME: '~/mine' }, userHome: user, cache: false }), mine);
    assert.equal(isLink(old), false, 'nothing moved');
  });

  it('neither home there: the new one, and nothing is made', () => {
    const { user, fresh } = userFolder();
    assert.deepEqual(resolveHomeDetail({ userHome: user, env: {}, cache: false }), { path: fresh, choice: 'new', defaultPath: fresh, legacyPath: join(user, '.agents', 'open-artifact') });
    assert.equal(existsSync(join(user, '.agents')), false);
  });

  it('the new home alone: the new one', () => {
    const { user, fresh } = userFolder();
    library(fresh);
    assert.equal(resolveHomeDetail({ userHome: user, env: {}, cache: false }).choice, 'new');
  });

  it('the old home alone is moved to the new place, and a link left where it was', () => {
    const { user, fresh, old } = userFolder();
    library(old, 'the old library\n');
    const found = resolveHomeDetail({ userHome: user, env: {}, cache: false });
    assert.equal(found.choice, 'moved');
    assert.equal(found.path, fresh);
    assert.match(found.note ?? '', /Moved the home .* now links to it/);
    assert.equal(isLink(fresh), false);
    assert.equal(isLink(old), true, process.platform === 'win32' ? 'a junction' : 'a link');
    assert.equal(realpathSync(old), realpathSync(fresh));
    assert.equal(readFileSync(join(fresh, 'settings.json'), 'utf8'), 'the old library\n');
    assert.equal(readFileSync(join(old, 'settings.json'), 'utf8'), 'the old library\n', 'an older version still finds it');
    // The next process: the new home, the old place only a link to it.
    assert.equal(resolveHomeDetail({ userHome: user, env: {}, cache: false }).choice, 'new');
  });

  it('either default named explicitly counts as none named (an older adapter names the old one)', () => {
    const { user, fresh, old } = userFolder();
    library(old);
    assert.equal(resolveHomeDetail({ home: old, userHome: user, cache: false }).choice, 'moved');
    assert.equal(resolveHome({ home: '~/.agents/open-artifact', userHome: user, cache: false }), fresh);
    assert.equal(resolveHome({ env: { OPEN_ARTIFACT_HOME: fresh }, userHome: user, cache: false }), fresh);
    assert.equal(DEFAULT_HOME, '~/.agents/open-artifacts');
    assert.equal(LEGACY_HOME, '~/.agents/open-artifact');
  });

  it('both are folders: the old one, nothing moved, a note and a fix', () => {
    const { user, fresh, old } = userFolder();
    library(old, 'old\n');
    library(fresh, 'new\n');
    const found = resolveHomeDetail({ userHome: user, env: {}, cache: false });
    assert.equal(found.choice, 'both');
    assert.equal(found.path, old);
    assert.match(found.note ?? '', /^Both .* exist: using /);
    assert.match(found.fix ?? '', /Keep one of them/);
    assert.equal(isLink(old) || isLink(fresh), false);
    assert.equal(readFileSync(join(fresh, 'settings.json'), 'utf8'), 'new\n');
  });

  it('seeing the same directory at both paths during a rename selects the new path', ({ mock }) => {
    const { user, fresh, old } = userFolder();
    library(old);
    const directory = lstatSync(old, { bigint: true });
    fs.renameSync(old, fresh);
    const stat = fs.lstatSync;
    const intercepted = mock.method(fs, 'lstatSync', (path: Parameters<typeof stat>[0]) =>
      path === old ? directory : stat(path, { bigint: true }),
    );
    syncBuiltinESMExports();
    try {
      assert.equal(resolveHome({ userHome: user, env: {} }), fresh);
    } finally {
      intercepted.mock.restore();
      syncBuiltinESMExports();
    }
  });

  it('the old home is a link to a folder elsewhere (the person put it there): moved too, and still leads there', () => {
    const { user, fresh, old } = userFolder();
    const elsewhere = join(user, 'Dropbox', 'oa');
    library(elsewhere, 'kept elsewhere\n');
    mkdirSync(join(user, '.agents'));
    const linkTarget = process.platform === 'win32' ? elsewhere : '../Dropbox/oa';
    symlinkSync(linkTarget, old, process.platform === 'win32' ? 'junction' : 'dir');
    const found = resolveHomeDetail({ userHome: user, env: {}, cache: false });
    assert.equal(found.choice, 'moved');
    assert.equal(realpathSync(fresh), realpathSync(elsewhere));
    assert.equal(realpathSync(old), realpathSync(elsewhere));
    if (process.platform !== 'win32') assert.equal(readlinkSync(old), linkTarget);
    assert.equal(readFileSync(join(fresh, 'settings.json'), 'utf8'), 'kept elsewhere\n');
  });

  it('a competing move cannot replace a linked home with a link to itself', { skip: process.platform === 'win32' ? 'POSIX can replace an existing symlink with rename' : false }, ({ mock }) => {
    const { user, fresh, old } = userFolder();
    const elsewhere = join(user, 'library');
    library(elsewhere);
    mkdirSync(join(user, '.agents'));
    symlinkSync(elsewhere, old, 'dir');
    const stat = fs.statSync;
    const intercepted = mock.method(fs, 'statSync', (path: Parameters<typeof stat>[0]) => {
      const result = stat(path, { bigint: true });
      if (path === old && !existsSync(fresh)) {
        // Another process completes its move just after the current one sees the old link.
        fs.renameSync(old, fresh);
        symlinkSync(fresh, old, 'dir');
      }
      return result;
    });
    syncBuiltinESMExports();
    try {
      assert.equal(resolveHome({ userHome: user, env: {} }), fresh);
      assert.equal(realpathSync(fresh), elsewhere);
      assert.equal(realpathSync(old), elsewhere);
    } finally {
      intercepted.mock.restore();
      syncBuiltinESMExports();
    }
  });

  it('the old home cannot be moved: it is used this time, with a note and a fix', { skip: process.platform === 'win32' || process.getuid?.() === 0 ? 'needs a folder its user cannot write to' : false }, () => {
    const { user, fresh, old } = userFolder();
    library(old);
    chmodSync(join(user, '.agents'), 0o555);
    try {
      const found = resolveHomeDetail({ userHome: user, env: {}, cache: false });
      assert.equal(found.choice, 'move-failed');
      assert.equal(found.path, old);
      assert.match(found.note ?? '', /Could not move the home .* the move is tried again on the next start/);
      assert.match(found.fix ?? '', /open-artifacts daemon stop/);
      assert.equal(existsSync(fresh), false);
      assert.equal(isLink(old), false);
    } finally {
      chmodSync(join(user, '.agents'), 0o755);
    }
    // The next process tries again.
    assert.equal(resolveHomeDetail({ userHome: user, env: {}, cache: false }).choice, 'moved');
  });

  it('a process answers the same every time (the move is looked at once)', () => {
    const { user, fresh, old } = userFolder();
    library(old);
    const first = resolveHomeDetail({ userHome: user, env: {} });
    assert.equal(first.choice, 'moved');
    rmSync(fresh, { recursive: true });
    assert.equal(resolveHomeDetail({ userHome: user, env: {} }), first);
    assert.equal(resolveHome({ userHome: user, env: {} }), fresh);
  });

  it('retries when a rename reports contention before the destination is visible', ({ mock }) => {
    const { user, fresh, old } = userFolder();
    library(old);
    const rename = fs.renameSync;
    const errors = ['EEXIST', 'EBUSY'];
    const intercepted = mock.method(fs, 'renameSync', (from: string, to: string) => {
      if (from === old && to === fresh) {
        const code = errors.shift();
        if (code) throw Object.assign(new Error(code), { code });
      }
      rename(from, to);
    });
    syncBuiltinESMExports();
    try {
      const found = resolveHomeDetail({ userHome: user, env: {} });
      assert.equal(found.choice, 'moved', found.note);
      assert.equal(found.path, fresh);
      assert.equal(intercepted.mock.calls.filter(({ arguments: [from, to] }) => from === old && to === fresh).length, 3);
      assert.equal(realpathSync(old), realpathSync(fresh));
      assert.equal(readFileSync(join(fresh, 'settings.json'), 'utf8'), 'library\n');
    } finally {
      intercepted.mock.restore();
      syncBuiltinESMExports();
    }
  });

  it('several processes at once: every one gets the new home, the library moved once', async () => {
    const legacyModule = new URL('../src/legacy.ts', import.meta.url).href;
    const script = `import { resolveHomeDetail } from ${JSON.stringify(legacyModule)}; process.stdout.write(JSON.stringify(resolveHomeDetail({ userHome: process.argv[1], env: {} })));`;
    for (let round = 0; round < 3; round++) {
      const { user, fresh, old } = userFolder();
      library(old, `round ${round}\n`);
      const answers = await Promise.all(
        Array.from({ length: 6 }, () =>
          new Promise<{ path: string; choice: string }>((done, fail) => {
            const child = spawn(process.execPath, ['--input-type=module', '-e', script, user], { stdio: ['ignore', 'pipe', 'inherit'] });
            let out = '';
            child.stdout.on('data', (chunk: Buffer) => (out += chunk));
            child.on('error', fail);
            child.on('exit', () => done(JSON.parse(out)));
          }),
        ),
      );
      for (const answer of answers) assert.equal(answer.path, fresh, JSON.stringify(answers));
      assert.ok(answers.some((answer) => answer.choice === 'moved'), JSON.stringify(answers));
      assert.equal(isLink(fresh), false);
      assert.equal(isLink(old), true);
      assert.equal(readFileSync(join(fresh, 'settings.json'), 'utf8'), `round ${round}\n`);
    }
  });
});

describe("the person's Open Artifacts folder when nothing is saved", () => {
  it('~/OpenArtifacts, or ~/OpenArtifact while only that one is there', () => {
    const { user } = userFolder();
    assert.equal(defaultHomeWorkspace(user), '~/OpenArtifacts');
    mkdirSync(join(user, 'OpenArtifact'));
    assert.equal(defaultHomeWorkspace(user), '~/OpenArtifact');
    mkdirSync(join(user, 'OpenArtifacts'));
    assert.equal(defaultHomeWorkspace(user), '~/OpenArtifacts');
  });

  it('a file named OpenArtifact is not the folder', () => {
    const { user } = userFolder();
    writeFileSync(join(user, 'OpenArtifact'), '');
    assert.equal(defaultHomeWorkspace(user), '~/OpenArtifacts');
  });
});

describe('the daemon a kit starts gets both names', () => {
  it("a host's start (DaemonStart.env): the home and every variable by both names, an old one taken from the caller", async () => {
    const { user } = userFolder();
    const home = join(user, 'own-home');
    const seen: DaemonStart[] = [];
    await assert.rejects(
      ensureDaemon({
        bin: join(user, 'no-runtime.mjs'),
        home,
        env: { PATH: process.env.PATH, OPEN_ARTIFACT_PORT: '4999', OPEN_ARTIFACTS_IDLE_MS: '0' },
        timeoutMs: 300,
        spawn: (start) => {
          seen.push(start);
          throw new Error('not started in this test');
        },
      }),
      /not started in this test/,
    );
    assert.equal(seen.length, 1);
    const env = seen[0].env;
    assert.equal(env.OPEN_ARTIFACTS_HOME, home);
    assert.equal(env.OPEN_ARTIFACT_HOME, home);
    assert.equal(env.OPEN_ARTIFACTS_PORT, '4999');
    assert.equal(env.OPEN_ARTIFACT_PORT, '4999');
    assert.equal(env.OPEN_ARTIFACT_IDLE_MS, '0');
  });

  it('no home named: the old OPEN_ARTIFACT_HOME names the home the kit found, for a runtime before 0.23', async () => {
    const { user, fresh, old } = userFolder();
    library(old);
    const saved = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, OPEN_ARTIFACTS_HOME: process.env.OPEN_ARTIFACTS_HOME, OPEN_ARTIFACT_HOME: process.env.OPEN_ARTIFACT_HOME };
    process.env.HOME = user;
    process.env.USERPROFILE = user;
    delete process.env.OPEN_ARTIFACTS_HOME;
    delete process.env.OPEN_ARTIFACT_HOME;
    try {
      const seen: DaemonStart[] = [];
      await assert.rejects(
        ensureDaemon({
          bin: join(user, 'no-runtime.mjs'),
          env: { PATH: process.env.PATH },
          timeoutMs: 300,
          spawn: (start) => {
            seen.push(start);
            throw new Error('not started in this test');
          },
        }),
        /not started in this test/,
      );
      assert.equal(seen[0].env.OPEN_ARTIFACTS_HOME, undefined, 'the new runtime finds the home itself');
      assert.equal(seen[0].env.OPEN_ARTIFACT_HOME, fresh);
      assert.equal(seen[0].logFile, join(fresh, 'logs', 'daemon.out'));
      assert.equal(isLink(old), true);
    } finally {
      for (const [name, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });
});
