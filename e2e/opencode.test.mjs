// OpenCode: the real OpenCode 2 (`opencode serve`, on a free port of its own) loading the plugin in plugins/opencode,
// against a real daemon (`open-artifacts daemon run`, from source) in a temporary OPEN_ARTIFACTS_HOME. The model is a
// scripted local endpoint (OpenAI chat completions, streamed) that OpenCode's configuration names as a provider, so
// nothing reaches the network. OpenCode runs with a HOME, XDG folders and TMPDIR of its own, so the person's OpenCode
// settings, sessions, sign-ins and background service are never read or touched. The suite talks to OpenCode over its
// HTTP API (`/api/session…`, basic auth with OPENCODE_SERVER_PASSWORD).
//
//  (a) A turn where the model calls Artifact {action: "list"}: the model is offered Artifact, ArtifactData and
//      ArtifactComments as functions of its own (not only inside Code Mode) with the daemon's input schemas, and its
//      system prompt has the `<open_artifacts>` section. While the call runs, the daemon lists an `opencode` adapter with
//      the `ses_…` session attached in the test folder, and the daemon's answer comes back as the tool result.
//  (b) A daemon error: Artifact {action: "read"} of an artifact that does not exist comes back to the model as a failed
//      tool result with the daemon's code.
//  (c) `open-artifacts doctor --harness opencode --session <id> --json`, the conformance script, passes every step; its
//      wake (a request from the page, the owner's words) starts an OpenCode turn whose last message is a user message
//      with the doctor's text.
//  (d) With a command-line `open-artifacts` skill in ~/.agents/skills (another app's), `/open-artifacts slides …`
//      (`POST /api/session/<id>/command`) sends the request with the plugin's skill, written for OpenCode's native tools.
//  (e) OpenCode's own `write` tool writes a file of an artifact the session made: the plugin reports it (`agent.wrote`),
//      and the daemon shows the session at work on that artifact (`owner.working`, which only a tool call naming the
//      artifact, a wake or a write sets), the turn's only Open Artifacts event.
//  (f) A page asks a model (`sample`), allowed to use OpenCode: the daemon lists OpenCode as a model source by its
//      adapter (the default tier, text only, answered whole), and the page's call, made through the Type API by a
//      local type's server as a page's would be, reaches the scripted model through OpenCode's `generate.text` as one
//      user message holding the daemon's system text and every turn under its role's tag, with no tools, on the
//      session's model and in no new session; the model's answer comes back to the page.
//  (g) Pages in OpenCode Desktop, as a window of it would see them: OpenCode lists the plugin with a GUI part
//      (`features.gui`) and serves its bundle (`dist/gui-experimental.cjs`, so `npm run build` first); the plugin's RPC
//      `state` gives the daemon's address; the model's Artifact {action: "open"} reaches the event stream as the RPC
//      event `open` (the session, the page, from the session's folder), and the window's answer through the RPC
//      (`opened`) makes the call say it opened; with no answer it says not opened once the plugin's wait is over.
//
// Which OpenCode: OA_E2E_OPENCODE_BIN, else an `opencode` on PATH whose major version is 2 or more, else on macOS the
// newest command line of OpenCode Desktop. With none, the suite is skipped and says why. OA_E2E_OPENCODE_PLUGIN points
// it at another copy of the plugin, such as the staged npm package installed in a folder.
//
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { api, readDaemon } from '@openartifactsai/harness-kit';
import { TOOL_DEFINITIONS, toolCallContent } from '@openartifactsai/protocol';
import { until } from './lib/http.mjs';
import { removeTmp, repoRoot, tmpDir } from './lib/target.mjs';

const T = { timeout: 180000 };
const CLI = path.join(repoRoot, 'packages', 'daemon', 'src', 'bin', 'open-artifacts.ts');
const PLUGIN = process.env.OA_E2E_OPENCODE_PLUGIN ? path.resolve(process.env.OA_E2E_OPENCODE_PLUGIN) : path.join(repoRoot, 'plugins', 'opencode');
const WAKE_TEXT = 'open-artifacts doctor is checking';
/** The body of the command-line skill planted in ~/.agents/skills: it must never reach the model. */
const PLANTED = 'E2E-PLANTED-COMMAND-LINE-SKILL';
/** Where (e) makes its artifact, relative to the session's folder, and what OpenCode's `write` puts in it. */
const NOTE_FOLDER = 'e2e-note';
const WRITTEN = '<!doctype html><meta charset="utf-8"><title>note</title><h1>E2E-WRITTEN by OpenCode</h1>\n';
const PASSWORD = 'e2e-opencode-password';
const MODEL = 'scripted/scripted-model';
/** Where (g) makes the artifact it opens, and how long the plugin waits there for an OpenCode Desktop window's answer. */
const OPEN_FOLDER = 'e2e-open';
const OPEN_WAIT_MS = 2000;
/** Where (f) makes its artifact, what its page asks with, and what the scripted model answers it. */
const SAMPLER_FOLDER = 'e2e-sampler';
const SAMPLE_MARK = 'E2E-SAMPLE';
const SAMPLE_ANSWER = 'The scripted model answered the page through OpenCode.';
/** The local type (f) makes its artifact of: its server makes the page's `sample` call through the Type API. */
const SAMPLER_SERVER = `import { createServer } from 'node:http';
const json = (res, body) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, 'http://local');
  if (pathname === '/__open-artifacts/health') return json(res, { openArtifacts: 1, type: process.env.OPEN_ARTIFACTS_TYPE });
  if (pathname === '/__open-artifacts/open') return req.resume(), json(res, { url: '/page' });
  if (pathname === '/e2e/sample' && req.method === 'POST') {
    let body = '';
    for await (const chunk of req) body += chunk;
    const answer = await fetch(process.env.OPEN_ARTIFACTS_DAEMON_URL + '/api/open-artifacts.type.sample', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + process.env.OPEN_ARTIFACTS_TYPE_TOKEN },
      body,
    });
    res.writeHead(answer.status, { 'content-type': answer.headers.get('content-type') ?? 'application/x-ndjson' });
    for await (const chunk of answer.body) res.write(chunk);
    return res.end();
  }
  res.writeHead(404).end();
});
server.listen(0, '127.0.0.1', () => console.log(JSON.stringify({ openArtifacts: 'ready', url: 'http://127.0.0.1:' + server.address().port + '/' })));
`;

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** The version `<bin> --version` prints (`opencode v2.5.1`), or null when it does not run. */
function versionOf(bin) {
  const run = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] });
  if (run.error || run.status !== 0) return null;
  return /(\d+)\.(\d+)\.(\d+)/.exec(`${run.stdout}\n${run.stderr}`)?.[0] ?? null;
}
const majorOf = version => Number(version.split('.')[0]);
const compareVersions = (a, b) => {
  const [x, y] = [a, b].map(v => v.split('.').map(n => Number.parseInt(n, 10) || 0));
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
};

