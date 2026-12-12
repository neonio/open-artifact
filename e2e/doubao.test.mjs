// The Doubao Work (豆包工作) plugin, as a person uploads it and Doubao runs it: the light skill the skill build writes
// (`skills/open-artifacts/vendor/agent-plugins/doubao/`, the same files as `dist/plugins/doubao/`), zipped the way
// `scripts/build-plugins.mjs` zips it, then installed where Doubao copies a skill (a folder whose path has a space) and
// run as Doubao runs a command: `node "<skill>/scripts/open-artifacts.mjs" …` in a task folder, with Doubao's
// variables. The runtime it downloads is this build's `@openartifactsai/cli` (the built skill, `npm pack`ed) on a fake
// npm registry on 127.0.0.1; no test reaches the network.
//
//  (a) The ZIP Doubao takes: within its limits (size, entries, file size), `plugin.json` with the `com.doubao` texts
//      and a 512×512 icon, `skills/open-artifacts/` with SKILL.md (front matter Doubao takes, the quoted command line),
//      `reference/new-type.md` and the launcher; no checker problem. The ZIP `build-plugins.mjs` wrote is checked too
//      when it is there.
//  (b) `runtime-path` with nothing installed: no runtime, and where the first call would download it from; nothing is
//      asked of the registry.
//  (c) Runtime downloads turned off for the computer: the command is refused with how to install a runtime by hand,
//      and nothing is asked of the registry.
//  (d) The first call downloads exactly this build's version, verifies it, installs it in `<home>/runtime/<version>/`
//      and runs it: `artifact list types` answers from a daemon started from that runtime, as harness `doubao`. The
//      registry sends the package metadata gzip-encoded, as registry.npmmirror.com does.
//  (e) An artifact made in a Doubao task goes in the task folder (`artifacts/<slug>`) and belongs to that task
//      (`MCP_VM_CONVERSATION_ID`).
//  (f) The second call downloads nothing; `runtime-path` names the installed runtime.
//  (g) Run from the skill's own folder, that folder is not taken for a workspace.
//
// Needs `npm run build` and `node scripts/build-skill.mjs`; skipped, and says why, otherwise. No browser.
//
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { gzipSync } from 'node:zlib';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { DOUBAO_LIMITS, DOUBAO_ZIP_NAME, doubaoZipProblems, readFrontmatter, writeDoubaoZip } from '../packages/daemon/src/doubao-package.ts';
import { unpackEntrySync, zipEntries } from '../packages/server-sdk/src/zip.ts';
import { run } from './lib/cli.mjs';
import { alive, until } from './lib/http.mjs';
import { removeTmp, repoRoot, tmpDir } from './lib/target.mjs';

const T = { timeout: 300000 };
const SKILL = path.join(repoRoot, 'skills', 'open-artifacts');
const BUILT = path.join(SKILL, 'vendor', 'agent-plugins', 'doubao');
const LAUNCHER = path.join('skills', 'open-artifacts', 'scripts', 'open-artifacts.mjs');

/** Why this suite cannot run here, or false. */
function skipReason() {
  const needed = ['vendor/open-artifacts.mjs', 'vendor/runtime.json', 'vendor/shell', `vendor/agent-plugins/doubao/${LAUNCHER.split(path.sep).join('/')}`];
  const missing = needed.filter(f => !fs.existsSync(path.join(SKILL, f)));
  return missing.length ? `the skill folder is not built (npm run build, node scripts/build-skill.mjs): no ${missing.join(', ')}` : false;
}
const skip = skipReason();
if (skip) console.log(`# doubao: skipped: ${skip}`);
const version = skip ? '0.0.0' : JSON.parse(fs.readFileSync(path.join(SKILL, 'vendor', 'runtime.json'), 'utf8')).version;

