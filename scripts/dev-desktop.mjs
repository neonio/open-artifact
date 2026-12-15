#!/usr/bin/env node
/**
 * Root Desktop launcher: fresh local runtime, Vite React Refresh, runtime updates that restart only the daemon, and
 * Electron restarts only when asked (`r` and Enter), since a restart brings the app to the front.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { legacyEnvName } from '../packages/harness-kit/src/legacy.ts';
import { DEFAULT_HOME, expandHome, resolveProfile } from '../apps/desktop/src/profile.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const APP = join(ROOT, 'apps/desktop');
const log = (line) => console.log(`[desktop:dev] ${line}`);

/**
 * The profile the launcher runs: `<repo>/.desktop-dev` on port 4890 by default, or with `--shared-home` the person's
 * own home (`~/.agents/open-artifacts`, found where it is now: `findHome`, harness-kit's `resolveHome` unless a test
 * passes its own) and whatever daemon serves it, named explicitly so a parent's `OPEN_ARTIFACTS_HOME` cannot point the
 * app elsewhere.
 */
export function developmentProfile(argv = [], { findHome } = {}) {
  for (const name of ['home', 'port']) {
    const at = argv.lastIndexOf(`--${name}`);
    if (at >= 0 && (!argv[at + 1] || argv[at + 1].startsWith('--'))) throw new Error(`--${name} needs a value`);
  }
  const defaults = argv.includes('--shared-home') ? ['--home', expandHome(DEFAULT_HOME)] : ['--home', join(ROOT, '.desktop-dev'), '--port', '4890'];
  const args = [...defaults, ...argv];
  const profile = resolveProfile({ argv: args, env: {}, ...(findHome ? { findHome } : {}) });
  if (profile.problems.length) throw new Error(profile.problems.join('\n'));
  return { ...profile, args };
}