/** OpenCode Desktop's command lines on macOS (`<version>-<arch>/opencode-cli`), the newest first, this machine's arch first. */
function desktopClis() {
  if (process.platform !== 'darwin') return [];
  const root = path.join(os.homedir(), 'Library', 'Application Support', 'ai.opencode.desktop', 'cli');
  let names;
  try {
    names = fs.readdirSync(root);
  } catch {
    return [];
  }
  const mine = process.arch === 'arm64' ? ['arm64', 'aarch64'] : ['x64', 'x86_64', 'amd64'];
  const parts = names.map(name => {
    const at = name.lastIndexOf('-');
    return { name, version: at > 0 ? name.slice(0, at) : name, arch: at > 0 ? name.slice(at + 1) : '' };
  });
  return parts
    .filter(part => mine.includes(part.arch))
    .sort((a, b) => compareVersions(b.version, a.version))
    .map(part => path.join(root, part.name, 'opencode-cli'))
    .filter(file => fs.existsSync(file));
}

/** The OpenCode 2 to run, `{ bin, version }`, or `{ why }` it cannot run here. */
function findOpenCode() {
  const named = process.env.OA_E2E_OPENCODE_BIN;
  if (named) {
    const version = versionOf(named);
    if (!version) return { why: `OA_E2E_OPENCODE_BIN (${named}) does not answer --version` };
    if (majorOf(version) < 2) return { why: `OA_E2E_OPENCODE_BIN is OpenCode ${version}; the plugin needs OpenCode 2` };
    return { bin: named, version };
  }
  const onPath = versionOf('opencode');
  if (onPath && majorOf(onPath) >= 2) return { bin: 'opencode', version: onPath };
  for (const bin of desktopClis()) {
    const version = versionOf(bin);
    if (version && majorOf(version) >= 2) return { bin, version };
  }
  const seen = onPath ? `the opencode on PATH is OpenCode ${onPath}` : 'no opencode on PATH';
  return { why: `no OpenCode 2 (${seen}, no OpenCode Desktop command line; or set OA_E2E_OPENCODE_BIN)` };
}

const found = findOpenCode();
const skip = found.why ?? false;
if (skip) console.log(`# opencode: skipped: ${skip}`);
else console.log(`# opencode: OpenCode ${found.version} (${found.bin}), plugin ${PLUGIN}`);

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

/** Signals a child and, when it was started in a group of its own, everything it started. */
function signal(child, name) {
  try {
    if (child.grouped) process.kill(-child.pid, name);
    else child.kill(name);
  } catch {}
}

async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise(resolve => child.once('exit', resolve));
  signal(child, 'SIGTERM');
  await Promise.race([exited, sleep(5000)]);
  if (child.exitCode === null && child.signalCode === null) signal(child, 'SIGKILL');
  // What it started may outlive it: the group goes too.
  if (child.grouped) signal(child, 'SIGKILL');
}

/** Starts a long-running process, its output kept in `child.log`; on POSIX in a process group of its own. */
function start(command, args, { env, cwd }) {
  const grouped = process.platform !== 'win32';
  const child = spawn(command, args, { env, cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: grouped });
  child.grouped = grouped;
  child.log = '';
  child.stdout.on('data', chunk => (child.log += chunk));
  child.stderr.on('data', chunk => (child.log += chunk));
  process.on('exit', () => child.exitCode === null && signal(child, 'SIGKILL'));
  return child;
}