/** A TCP port nobody listens on now. */
function freePort() {
  return new Promise((resolve, reject) => {
    const server = createNetServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

/** This build's `@openartifactsai/cli`, packed by npm from the built skill (as scripts/build-npm.mjs stages it). */
function packRuntime(work) {
  const staged = path.join(work, 'cli');
  fs.cpSync(SKILL, staged, { recursive: true });
  const { protocols } = JSON.parse(fs.readFileSync(path.join(SKILL, 'vendor', 'runtime.json'), 'utf8'));
  const pkg = {
    name: '@openartifactsai/cli',
    version,
    type: 'module',
    bin: { 'open-artifacts': 'scripts/open-artifacts.mjs' },
    files: ['scripts', 'vendor', 'reference', 'SKILL.md'],
    engines: { node: '>=22.18' },
    openArtifacts: { protocols },
  };
  fs.writeFileSync(path.join(staged, 'package.json'), JSON.stringify(pkg, null, 2));
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const packed = spawnSync(npm, ['pack', staged, '--pack-destination', work, '--json', '--silent'], { encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 64 << 20 });
  assert.equal(packed.status, 0, packed.stderr);
  const data = fs.readFileSync(path.join(work, path.basename(JSON.parse(packed.stdout)[0].filename)));
  return { pkg, data, integrity: `sha512-${createHash('sha512').update(data).digest('base64')}` };
}

/** A fake npm registry with one version of `@openartifactsai/cli`; records the paths asked for. */
async function startRegistry(runtime) {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url ?? '');
    const base = `http://127.0.0.1:${server.address().port}`;
    if (req.url === '/@openartifactsai%2fcli') {
      const packument = { name: runtime.pkg.name, 'dist-tags': { latest: version }, versions: { [version]: { ...runtime.pkg, dist: { tarball: `${base}/tarballs/cli.tgz`, integrity: runtime.integrity } } } };
      // gzip-encoded with the encoded size as content-length, as registry.npmmirror.com (Doubao's npm registry) sends it.
      const body = gzipSync(JSON.stringify(packument));
      res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip', 'content-length': String(body.length) });
      return res.end(body);
    }
    if (req.url === '/tarballs/cli.tgz') {
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(runtime.data.length) });
      return res.end(runtime.data);
    }
    res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${server.address().port}/`, requests, close: () => new Promise(resolve => server.close(resolve)) };
}

describe('Doubao Work plugin: the ZIP, the launcher and the runtime it downloads', { skip }, () => {
  const ctx = {};

  /** The launcher as Doubao runs it, in `cwd` (the task folder), with `extra` variables. */
  const launch = (args, { cwd = ctx.task, extra = {}, timeout = 240000 } = {}) => run(ctx.launcher, args, { cwd, env: { ...ctx.env, ...extra }, timeout });
  /** An `artifact` call through the launcher; its JSON answer. */
  const artifact = async (args, options) => {
    const r = await launch(['artifact', JSON.stringify(args)], options);
    assert.ok(r.json, `artifact ${JSON.stringify(args)}: ${r.stdout}${r.stderr}`);
    assert.equal(r.json.error, undefined, JSON.stringify(r.json.error));
    return r.json;
  };

  before(async () => {
    const root = tmpDir('doubao');
    ctx.userHome = path.join(root, 'user home');
    ctx.home = path.join(root, 'oa-home');
    // Where Doubao copies a personal plugin's skill, and a task folder.
    ctx.skill = path.join(ctx.userHome, 'Library', 'Application Support', 'DoubaoWork', 'Default', '.doubaowork', 'agent_mode', 'workspace', '.user_skills', 'open-artifacts');
    ctx.task = path.join(ctx.userHome, 'DoubaoWork', 'chats', '2026-12-08', 'e2e-task');
    fs.mkdirSync(ctx.task, { recursive: true });
    ctx.launcher = path.join(ctx.skill, 'scripts', 'open-artifacts.mjs');
    // A static user type, so making an artifact needs no type server.
    const types = path.join(root, 'types');
    fs.mkdirSync(path.join(types, 'note'), { recursive: true });
    fs.writeFileSync(path.join(types, 'note', 'artifact-type.json'), JSON.stringify({ name: 'Note', description: 'A one-page note as a local HTML file.', when: 'The person wants a short note.' }));
    fs.writeFileSync(path.join(types, 'note', 'index.html'), '<!doctype html><meta charset="utf-8"><title>note</title><h1>A note</h1>\n');

    ctx.zip = path.join(root, DOUBAO_ZIP_NAME);
    ctx.written = await writeDoubaoZip(BUILT, ctx.zip);
    ctx.runtime = packRuntime(tmpDir('doubao-npm'));
    ctx.registry = await startRegistry(ctx.runtime);
    const env = { ...process.env };
    for (const name of Object.keys(env)) if (/^OPEN_ARTIFACTS?_/.test(name) || /^npm_/i.test(name) || name.startsWith('NODE_')) delete env[name];
    ctx.env = {
      ...env,
      HOME: ctx.userHome,
      USERPROFILE: ctx.userHome,
      OPEN_ARTIFACTS_HOME: ctx.home,
      OPEN_ARTIFACTS_HOME_WORKSPACE: path.join(root, 'OpenArtifacts'),
      OPEN_ARTIFACTS_REGISTRY: ctx.registry.url,
      OPEN_ARTIFACTS_MACHINE_POLICY: path.join(root, 'no-policy.json'),
      OPEN_ARTIFACTS_USER_TYPES: types,
      OPEN_ARTIFACTS_TYPE_SERVER_HOME: path.join(root, 'type-servers'),
      OPEN_ARTIFACTS_PORT: String(await freePort()),
      OPEN_ARTIFACTS_BROWSER: 'none',
      OPEN_ARTIFACTS_IDLE_MS: '0',
      // What Doubao Work sets in a local task's commands.
      DOUBAO_OFFICE_AGENT_NAME: 'doubao_moa',
      DOUBAO_SANDBOX_TYPE: 'Local',
      MCP_VM_CONVERSATION_ID: 'conversation-e2e-1',
    };
  });

  after(async () => {
    try {
      const state = JSON.parse(fs.readFileSync(path.join(ctx.home, 'daemon.json'), 'utf8'));
      if (state?.pid && alive(state.pid)) {
        process.kill(state.pid, 'SIGTERM');
        await until(() => !alive(state.pid), 10000);
      }
    } catch {}
    await ctx.registry?.close();
    removeTmp();
  });

  it('(a) the ZIP is one Doubao takes, and Doubao installs its skill', T, () => {
    const zip = fs.readFileSync(ctx.zip);
    assert.deepEqual(doubaoZipProblems(zip), []);
    const { entries } = zipEntries(zip);
    assert.ok(zip.length <= DOUBAO_LIMITS.zipBytes && entries.length <= DOUBAO_LIMITS.entries);
    assert.ok(entries.every(e => e.size <= DOUBAO_LIMITS.fileBytes));
    const names = entries.map(e => e.name);
    for (const name of ['plugin.json', 'com.doubao/assets/plugin-icon.png', 'skills/open-artifacts/SKILL.md', 'skills/open-artifacts/reference/new-type.md', 'skills/open-artifacts/scripts/open-artifacts.mjs']) assert.ok(names.includes(name), `${name} in ${names.join(', ')}`);
    assert.ok(!names.some(n => /(^|\/)(src|test|hooks|node_modules)\//.test(n) || n.endsWith('.ts') || /^README(\.zh-CN)?\.md$/.test(n)), names.join(', '));
    const read = name => unpackEntrySync(zip, entries.find(e => e.name === name), DOUBAO_LIMITS.fileBytes);
    assert.equal(JSON.parse(read('plugin.json').toString('utf8')).version, version);
    const skill = read('skills/open-artifacts/SKILL.md').toString('utf8');
    const front = readFrontmatter(skill);
    assert.equal(front.values.get('name'), 'open-artifacts');
    assert.equal(front.values.get('metadata').get('generated-by'), `open-artifacts ${version}`);
    assert.ok(skill.includes(`node "<skill>/scripts/open-artifacts.mjs" artifact '{"action":"list","scope":"types"}'`));
    const launcher = read('skills/open-artifacts/scripts/open-artifacts.mjs');
    assert.ok(launcher.length < 200_000, `the launcher is ${launcher.length} bytes`);
    assert.ok(!/from ['"](?!node:)[^'"]+['"]/.test(launcher.toString('utf8')), 'the launcher imports Node built-ins only');
    // The ZIP the plugins build wrote, when there is one, passes too.
    const dist = path.join(repoRoot, 'dist', 'plugins', DOUBAO_ZIP_NAME);
    if (fs.existsSync(dist)) assert.deepEqual(doubaoZipProblems(fs.readFileSync(dist)), [], dist);
    // Installed as Doubao installs a personal plugin: its skill folder copied to the app's skills.
    for (const entry of entries.filter(e => e.name.startsWith('skills/open-artifacts/'))) {
      const file = path.join(ctx.skill, ...entry.name.slice('skills/open-artifacts/'.length).split('/'));
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, unpackEntrySync(zip, entry, DOUBAO_LIMITS.fileBytes));
    }
    assert.ok(fs.existsSync(ctx.launcher));
  });

  it('(b) runtime-path: no runtime yet, and where it would come from', T, async () => {
    const r = await launch(['runtime-path']);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(r.json.runtime, null);
    assert.equal(r.json.required, version);
    assert.equal(r.json.home, ctx.home);
    assert.equal(r.json.download, `on first use: ${ctx.registry.url}`);
    assert.deepEqual(ctx.registry.requests, []);
  });

  it('(c) downloads turned off for the computer: refused, with how to install by hand', T, async () => {
    const r = await launch(['artifact', '{"action":"list","scope":"types"}'], { extra: { OPEN_ARTIFACTS_RUNTIME_UPDATE: 'off' } });
    assert.equal(r.code, 1);
    assert.ok(r.stderr.includes(`npm install -g @openartifactsai/cli@${version}`), r.stderr);
    assert.match(r.stderr, /Open Artifacts Desktop/);
    assert.deepEqual(ctx.registry.requests, []);
    assert.ok(!fs.existsSync(path.join(ctx.home, 'runtime', version)));
  });

  it('(d) the first call downloads this version, verifies it and runs it as harness doubao', T, async () => {
    const r = await launch(['artifact', '{"action":"list","scope":"types"}']);
    assert.equal(r.code, 0, `${r.stdout}\n${r.stderr}`);
    assert.match(r.stderr, new RegExp(`正在下载 Open Artifacts 运行时 ${version.replace(/\./g, '\\.')}`));
    assert.match(r.stderr, /已装好（sha512 已核对）/);
    assert.deepEqual(ctx.registry.requests, ['/@openartifactsai%2fcli', '/tarballs/cli.tgz']);
    const installed = path.join(ctx.home, 'runtime', version);
    const record = JSON.parse(fs.readFileSync(path.join(installed, '.install.json'), 'utf8'));
    assert.equal(record.integrity, ctx.runtime.integrity);
    assert.ok(fs.readdirSync(path.join(ctx.home, 'runtime')).every(name => !name.startsWith('.staging-')), 'no staging folder left');
    assert.ok((r.json.types ?? []).some(t => t.id === 'note'), r.stdout);
    const state = JSON.parse(fs.readFileSync(path.join(ctx.home, 'daemon.json'), 'utf8'));
    assert.equal(state.version, version);
    if (process.platform !== 'win32') {
      const command = spawnSync('ps', ['-o', 'command=', '-p', String(state.pid)], { encoding: 'utf8' }).stdout;
      assert.ok(command.includes(installed), `the daemon runs from the downloaded runtime: ${command}`);
    }
  });

  it('(e) an artifact made in a Doubao task goes in the task folder and belongs to the task', T, async () => {
    const made = await artifact({ action: 'publish', type_url: 'open-artifacts://type/note', title: 'Doubao note', open: 'never' });
    assert.ok(made.root.startsWith(path.join(ctx.task, 'artifacts') + path.sep), `in the task folder: ${made.root}`);
    const listed = await artifact({ action: 'list' });
    const mine = listed.artifacts.find(a => a.url === made.url);
    assert.ok(mine, JSON.stringify(listed.artifacts));
    assert.equal(mine.owner, 'doubao:conversation-e2e-1');
    assert.equal(mine.mine, true);
  });

  it('(f) the second call downloads nothing; runtime-path names the installed runtime', T, async () => {
    const before = ctx.registry.requests.length;
    const r = await launch(['artifact', '{"action":"list","scope":"types"}']);
    assert.equal(r.code, 0, r.stderr);
    assert.doesNotMatch(r.stderr, /正在下载/);
    const where = await launch(['runtime-path']);
    assert.equal(where.json.runtime, path.join(ctx.home, 'runtime', version));
    assert.equal(where.json.version, version);
    assert.equal(where.json.source, 'shared');
    assert.equal(ctx.registry.requests.length, before);
  });

  it('(g) run from the skill folder, the skill folder is not a workspace', T, async () => {
    const made = await artifact({ action: 'publish', type_url: 'open-artifacts://type/note', title: 'From the skill folder', open: 'never' }, { cwd: ctx.skill });
    assert.ok(!made.root.startsWith(ctx.skill + path.sep), `not in the skill folder: ${made.root}`);
  });
});