/** Generated files, tests and unrelated docs never trigger rebuild loops. Renderer imports are watched by Vite. */
export function changeKind(path) {
  path = path.split(sep).join('/');
  if (/(^|\/)(node_modules|out|dist|resources|vendor|test|tests|\.git)(\/|$)/.test(path) || /\.test\.[^.]+$/.test(path)) return null;
  if (/^apps\/desktop\/(src\/|scripts\/|build\.ts$|renderer\/(notice|artifact-app)\/|renderer\/src\/words\.ts$)/.test(path)) return 'desktop';
  if (/^packages\/library-page\/src\/library\//.test(path)) return 'desktop';
  if (/^packages\/(ui|library-page)\/src\//.test(path)) return null;
  if (/^packages\/[^/]+\/(src\/|bin\/|generated\/|package\.json$|vite[^/]*\.[cm]?ts$|[^/]+\.html$)/.test(path)) return 'runtime';
  if (/^artifact-types\/[^/]+\/(?!scripts\/)/.test(path)) return 'runtime';
  if (/^skills\/open-artifacts\/reference\//.test(path) || /^scripts\/(build|build-skill|vendor-types)\.mjs$/.test(path)) return 'runtime';
  return null;
}

export function lockProfile(home) {
  const file = join(home, 'desktop/dev-runner.json');
  mkdirSync(dirname(file), { recursive: true });
  if (existsSync(file)) {
    const { pid } = JSON.parse(readFileSync(file, 'utf8'));
    let alive = true;
    try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') alive = false; }
    if (alive) throw new Error(`Desktop development is already running for ${home} (pid ${pid}).`);
    rmSync(file);
  }
  const contents = `${JSON.stringify({ pid: process.pid })}\n`;
  writeFileSync(file, contents, { flag: 'wx' });
  return () => {
    if (existsSync(file) && readFileSync(file, 'utf8') === contents) rmSync(file);
  };
}

/**
 * Whether `path` is the command line's own source (`packages/daemon/`), which Desktop runs from the runtime it carries
 * (`service.ts` `runCli`: Agent plugins' `agents …`, the runtime's `runtime status`), whatever the daemon is.
 */
export function desktopRunsChange(path) {
  return /^packages\/daemon\//.test(path.split(sep).join('/'));
}

/**
 * Whether Desktop's own bundle (`apps/desktop/build.ts`: the main process and preloads) compiles `path` in from its
 * source, besides the runtime: harness-kit, protocol and the agent-plugin contract of the daemon. Such a change needs
 * an app restart as well to reach Desktop.
 */
export function desktopBundles(path) {
  return /^packages\/(harness-kit|protocol)\/src\/|^packages\/daemon\/src\/agent-apps\/contract\.ts$/.test(path.split(sep).join('/'));
}

/**
 * Whether a runtime change rebuilds the runtime: with `--shared-home`, not after the first build (the daemon your agents
 * use never runs this checkout's runtime), so other edits do not cost a full runtime build; but a change to the command
 * line's own source (`commandLine`, {@link desktopRunsChange}) does, since Desktop runs that command line itself.
 */
export function sharedRuntimeChange({ sharedHome, runtimeBuilt, commandLine = false }) {
  if (!sharedHome || !runtimeBuilt) return true;
  if (commandLine) {
    log('Shared home: the command line Desktop runs (Agent plugins, runtime status) changed; rebuilding the runtime it carries, not the daemon your agents use.');
    return true;
  }
  log('Shared home: runtime changes do not reach the daemon your agents use; nothing to rebuild.');
  return false;
}

/** A line typed in the launcher's terminal that asks for a restart now. */
export const isRestartCommand = (line) => /^\s*(r|rs|restart)\s*$/i.test(line);

/** Keep an older checkout local even if this development profile once downloaded a newer runtime. */
export function pinDevelopmentRuntime(home, version) {
  const file = join(home, 'settings.json');
  const settings = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  settings.runtime = { ...settings.runtime, pin: version };
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(settings, null, 2)}\n`);
  renameSync(temporary, file);
}

export async function runDesktop(argv) {
  if (argv.includes('--help') || argv.includes('-h')) {
    console.log(
      'Usage: npm run desktop -- [--home <dir>] [--port <n>] [--shared-home] [Electron app options]\n\n' +
        'Defaults: <repo>/.desktop-dev, port 4890. React/CSS update in place. Runtime changes (daemon, Shell, editors, types)\n' +
        'rebuild and restart the daemon only; open tabs reload. Main/preload changes wait for a restart: type r and Enter.\n' +
        '--shared-home: your own library (~/.agents/open-artifacts) and the daemon your agents use; it is never stopped,\n' +
        'replaced or pinned, so runtime changes reach only a non-shared profile.',
    );
    return;
  }
  const profile = developmentProfile(argv);
  const unlock = lockProfile(profile.home);
  const abort = new AbortController();
  let complete;
  const finished = new Promise((done) => { complete = done; });
  const finish = (code = 0) => { complete(code); abort.abort(); };
  let vite;
  let electron;
  let terminal;
  let stopDaemon;
  let worker = Promise.resolve();
  // What changed since the last update ran: runtime inputs, Desktop's own bundle, a restart asked for in the terminal.
  let pending = { runtime: false, desktop: false, restart: false };
  // Runtime sources changed since the last runtime build.
  let runtimeDirty = true;
  let runtimeBuilt = false;
  // A built runtime that is not in apps/desktop/resources/runtime yet (a tab with unsaved work held it).
  let runtimeStaged = false;
  // Main/preload sources changed since the running app was built: applied only by a restart.
  let desktopDirty = true;
  // The command line's own source changed since the runtime was last built (see `desktopRunsChange`).
  let commandLine = false;
  let timer;
  let stopping = false;
  let requests = 0;

  function run(command, args, cwd = ROOT, extraEnv = {}) {
    abort.signal.throwIfAborted();
    return new Promise((done, fail) => {
      // A group of its own lets cleanup stop Vite builds spawned by build.mjs as well.
      // `npm.cmd` on Windows starts only through a shell (Node refuses it with EINVAL otherwise); its arguments here are plain words.
      const shell = process.platform === 'win32' && /\.cmd$/i.test(command);
      const child = spawn(command, args, { cwd, env: { ...process.env, ...extraEnv }, stdio: 'inherit', detached: process.platform !== 'win32', shell });
      const cancel = () => {
        if (!child.pid) return;
        try {
          if (process.platform === 'win32') child.kill();
          else process.kill(-child.pid, 'SIGTERM');
        } catch (error) { if (error.code !== 'ESRCH') log(error.message); }
      };
      abort.signal.addEventListener('abort', cancel, { once: true });
      const clean = () => abort.signal.removeEventListener('abort', cancel);
      child.once('error', (error) => { clean(); fail(error); });
      child.once('exit', (code, signal) => {
        clean();
        if (code === 0) done();
        else fail(new Error(`${command} ${args.join(' ')} exited ${code ?? signal}`));
      });
    });
  }
  // Vite sets NODE_ENV=development in the runner. Artifact/Shell builds must still bundle production React.
  const node = (file, cwd = ROOT) => run(process.execPath, [file], cwd, { NODE_ENV: 'production' });

  function launch() {
    abort.signal.throwIfAborted();
    const binary = createRequire(join(APP, 'package.json'))('electron');
    // A shared home's daemon is the person's: a daemon this run starts for it keeps their runtime updates.
    const env = { ...process.env, OA_DESKTOP_RENDERER_URL: `${vite.resolvedUrls.local[0]}dev.html`, ...(profile.sharedHome ? {} : { OPEN_ARTIFACTS_RUNTIME_UPDATE: 'off' }) };
    if (profile.sharedHome) for (const name of ['OPEN_ARTIFACTS_RUNTIME_UPDATE', legacyEnvName('OPEN_ARTIFACTS_RUNTIME_UPDATE')]) delete env[name];
    // Parent agent/plugin runtime paths must not override this checkout's bundled runtime.
    // By their names before 0.23 too (OPEN_ARTIFACT_*), which the app's daemon would take for the new ones.
    for (const name of Object.keys(env)) if (/^OPEN_ARTIFACTS?_/.test(name) && /_(BIN|DIR|URL)$/.test(name)) delete env[name];
    for (const name of ['OPEN_ARTIFACTS_BUILTIN_TYPES', 'OPEN_ARTIFACTS_HARNESS_PROFILES']) {
      delete env[name];
      delete env[legacyEnvName(name)];
    }
    delete env.ELECTRON_RUN_AS_NODE;
    // The terminal's input is the launcher's (a typed `r` restarts), not the app's.
    const child = spawn(binary, [APP, ...profile.args], { env, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    const instance = { child, expected: false, ended: false, quitting: null, exited: null, ready: null };
    instance.exited = new Promise((done) => {
      const ended = (code) => {
        instance.ended = true;
        done();
        if (!instance.expected) finish(code ?? 1);
      };
      child.once('exit', ended);
      child.once('error', (error) => { log(`Electron: ${error.message}`); ended(1); });
    });
    instance.ready = new Promise((done, fail) => {
      const timeout = setTimeout(() => { clean(); fail(new Error('Electron did not become ready in 60 seconds')); }, 60_000);
      const message = (value) => { if (value?.type === 'desktop:dev:ready') { clean(); done(); } };
      const exited = () => { clean(); fail(new Error('Electron exited before it was ready')); };
      const clean = () => { clearTimeout(timeout); child.off('message', message); child.off('exit', exited); child.off('error', exited); };
      child.on('message', message);
      child.once('exit', exited);
      child.once('error', exited);
    });
    electron = instance;
    return instance.ready;
  }

  async function quit(instance) {
    if (!instance || instance.ended) return true;
    await instance.ready;
    return instance.quitting ??= new Promise((done, fail) => {
      const child = instance.child;
      const clean = () => { child.off('exit', exited); child.off('message', message); instance.quitting = null; };
      const exited = () => { clean(); done(true); };
      const message = (value) => { if (value?.type === 'desktop:dev:cancelled') { clean(); done(false); } };
      child.once('exit', exited);
      child.on('message', message);
      child.send({ type: 'desktop:dev:quit' }, (error) => { if (error) { clean(); fail(error); } });
    });
  }

  /** Asks the running app (`desktop:dev:runtime:*`, main.ts) and waits for its answer. */
  async function request(instance, type) {
    await instance.ready;
    const id = ++requests;
    return new Promise((done, fail) => {
      const child = instance.child;
      const clean = () => { child.off('message', message); child.off('exit', exited); };
      const message = (value) => {
        if (value?.type !== 'desktop:dev:reply' || value.id !== id) return;
        clean();
        if (value.error) fail(new Error(`Desktop: ${value.error}`));
        else done(value.value);
      };
      const exited = () => { clean(); fail(new Error('Electron exited')); };
      child.on('message', message);
      child.once('exit', exited);
      child.send({ type, id }, (error) => { if (error) { clean(); fail(error); } });
    });
  }

  /**
   * Puts the built runtime in while the app keeps running: the app stops its daemon, the runtime is copied in, the app
   * starts the daemon again and its tabs load again. A tab with unsaved work holds it, asking nothing.
   */
  async function swapRuntime() {
    if ((await request(electron, 'desktop:dev:runtime:stop')) === 'held') {
      log('A tab has unsaved work, so the new runtime waits: save it, then edit again or type r and Enter.');
      return false;
    }
    try {
      await node('scripts/build-runtime.ts', APP);
      pinDevelopmentRuntime(profile.home, JSON.parse(readFileSync(join(ROOT, 'packages/daemon/package.json'), 'utf8')).version);
      runtimeStaged = false;
    } finally {
      // When the copy failed, the app tries the runtime folder as it is; the copy is tried again on the next edit.
      await request(electron, 'desktop:dev:runtime:start').catch((error) => log(error.message));
    }
    return true;
  }

  async function stop() {
    if (stopping || abort.signal.aborted) return;
    stopping = true;
    try {
      if (await quit(electron)) finish();
      else log('Quit cancelled; development continues.');
    } catch (error) {
      log(error.message);
      finish(1);
    } finally { stopping = false; }
  }
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);

  /**
   * Brings the app up to date with what changed, without restarting it unless asked (`restart`, the terminal's `r`): a
   * restart brings the app to the front, which an edit made elsewhere must not do. Runtime changes are rebuilt and put
   * in with only the daemon restarted (the tabs load again); main/preload changes wait for a restart.
   */
  async function update({ runtime, desktop, restart }) {
    // A shared home's daemon never runs this checkout's runtime: after the first build, its inputs only matter to
    // Desktop's own bundle (`desktopBundles`), and to the command line Desktop runs itself, rebuilt when its source changed.
    if (runtime && sharedRuntimeChange({ sharedHome: profile.sharedHome, runtimeBuilt, commandLine })) runtimeDirty = true;
    if (desktop) desktopDirty = true;
    if (runtimeDirty) {
      log('Building the local runtime…');
      await node('scripts/build.mjs');
      await node('scripts/build-skill.mjs');
      runtimeDirty = false;
      runtimeBuilt = true;
      runtimeStaged = true;
      commandLine = false;
    }
    let built = false;
    const buildDesktop = async () => {
      if (!desktopDirty || built) return;
      log('Building Desktop…');
      await node('build.ts', APP);
      built = true;
    };
    if (electron && restart) {
      // Built before quitting, so a build error leaves the running app as it is.
      await buildDesktop();
      electron.expected = true;
      if (!(await quit(electron))) {
        electron.expected = false;
        log('Restart cancelled; save your work and type r and Enter to retry.');
        return;
      }
      electron = null;
    }
    if (!electron) {
      await buildDesktop();
      desktopDirty = false;
      if (runtimeStaged) {
        // A shared home's daemon serves the person's agents: it is neither stopped nor pinned to this checkout.
        if (!profile.sharedHome) await stopDaemon({ home: profile.home });
        await node('scripts/build-runtime.ts', APP);
        if (!profile.sharedHome) pinDevelopmentRuntime(profile.home, JSON.parse(readFileSync(join(ROOT, 'packages/daemon/package.json'), 'utf8')).version);
        runtimeStaged = false;
      }
      await launch();
      log('Ready. React/CSS: hot update; runtime: daemon restart, tabs reload; main/preload: type r and Enter to restart. Ctrl+C to stop.');
      return;
    }
    if (runtimeStaged) {
      if (profile.sharedHome) {
        // Only the command line Desktop runs uses this folder; the shared daemon is not this checkout's.
        await node('scripts/build-runtime.ts', APP);
        runtimeStaged = false;
        log('Runtime updated: the command line Desktop runs uses it from now on.');
      } else if (await swapRuntime()) log('Runtime updated: the daemon restarted with it and the open tabs reloaded; the app kept running.');
    }
    if (desktopDirty) log('Main process or preload changed: type r and Enter here to rebuild and restart Desktop (it comes to the front).');
  }

  async function drain() {
    while ((pending.runtime || pending.desktop || pending.restart) && !abort.signal.aborted) {
      const changes = pending;
      pending = { runtime: false, desktop: false, restart: false };
      try { await update(changes); }
      catch (error) { if (!abort.signal.aborted) log(`${error.message}\nFix the error and save again to retry.`); }
    }
  }

  try {
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    if (['vite', 'esbuild', '@vitejs/plugin-react', '@tailwindcss/vite'].some((name) => !existsSync(join(ROOT, 'node_modules', name, 'package.json')))) {
      log('Installing workspace dependencies…');
      await run(npm, ['ci', '--include=dev']);
    }
    if (['electron', 'react', 'react-dom', 'esbuild'].some((name) => !existsSync(join(APP, 'node_modules', name, 'package.json')))) {
      log('Installing Desktop dependencies…');
      await run(npm, ['ci', '--include=dev'], APP);
    }
    const electronPackage = createRequire(join(APP, 'package.json')).resolve('electron/package.json');
    const electronDir = dirname(electronPackage);
    const binaryFile = join(electronDir, 'path.txt');
    if (!existsSync(binaryFile) || !existsSync(join(electronDir, 'dist', readFileSync(binaryFile, 'utf8').trim()))) {
      log('Downloading Electron…');
      await node('node_modules/electron/install.js', APP);
    }
    ({ stopDaemon } = await import('../packages/harness-kit/src/daemon.ts'));
    process.env.NODE_ENV = 'development';
    const { createServer } = await import('vite');
    const { default: config } = await import('../apps/desktop/vite.config.ts');
    vite = await createServer({ ...config, configFile: false });
    await vite.listen();
    log(
      profile.sharedHome
        ? `Profile: ${profile.home} (shared: the library and daemon your agents use); renderer: ${vite.resolvedUrls.local[0]}dev.html`
        : `Profile: ${profile.home}; daemon port: ${profile.port}; renderer: ${vite.resolvedUrls.local[0]}dev.html`,
    );
    let initialized = false;
    vite.watcher.add(['packages', 'artifact-types', 'scripts', 'apps/desktop/src', 'apps/desktop/scripts', 'apps/desktop/build.ts', 'skills/open-artifacts/reference'].map((path) => join(ROOT, path)));
    vite.watcher.on('all', (event, file) => {
      if (!['add', 'change', 'unlink'].includes(event) || abort.signal.aborted) return;
      const path = relative(ROOT, file);
      const kind = changeKind(path);
      if (!kind) return;
      log(`Changed ${path}`);
      if (kind === 'runtime' && desktopRunsChange(path)) commandLine = true;
      if (kind === 'runtime') pending.runtime = true;
      if (kind === 'desktop' || desktopBundles(path)) pending.desktop = true;
      clearTimeout(timer);
      if (initialized) timer = setTimeout(() => { worker = worker.then(drain); }, 250);
    });
    // `r` and Enter in this terminal: rebuild what changed and restart the app (the only way it is ever restarted).
    terminal = createInterface({ input: process.stdin });
    terminal.on('line', (line) => {
      if (!isRestartCommand(line) || abort.signal.aborted) return;
      if (!initialized) return log('Still starting; type r again once it is ready.');
      pending.restart = true;
      clearTimeout(timer);
      worker = worker.then(drain);
    });
    await update({ runtime: false, desktop: false, restart: false });
    initialized = true;
    if (pending.runtime || pending.desktop) worker = worker.then(drain);
    process.exitCode = await finished;
  } catch (error) {
    if (abort.signal.aborted) process.exitCode = await finished;
    else { log(error.stack ?? error.message); process.exitCode = 1; }
  } finally {
    abort.abort();
    clearTimeout(timer);
    terminal?.close();
    process.stdin.pause();
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    try {
      await worker;
      if (electron && !electron.ended) {
        electron.expected = true;
        // Normal shutdown already got consent. A startup failure may precede the IPC listener.
        electron.child.kill('SIGKILL');
        await electron.exited;
      }
      await vite?.close();
      if (!profile.sharedHome) await stopDaemon?.({ home: profile.home });
    } finally {
      unlock();
    }
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) await runDesktop(process.argv.slice(2));