/** Runs a command to its end; resolves with its exit code and output. */
function run(command, args, { env, cwd, timeout = 150000 }) {
  return new Promise(resolve => {
    const child = spawn(command, args, { env, cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', chunk => (stdout += chunk));
    child.stderr.on('data', chunk => (stderr += chunk));
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
    child.on('close', code => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

/** A message's text, whether its content is a string or a list of parts. */
const textOf = content => (typeof content === 'string' ? content : Array.isArray(content) ? content.map(p => p?.text ?? '').join('') : '');
const lastOf = body => body.messages.at(-1);
const userTexts = body => body.messages.filter(m => m.role === 'user').map(m => textOf(m.content));
const lastUser = body => userTexts(body).at(-1) ?? '';
const toolResults = body => body.messages.filter(m => m.role === 'tool');
const systemOf = body => body.messages.filter(m => m.role === 'system' || m.role === 'developer').map(m => textOf(m.content)).join('\n');
/** OpenCode asks the model for a session's title with no tools; every other request is the agent's. */
const isTitle = body => !body.tools?.length;
/** (f)'s page asking through OpenCode's `generate.text`: no tools either, and its mark in the text. */
const isSample = body => !body.tools?.length && userTexts(body).some(t => t.includes(SAMPLE_MARK));

/**
 * The scripted model: an OpenAI chat completions endpoint at `/v1/chat/completions`, streamed as OpenCode asks.
 * `reply(body)` answers each request with `{ tool, args }` (one tool call) or `{ text }`. Every request is kept in
 * `requests` (`{ body, session, answer }`), `answer` once it is answered.
 */
async function scriptedModel(reply) {
  const requests = [];
  const server = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url.endsWith('/models')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      return void res.end(JSON.stringify({ object: 'list', data: [{ id: 'scripted-model', object: 'model' }] }));
    }
    if (req.method !== 'POST' || !req.url.endsWith('/chat/completions')) return void res.writeHead(404).end();
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = JSON.parse(raw);
    const entry = { body, session: req.headers['x-opencode-session-id'] ?? null, answer: null };
    requests.push(entry);
    let answer;
    try {
      answer = isSample(body) ? { text: SAMPLE_ANSWER } : isTitle(body) ? { text: 'E2E session' } : await reply(body);
    } catch (error) {
      answer = { text: `script error: ${error.message}` };
    }
    const id = `cmpl_${requests.length}`;
    const finish = answer.tool ? 'tool_calls' : 'stop';
    const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 };
    if (!body.stream) {
      const message = answer.tool
        ? { role: 'assistant', content: null, tool_calls: [{ id: `call_${requests.length}`, type: 'function', function: { name: answer.tool, arguments: JSON.stringify(answer.args ?? {}) } }] }
        : { role: 'assistant', content: answer.text };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id, object: 'chat.completion', created: 0, model: body.model, choices: [{ index: 0, message, finish_reason: finish }], usage }));
      entry.answer = answer;
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    const send = data => res.write(`data: ${JSON.stringify({ id, object: 'chat.completion.chunk', created: 0, model: body.model, ...data })}\n\n`);
    if (answer.tool) {
      send({ choices: [{ index: 0, delta: { role: 'assistant', content: null, tool_calls: [{ index: 0, id: `call_${requests.length}`, type: 'function', function: { name: answer.tool, arguments: '' } }] }, finish_reason: null }] });
      send({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: JSON.stringify(answer.args ?? {}) } }] }, finish_reason: null }] });
    } else {
      send({ choices: [{ index: 0, delta: { role: 'assistant', content: '' }, finish_reason: null }] });
      send({ choices: [{ index: 0, delta: { content: answer.text }, finish_reason: null }] });
    }
    send({ choices: [{ index: 0, delta: {}, finish_reason: finish }] });
    send({ choices: [], usage });
    res.end('data: [DONE]\n\n');
    entry.answer = answer;
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { server, url: `http://127.0.0.1:${server.address().port}/v1`, requests };
}

describe('opencode: the plugin in the real OpenCode 2 against a real daemon', { skip }, () => {
  const ctx = {};

  /** OpenCode's HTTP API: its answer's JSON (`{ data }`), or null for an empty answer. */
  async function oc(method, route, body) {
    const res = await fetch(`${ctx.ocUrl}${route}`, {
      method,
      headers: { authorization: ctx.auth, ...(body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`OpenCode ${method} ${route}: ${res.status} ${text.slice(0, 500)}`);
    return text ? JSON.parse(text) : null;
  }

  /** The tail of what OpenCode and the daemon printed, for a failure's message. */
  const logs = () => `\n--- opencode serve:\n${ctx.serve?.log.slice(-6000) ?? ''}\n--- daemon:\n${ctx.daemon?.log.slice(-3000) ?? ''}`;

  /** A new OpenCode session in the test folder. */
  async function newSession() {
    const { data } = await oc('POST', '/api/session', { location: { directory: ctx.workspace } });
    assert.match(data?.id ?? '', /^ses_/, `OpenCode made no session: ${JSON.stringify(data)}`);
    return data.id;
  }

  /** The bodies of the agent's requests (not titles) of the conversation whose user said `marker`, oldest first. */
  const requestsWith = marker => ctx.model.requests.filter(r => !isTitle(r.body) && userTexts(r.body).some(t => t.includes(marker))).map(r => r.body);

  /** Waits until the model has answered a request `match` accepts, and returns that request's body. */
  async function answered(match, what, ms = 60000) {
    let entry;
    const ok = await until(() => (entry = ctx.model.requests.find(r => !isTitle(r.body) && r.answer && match(r.body))), ms, 100);
    assert.ok(ok, `the model was never asked ${what}${logs()}`);
    return entry.body;
  }

  /** Waits until OpenCode says the session's agent is not running. */
  async function settled(sessionID) {
    await oc('POST', `/api/experimental/session/${sessionID}/wait`).catch(() => null);
    const idle = await until(async () => !(await oc('GET', '/api/session/active')).data?.[sessionID], 30000, 200);
    assert.ok(idle, `the session ${sessionID} still runs${logs()}`);
  }

  /** The daemon's entry of an OpenCode session, or undefined. */
  const daemonSession = async sessionID => (await api(ctx.state, 'harnesses')).sessions.find(s => s.harness === 'opencode' && s.session === sessionID);

  /** One turn: sends `text` and waits until the model has answered after the tool result, and the agent stopped. */
  async function toolTurn(sessionID, text) {
    await oc('POST', `/api/session/${sessionID}/prompt`, { text });
    const done = await answered(b => lastOf(b).role === 'tool' && lastUser(b).includes(text), `for the turn after "${text}"'s tool call`);
    await settled(sessionID);
    return done;
  }

  before(async () => {
    const root = tmpDir('opencode');
    ctx.root = root;
    ctx.home = path.join(root, 'oa-home');
    ctx.userHome = path.join(root, 'home');
    ctx.workspace = path.join(root, 'work');
    const xdg = path.join(root, 'xdg');
    const builtin = path.join(root, 'builtin');
    const types = path.join(root, 'types');
    const dirs = { config: path.join(xdg, 'config'), data: path.join(xdg, 'data'), state: path.join(xdg, 'state'), cache: path.join(xdg, 'cache') };
    for (const dir of [ctx.userHome, ctx.workspace, builtin, types, path.join(root, 'tmp'), path.join(root, 'oa-workspace'), ...Object.values(dirs), path.join(dirs.config, 'opencode')]) fs.mkdirSync(dir, { recursive: true });
    // A local type the conformance script and (e) make their artifacts of.
    const note = path.join(types, 'note');
    fs.mkdirSync(note);
    fs.writeFileSync(path.join(note, 'artifact-type.json'), JSON.stringify({ name: 'Note', description: 'A one-page note as a local HTML file.', when: 'The person wants a short note.' }));
    fs.writeFileSync(path.join(note, 'index.html'), '<!doctype html><meta charset="utf-8"><title>note</title><h1>A note</h1>\n');
    // A local type with a server of its own, (f)'s: it asks the daemon's Type API with its token, as a page's call does.
    const sampler = path.join(types, 'sampler');
    fs.mkdirSync(sampler);
    fs.writeFileSync(path.join(sampler, 'artifact-type.json'), JSON.stringify({ name: 'Sampler', description: 'A page that asks a model.', entry: { start: { command: process.execPath, args: ['server.mjs'] }, open: true } }));
    fs.writeFileSync(path.join(sampler, 'server.mjs'), SAMPLER_SERVER);

    // Another app's command-line skill of the same id, and a second skill beside it that shows OpenCode reads the folder.
    const agentsSkills = path.join(ctx.userHome, '.agents', 'skills');
    fs.mkdirSync(path.join(agentsSkills, 'open-artifacts'), { recursive: true });
    fs.writeFileSync(
      path.join(agentsSkills, 'open-artifacts', 'SKILL.md'),
      `---\nname: open-artifacts\ndescription: Make an Open Artifacts from the command line.\n---\n\n${PLANTED}: run \`open-artifacts artifact '{"action":"quickstart"}'\` in your shell.\n`,
    );
    fs.mkdirSync(path.join(agentsSkills, 'e2e-probe'), { recursive: true });
    fs.writeFileSync(path.join(agentsSkills, 'e2e-probe', 'SKILL.md'), '---\nname: e2e-probe\ndescription: A skill that only shows OpenCode reads this folder.\n---\n\nNothing to do.\n');

    // The model's script: each case's prompt says what it asks for.
    ctx.listings = new Map();
    ctx.wrote = null;
    ctx.model = await scriptedModel(async body => {
      const last = lastOf(body);
      const asked = lastUser(body);
      if (last.role === 'tool') {
        // While the call's turn runs: what the daemon says about this harness's sessions.
        if (asked.includes('E2E-LIST')) ctx.listings.set(asked, await api(ctx.state, 'harnesses'));
        if (asked.includes('E2E-WRITE')) {
          // OpenCode's write is reported once its call ended: the daemon shows the session at work on the artifact.
          const root = path.join(ctx.workspace, NOTE_FOLDER);
          let artifact = null;
          await until(async () => {
            artifact = (await api(ctx.state, 'artifacts')).artifacts.find(a => a.root === root) ?? null;
            return artifact?.owner?.working === true;
          }, 20000, 100);
          ctx.wrote = artifact;
        }
        return { text: `tool said: ${textOf(last.content).slice(0, 2000)}` };
      }
      if (asked.includes(WAKE_TEXT)) return { text: 'Got it.' };
      if (asked.includes('E2E-LIST')) return { tool: 'Artifact', args: { action: 'list' } };
      if (asked.includes('E2E-BAD')) return { tool: 'Artifact', args: { action: 'read', url: 'open-artifacts://artifact/no-such-artifact' } };
      if (asked.includes('E2E-MAKE')) return { tool: 'Artifact', args: { action: 'publish', type_url: 'open-artifacts://type/note', title: 'E2E note', folder: NOTE_FOLDER, open: 'never' } };
      if (asked.includes('E2E-WRITE')) return { tool: 'write', args: { path: `${NOTE_FOLDER}/index.html`, content: WRITTEN } };
      if (asked.includes('E2E-OPEN')) return { tool: 'Artifact', args: { action: 'open', url: ctx.openUrl } };
      if (asked.includes('E2E-PAGE')) return { tool: 'Artifact', args: { action: 'publish', type_url: 'open-artifacts://type/sampler', title: 'E2E sampler', folder: SAMPLER_FOLDER, open: 'never' } };
      return { text: 'Done.' };
    });

    // OpenCode's configuration: the plugin, the scripted model as its only provider, and every tool allowed.
    fs.writeFileSync(
      path.join(dirs.config, 'opencode', 'opencode.jsonc'),
      `${JSON.stringify(
        {
          $schema: 'https://opencode.ai/config.json',
          update: 'disable',
          model: MODEL,
          plugins: [PLUGIN],
          providers: {
            scripted: {
              name: 'Scripted',
              env: ['SCRIPTED_API_KEY'],
              package: '@opencode/ai/providers/openai-compatible',
              settings: { baseURL: ctx.model.url },
              models: { 'scripted-model': { name: 'Scripted', capabilities: { tools: true, input: ['text'], output: ['text'] }, limit: { context: 100000, output: 4000 } } },
            },
          },
          permissions: [{ action: '*', resource: '*', effect: 'allow' }],
        },
        null,
        2,
      )}\n`,
    );

    ctx.env = { ...process.env };
    // Nothing of the person's OpenCode (a session this suite may run in, its config) nor an agent's session.
    for (const name of Object.keys(ctx.env)) if (name.startsWith('OPENCODE_')) delete ctx.env[name];
    for (const name of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION']) delete ctx.env[name];
    Object.assign(ctx.env, {
      HOME: ctx.userHome,
      XDG_CONFIG_HOME: dirs.config,
      XDG_DATA_HOME: dirs.data,
      XDG_STATE_HOME: dirs.state,
      XDG_CACHE_HOME: dirs.cache,
      TMPDIR: path.join(root, 'tmp'),
      OPENCODE_DISABLE_AUTOUPDATE: '1',
      OPENCODE_DISABLE_MODELS_FETCH: '1',
      OPENCODE_DISABLE_FREE_MODELS: '1',
      OPENCODE_OPEN_ARTIFACTS_DEBUG: '1',
      // (g): how long the plugin waits for an OpenCode Desktop window to show a page (8 s otherwise).
      OPENCODE_OPEN_ARTIFACTS_OPEN_WAIT_MS: String(OPEN_WAIT_MS),
      SCRIPTED_API_KEY: 'test-key',
      OPEN_ARTIFACTS_HOME: ctx.home,
      OPEN_ARTIFACTS_HOME_WORKSPACE: path.join(root, 'oa-workspace'),
      OPEN_ARTIFACTS_USER_TYPES: types,
      OPEN_ARTIFACTS_BUILTIN_TYPES: builtin,
      OPEN_ARTIFACTS_BROWSER: 'none',
      OPEN_ARTIFACTS_IDLE_MS: '0',
      OPEN_ARTIFACTS_WAKE_MERGE_MS: '20',
      // The plugin connects to this daemon; with none running a tool call would start this one too.
      OPEN_ARTIFACTS_DAEMON_BIN: CLI,
    });
    if (process.platform === 'win32') ctx.env.USERPROFILE = ctx.userHome;

    ctx.daemon = start(process.execPath, [CLI, 'daemon', 'run', '--port', String(await freePort())], { env: ctx.env, cwd: ctx.workspace });
    assert.ok(await until(() => fs.existsSync(path.join(ctx.home, 'daemon.json')), 30000), `the daemon did not start:\n${ctx.daemon.log}`);
    ctx.state = await readDaemon(ctx.home);
    assert.ok(ctx.state, 'daemon.json names no live daemon');

    // OpenCode's server on a port of its own: never the person's background service.
    const port = await freePort();
    ctx.ocUrl = `http://127.0.0.1:${port}`;
    ctx.auth = `Basic ${Buffer.from(`opencode:${PASSWORD}`).toString('base64')}`;
    ctx.serve = start(found.bin, ['serve', '--hostname', '127.0.0.1', '--port', String(port), '--print-logs'], { env: { ...ctx.env, OPENCODE_SERVER_PASSWORD: PASSWORD }, cwd: ctx.workspace });
    const up = await until(async () => {
      if (ctx.serve.exitCode !== null) return true;
      try {
        return (await fetch(`${ctx.ocUrl}/api/config`, { headers: { authorization: ctx.auth } })).ok;
      } catch {
        return false;
      }
    }, 60000, 250);
    assert.ok(up && ctx.serve.exitCode === null, `opencode serve did not start${logs()}`);
  });

  after(async () => {
    await stop(ctx.serve);
    await stop(ctx.daemon);
    await new Promise(resolve => (ctx.model ? ctx.model.server.close(resolve) : resolve()));
    removeTmp?.();
  });

  it('(a) offers the tools and the prompt, and a call reaches the daemon as the OpenCode session', T, async () => {
    const sessionID = await newSession();
    const text = 'E2E-LIST (a): list my artifacts';
    const done = await toolTurn(sessionID, text);
    const [first] = requestsWith(text);

    // The daemon's tools, as functions of the model's own (Code Mode lists a plugin's tools only in the system prompt).
    const { tools: definitions } = await api(ctx.state, 'tools');
    assert.deepEqual(definitions.map(d => d.name).sort(), TOOL_DEFINITIONS.map(d => d.name).sort());
    for (const definition of definitions) {
      const tool = (first.tools ?? []).find(t => t.function?.name === definition.name);
      assert.ok(tool, `the model is not offered ${definition.name}: ${JSON.stringify((first.tools ?? []).map(t => t.function?.name))}`);
      assert.equal(tool.type, 'function');
      assert.deepEqual(tool.function.parameters, definition.inputSchema, `${definition.name}'s parameters are not the daemon's`);
    }
    assert.match(systemOf(first), /<open_artifacts>[\s\S]*<\/open_artifacts>/);

    // The call's answer is the daemon's.
    const results = toolResults(done);
    assert.equal(results.length, 1, JSON.stringify(done.messages.map(m => m.role)));
    const result = textOf(results[0].content);
    const direct = await api(ctx.state, 'tools.call', { name: 'Artifact', arguments: { action: 'list' }, caller: { harness: 'opencode', session: sessionID, workspace: ctx.workspace } });
    for (const block of toolCallContent(direct).content) assert.ok(result.includes(block.text), `the tool result is not the daemon's answer:\n${result}\n--- the daemon:\n${block.text}`);
    assert.ok(Array.isArray(JSON.parse(result).artifacts), result);

    // While the call ran, the daemon had an opencode adapter with this session, live and running, in the test folder.
    const listing = ctx.listings.get(text);
    assert.ok(listing, 'the daemon was not asked while the call ran');
    assert.ok(listing.adapters.some(a => a.harness === 'opencode'), `no opencode adapter: ${JSON.stringify(listing.adapters)}`);
    const session = listing.sessions.find(s => s.harness === 'opencode' && s.session === sessionID);
    assert.ok(session, `no opencode session ${sessionID}: ${JSON.stringify(listing.sessions)}`);
    assert.equal(session.workspace, ctx.workspace);
    assert.equal(session.live, true);
    assert.equal(session.status, 'running');
    // The turn over, the daemon hears the session is idle.
    assert.ok(await until(async () => (await daemonSession(sessionID))?.status === 'idle', 15000), `the session never went idle: ${JSON.stringify(await daemonSession(sessionID))}`);
  });

  it('(b) a daemon error comes back to the model as a failed call', T, async () => {
    const sessionID = await newSession();
    const done = await toolTurn(sessionID, 'E2E-BAD (b): read a missing artifact');
    const [failed] = toolResults(done);
    assert.ok(failed, 'no tool result came back');
    // OpenCode gives a failed call's error as `{"error": {"type", "message"}, "content": []}`; the message is all the daemon said.
    const outer = JSON.parse(textOf(failed.content));
    assert.ok(outer.error, `not a failed call: ${textOf(failed.content)}`);
    assert.equal(JSON.parse(outer.error.message).error.code, 'not_found');
  });

  it('(c) the conformance script passes against OpenCode, and its wake starts a turn', T, async () => {
    const sessionID = await newSession();
    const text = 'E2E-LIST (c): attach this session';
    await toolTurn(sessionID, text);
    // Attached by its call, and idle once the turn ended.
    assert.ok(await until(async () => {
      const session = await daemonSession(sessionID);
      return session?.live && session.status === 'idle';
    }, 15000), `the session is not attached and idle: ${JSON.stringify(await daemonSession(sessionID))}`);

    const doctor = await run(process.execPath, [CLI, 'doctor', '--harness', 'opencode', '--session', sessionID, '--json'], { env: ctx.env, cwd: ctx.workspace });
    let report;
    try {
      report = JSON.parse(doctor.stdout);
    } catch {
      assert.fail(`doctor printed no JSON (exit ${doctor.code}):\n${doctor.stdout}\n${doctor.stderr}`);
    }
    const steps = report.findings.filter(f => f.id.startsWith('conformance.'));
    for (const f of steps.filter(f => f.status !== 'ok')) console.log(`# opencode: ${f.id} ${f.status}: ${f.message}${f.fix ? ` (${f.fix})` : ''}`);
    const failed = steps.filter(f => f.status === 'fail');
    assert.deepEqual(failed, [], `conformance failed:\n${JSON.stringify(steps, null, 2)}${logs()}`);
    for (const step of ['session', 'tools', 'commands', 'wake']) assert.equal(steps.find(f => f.id === `conformance.${step}`)?.status, 'ok', `${step}: ${JSON.stringify(steps, null, 2)}`);
    const nothingFailed = report.findings.filter(f => f.status === 'fail');
    assert.deepEqual(nothingFailed, [], `doctor found failures:\n${JSON.stringify(nothingFailed, null, 2)}`);

    // The wake started a turn of this session: the doctor's words, as the person's.
    const woken = await answered(b => userTexts(b).some(t => t.includes(text)) && lastOf(b).role === 'user' && textOf(lastOf(b).content).includes(WAKE_TEXT), 'the doctor\'s wake as a user message', 30000);
    assert.ok(woken);
  });

  it('(d) /open-artifacts sends the request with the plugin\'s skill, not another app\'s of the same name', T, async () => {
    const sessionID = await newSession();
    // OpenCode reads ~/.agents/skills (it lists e2e-probe), and offers the plugin's skill as open-artifacts.
    const skillFile = path.join(ctx.home, 'skills', 'opencode', 'open-artifacts', 'SKILL.md');
    let skills = [];
    const offered = await until(async () => {
      skills = (await oc('GET', `/api/skill?${new URLSearchParams({ 'location[directory]': ctx.workspace })}`)).data ?? [];
      return skills.some(s => s.id === 'e2e-probe') && skills.find(s => s.id === 'open-artifacts')?.path === skillFile;
    }, 30000, 250);
    assert.ok(offered, `OpenCode does not offer the plugin's skill: ${JSON.stringify(skills.map(s => ({ id: s.id, path: s.path })))}${logs()}`);

    await oc('POST', `/api/session/${sessionID}/command`, { name: 'open-artifacts', text: 'slides a test deck' });
    const body = await answered(b => lastUser(b).includes('slides a test deck'), 'for /open-artifacts slides a test deck');
    const message = lastUser(body);
    assert.match(message, /<skill_content name="open-artifacts">/);
    // Rendered for OpenCode: its native tools, and the page's button names it.
    assert.match(message, /Use the `Artifact`, `ArtifactData` and `ArtifactComments` tools\./);
    assert.match(message, /"Send to OpenCode"/);
    assert.ok(message.includes(`Base directory for this skill: ${path.dirname(skillFile)}`), message.slice(-1500));
    assert.match(fs.readFileSync(skillFile, 'utf8'), /^name: open-artifacts$/m);
    assert.ok(!JSON.stringify(body).includes(PLANTED), 'the model got the command-line skill');
    await settled(sessionID);
  });

  it('(e) a file OpenCode writes in an artifact is reported to the daemon', T, async () => {
    const sessionID = await newSession();
    await toolTurn(sessionID, 'E2E-MAKE (e): make a note');
    const root = path.join(ctx.workspace, NOTE_FOLDER);
    const artifactOf = async () => (await api(ctx.state, 'artifacts')).artifacts.find(a => a.root === root);
    const made = await artifactOf();
    assert.ok(made, `no artifact at ${root}`);
    assert.equal(made.owner?.session, sessionID);
    // That turn over, the session works on nothing: only the write can show it at work again.
    assert.ok(await until(async () => (await daemonSession(sessionID))?.status === 'idle' && (await artifactOf())?.owner?.working === false, 15000), `still at work: ${JSON.stringify((await artifactOf())?.owner)}`);

    await toolTurn(sessionID, 'E2E-WRITE (e): write the note');
    assert.equal(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), WRITTEN);
    assert.equal(ctx.wrote?.owner?.working, true, `the daemon did not show the session at work on the artifact after the write: ${JSON.stringify(ctx.wrote)}${logs()}`);
    // The daemon reads the file the write made.
    const read = await api(ctx.state, 'tools.call', { name: 'Artifact', arguments: { action: 'read', url: made.url, path: 'index.html' }, caller: { harness: 'e2e', session: 'reader', workspace: ctx.workspace } });
    assert.equal(read.error, undefined, JSON.stringify(read.error));
    assert.ok(JSON.stringify(read).includes('E2E-WRITTEN by OpenCode'), JSON.stringify(read).slice(0, 1000));
  });

  it('(f) a page that asks a model is answered by OpenCode, its round folded into one user message', T, async () => {
    const sessionID = await newSession();
    // The plugin declared `sample`: the daemon lists OpenCode as a model source by its adapter, text only, answered whole.
    let source;
    const listed = await until(async () => {
      source = (await api(ctx.state, 'models.list')).harnesses.find(h => h.provider === 'harness:opencode');
      return source?.way === 'adapter' && source.available === true;
    }, 30000, 200);
    assert.ok(listed, `OpenCode is not a model source by its adapter: ${JSON.stringify(source)}${logs()}`);
    assert.deepEqual({ tiers: source.tiers, stream: source.stream, tools: source.tools, images: source.images }, { tiers: ['default'], stream: false, tools: false, images: false });

    // The session makes the page, and the person lets it use OpenCode's model.
    await toolTurn(sessionID, 'E2E-PAGE (f): make a page that asks a model');
    const root = path.join(ctx.workspace, SAMPLER_FOLDER);
    const made = (await api(ctx.state, 'artifacts')).artifacts.find(a => a.root === root);
    assert.ok(made, `no artifact at ${root}${logs()}`);
    assert.equal(made.owner?.session, sessionID);
    const allowed = await api(ctx.state, 'grants.revoke', { scope: 'artifact', artifactId: made.id, provider: 'harness:opencode' });
    assert.equal(allowed.ok, true, JSON.stringify(allowed));

    // The page's call, through its type's server and the Type API, on the model of the session that made it.
    const page = await api(ctx.state, 'artifacts.preview', { id: made.id });
    assert.ok(page.page_url, JSON.stringify(page));
    const sessionsBefore = (await oc('GET', '/api/session')).data;
    assert.ok(Array.isArray(sessionsBefore) && sessionsBefore.some(s => s.id === sessionID), `OpenCode's sessions: ${JSON.stringify(sessionsBefore)?.slice(0, 500)}`);
    const asked = ctx.model.requests.length;
    const input = [
      { role: 'user', content: `${SAMPLE_MARK} (f): the first question` },
      { role: 'assistant', content: 'An earlier answer the page kept.' },
      { role: 'user', content: `${SAMPLE_MARK} (f): the question now` },
    ];
    const response = await fetch(new URL('/e2e/sample', page.page_url), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: made.id, view: 'e2e-view', runtime: 'page', images: false, input, modelTier: 'inherit', options: { cache: false } }),
      signal: AbortSignal.timeout(120000),
    });
    const events = (await response.text()).split('\n').filter(Boolean).map(line => JSON.parse(line));
    const done = events.at(-1);
    assert.equal(done?.t, 'done', `the call did not end with an answer: ${JSON.stringify(events)}${logs()}`);
    assert.equal(done.text, SAMPLE_ANSWER);

    // What reached the model: one request, one user message, no tools, the system text first and then every turn.
    const sent = ctx.model.requests.slice(asked).filter(r => isSample(r.body)).map(r => r.body);
    assert.equal(sent.length, 1, `the model was asked ${sent.length} times: ${JSON.stringify(sent)}`);
    const [body] = sent;
    assert.equal(body.model, 'scripted-model');
    assert.deepEqual(body.messages.map(m => m.role), ['user'], JSON.stringify(body.messages));
    assert.ok(!body.tools?.length, `tools were sent: ${JSON.stringify(body.tools)}`);
    const prompt = textOf(body.messages[0].content);
    const order = [
      '<system>\nYou are answering a request that a web page (an artifact) sends on behalf of the person using it.',
      `<user>\n${input[0].content}\n</user>`,
      `<assistant>\n${input[1].content}\n</assistant>`,
      `<user>\n${input[2].content}\n</user>`,
    ].map(part => prompt.indexOf(part));
    assert.ok(order.every((at, i) => at >= 0 && (i === 0 || at > order[i - 1])), `the turns are not folded in order (${order}):\n${prompt}`);
    // Not a session's turn: OpenCode made no session for it.
    assert.deepEqual((await oc('GET', '/api/session')).data.map(s => s.id), sessionsBefore.map(s => s.id));
  });

  // Last: its window's hello counts for minutes, and every later `host.open` would wait for that window.
  it('(g) Artifact open reaches OpenCode Desktop\'s windows through the plugin\'s RPC, and a window\'s answer counts', T, async () => {
    const where = new URLSearchParams({ 'location[directory]': ctx.workspace });
    // OpenCode lists the plugin with a GUI part, and serves the bundle Desktop runs in its windows.
    const listed = await oc('GET', `/api/plugin?${where}`);
    const plugins = Array.isArray(listed) ? listed : (listed?.data ?? []);
    const plugin = plugins.find(p => p.id === 'open-artifacts');
    assert.ok(plugin, `OpenCode does not list the plugin: ${JSON.stringify(listed).slice(0, 1500)}`);
    assert.equal(plugin.features?.gui, true, JSON.stringify(plugin));
    const served = await oc('GET', `/api/plugin/gui?${new URLSearchParams({ id: 'open-artifacts', ...Object.fromEntries(where) })}`);
    const gui = served?.data ?? served;
    const bundle = path.join(PLUGIN, 'dist', 'gui-experimental.cjs');
    assert.ok(fs.existsSync(bundle), `no ${bundle}: run npm run build -- --only opencode`);
    assert.equal(gui?.code, fs.readFileSync(bundle, 'utf8'), 'OpenCode serves another bundle');

    // A window's hello: the daemon's address.
    const { output: state } = await oc('POST', `/api/rpc/open-artifacts/state?${where}`, { input: {} });
    const origin = new URL(ctx.state.url).origin;
    assert.deepEqual(state, { origin, libraryUrl: `${origin}/` });

    // The `open` events, as a window's subscription gets them; `ctx.answerOpen` answers them as the window would.
    const events = [];
    const stream = new AbortController();
    const response = await fetch(`${ctx.ocUrl}/api/event?${new URLSearchParams({ types: 'rpc.open-artifacts.open' })}`, { headers: { authorization: ctx.auth, accept: 'text/event-stream' }, signal: stream.signal });
    assert.ok(response.ok, `OpenCode's events: ${response.status}`);
    let connected = false;
    const reading = (async () => {
      const decoder = new TextDecoder();
      let buffer = '';
      try {
        for await (const chunk of response.body) {
          buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, '\n');
          let at;
          while ((at = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, at);
            buffer = buffer.slice(at + 2);
            const data = block.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
            if (!data) continue;
            const event = JSON.parse(data);
            if (event.type === 'server.connected') connected = true;
            if (event.type !== 'rpc.open-artifacts.open') continue;
            events.push(event);
            await ctx.answerOpen?.(event);
          }
        }
      } catch {}
    })();
    try {
      assert.ok(await until(() => connected, 15000, 50), 'OpenCode\'s event stream did not start');

      // An artifact the session made, not opened.
      const sessionID = await newSession();
      const made = await api(ctx.state, 'tools.call', { name: 'Artifact', arguments: { action: 'publish', type_url: 'open-artifacts://type/note', title: 'E2E open', folder: OPEN_FOLDER, open: 'never' }, caller: { harness: 'opencode', session: sessionID, workspace: ctx.workspace } });
      const artifact = JSON.parse(toolCallContent(made).content[0].text);
      assert.ok(artifact.url && artifact.view_url, JSON.stringify(made).slice(0, 1000));
      ctx.openUrl = artifact.url;

      // The window holds the session: it answers that it showed the page.
      ctx.answerOpen = event => oc('POST', `/api/rpc/open-artifacts/opened?${new URLSearchParams({ 'location[directory]': event.location.directory })}`, { input: { id: event.data.id, opened: true } });
      const shown = await toolTurn(sessionID, 'E2E-OPEN (g): show the note');
      assert.equal(events.length, 1, JSON.stringify(events));
      const [event] = events;
      assert.equal(event.location?.directory, ctx.workspace);
      assert.equal(event.data.session, sessionID);
      assert.equal(event.data.url, artifact.view_url);
      assert.equal(event.data.title, 'E2E open');
      assert.match(event.data.id, /^[0-9a-f-]{36}$/);
      const result = JSON.parse(textOf(toolResults(shown)[0].content));
      assert.equal(result.opened, true, `${JSON.stringify(result)}${logs()}`);
      assert.equal(result.opened_in, undefined, JSON.stringify(result));

      // No window answers: once the wait is over, not opened (no browser here, OPEN_ARTIFACTS_BROWSER=none).
      ctx.answerOpen = null;
      const started = Date.now();
      const missed = await toolTurn(sessionID, 'E2E-OPEN (g): show the note again');
      assert.equal(events.length, 2, JSON.stringify(events));
      // The session's history has the first call's result too: this turn's is the last.
      const again = JSON.parse(textOf(toolResults(missed).at(-1).content));
      assert.equal(again.opened, false, `${JSON.stringify(again)}${logs()}`);
      assert.equal(again.view_url, artifact.view_url);
      assert.ok(Date.now() - started >= OPEN_WAIT_MS, `answered before the wait was over (${Date.now() - started} ms)`);
    } finally {
      ctx.answerOpen = null;
      stream.abort();
      await reading;
    }
  });
});
