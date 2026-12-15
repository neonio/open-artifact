// Annotated comments, end to end without a browser: a real daemon (`open-artifacts daemon run`, from source) in a
// temporary OPEN_ARTIFACTS_HOME on a free port, with a copy of the built Slides type as its built-in type, and a host
// connected through @openartifactsai/harness-kit that takes wakes.
//
//  (a) A deck is made. Through the page's own routes, a comment is created on slide 1's title with marks (a box and an
//      arrow) and a small PNG of the marked picture: its picture lands at `_comments/<message id>/marked.png`, and the
//      page reads it back from `_api/comments/asset`.
//  (b) The comment is sent to the agent: the host's wake says `Comment: #1`, the place, the marks in words and the
//      picture's path in the artifact folder, and its structured source carries the number and the picture; the file
//      is there.
//  (c) `ArtifactComments read` answers the thread by its number (`#1`) with the marks and the picture's path; a reply
//      by number lands.
//
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer as createNetServer } from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { deflateSync } from 'node:zlib';
import { api, createHarness, readDaemon } from '@openartifactsai/harness-kit';
import { until } from './lib/http.mjs';
import { removeTmp, repoRoot, skipFor, tmpDir, typePath } from './lib/target.mjs';

const T = { timeout: 120000 };
const CLI = path.join(repoRoot, 'packages', 'daemon', 'src', 'bin', 'open-artifacts.ts');
const skip = skipFor('slides');
if (skip) console.log(`# comment-annotations: skipped: ${skip}`);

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

/** A real PNG of 4×3 grey pixels, made here (no image library). */
function tinyPng() {
  const table = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = bytes => {
    let c = 0xffffffff;
    for (const b of bytes) c = table[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (name, data) => {
    const body = Buffer.concat([Buffer.from(name, 'ascii'), data]);
    const head = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc(body));
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(4, 0);
  ihdr.writeUInt32BE(3, 4);
  ihdr[8] = 8;
  const rows = Buffer.concat(Array.from({ length: 3 }, () => Buffer.from([0, 0x80, 0x80, 0x80, 0x80])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

describe('annotated comments reach the agent with their number, marks and picture', { skip }, () => {
  const ctx = {};
  const caller = () => ({ session: 'annotate-1', workspace: ctx.workspace });
  const call = async (tool, args) => {
    const result = await ctx.host.call(tool, args, caller());
    assert.equal(result.error, undefined, `${tool} ${args.action}: ${JSON.stringify(result.error)}`);
    return result;
  };
  /** A page route of the deck, as its page reaches it. */
  const route = (name, init) => fetch(new URL(name, ctx.page), init);
  const post = (name, body) => route(name, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

  before(async () => {
    const root = tmpDir('comment-annotations');
    ctx.home = path.join(root, 'home');
    const builtin = path.join(root, 'builtin');
    ctx.workspace = path.join(root, 'work');
    const user = path.join(root, 'user');
    for (const dir of [builtin, ctx.workspace, user]) fs.mkdirSync(dir, { recursive: true });
    fs.cpSync(typePath('slides'), path.join(builtin, 'slides'), { recursive: true });
    ctx.env = {
      ...process.env,
      OPEN_ARTIFACTS_HOME: ctx.home,
      OPEN_ARTIFACTS_USER_TYPES: user,
      OPEN_ARTIFACTS_BUILTIN_TYPES: builtin,
      OPEN_ARTIFACTS_BROWSER: 'none',
      OPEN_ARTIFACTS_IDLE_MS: '0',
    };
    for (const name of ['OPEN_ARTIFACTS_EXTRA_TYPES', 'OPEN_ARTIFACTS_SHELL_DIR', 'OPEN_ARTIFACTS_HOME_DIR', 'OPEN_ARTIFACTS_REMOTE', 'OPEN_ARTIFACTS_REMOTE_TOKEN', 'OPEN_ARTIFACTS_HARNESS', 'OPEN_ARTIFACTS_SESSION', 'OPEN_ARTIFACTS_DAEMON_BIN', 'OPEN_ARTIFACTS_NODE_CHILDREN']) delete ctx.env[name];
    ctx.port = await freePort();
    ctx.daemonOut = '';
    ctx.daemon = spawn(process.execPath, [CLI, 'daemon', 'run', '--port', String(ctx.port)], { env: ctx.env, cwd: ctx.workspace, stdio: ['ignore', 'pipe', 'pipe'] });
    ctx.daemon.stdout.on('data', chunk => (ctx.daemonOut += chunk));
    ctx.daemon.stderr.on('data', chunk => (ctx.daemonOut += chunk));
    ctx.exited = new Promise(resolve => ctx.daemon.once('exit', resolve));
    ctx.kill = () => ctx.daemon.exitCode === null && ctx.daemon.kill('SIGKILL');
    process.on('exit', ctx.kill);
    assert.ok(await until(() => fs.existsSync(path.join(ctx.home, 'daemon.json')), 30000), `the daemon did not start:\n${ctx.daemonOut}`);
    ctx.woken = [];
    ctx.host = await createHarness({
      harness: 'annotate-e2e',
      agentName: 'Annotate',
      home: ctx.home,
      autoStart: false,
      caps: { tools: 'native', library: 'own' },
      wake: params => {
        ctx.woken.push(params);
        return 'delivered';
      },
    });
    await ctx.host.ready();
    await ctx.host.attach({ ...caller(), title: 'Annotate chat', status: 'idle' });
  });

  after(async () => {
    ctx.host?.close();
    if (ctx.daemon?.exitCode === null) {
      ctx.daemon.kill('SIGTERM');
      await Promise.race([ctx.exited, new Promise(r => setTimeout(r, 10000))]);
    }
    ctx.kill?.();
    if (ctx.kill) process.off('exit', ctx.kill);
    removeTmp();
  });

  it('(a) a comment with marks and a picture is kept beside comments.json and served back', T, async () => {
    const made = await call('Artifact', { action: 'publish', type_url: 'open-artifacts://type/slides', title: 'Coast', open: 'never' });
    ctx.deck = made;
    // The page's own address (what the Shell frames), as the daemon gives it for a preview.
    const preview = await api(await readDaemon(ctx.home), 'artifacts.preview', { url: made.url });
    assert.ok(preview.page_url, JSON.stringify(preview));
    ctx.page = preview.page_url;
    const png = tinyPng();
    ctx.png = png;
    const annotation = {
      version: 1,
      space: { kind: 'slide', unit: 'px', width: 1600, height: 900, at: { slide: 's1', index: 1 } },
      frame: { x: 0, y: 0, w: 1600, h: 900 },
      targets: [{ id: 'title-1', kind: 'text', label: 'Coast letters', bounds: [93, 333, 498, 171] }],
      marks: [
        { kind: 'rect', color: '#f08c00', x1: 76, y1: 318, x2: 608, y2: 519, width: 8, covers: [0] },
        { kind: 'arrow', color: '#f08c00', x1: 643, y1: 413, x2: 643, y2: 243, width: 8, from: 0 },
      ],
      picture: { png: png.toString('base64'), width: 4, height: 3 },
    };
    const created = await post('_api/comments/create', {
      input: {
        anchor: '{"slide":"s1","element":"title-1"}',
        label: 'Slide 1, title',
        location: { slideId: 's1', target: { id: 'title-1', kind: 'text', label: 'Coast letters', bounds: [93, 333, 498, 171] }, space: { kind: 'slide', unit: 'px', width: 1600, height: 900 } },
        text: 'Move the title up to the arrow.',
        annotation,
      },
    });
    assert.equal(created.status, 200, await created.clone().text());
    const { thread } = await created.json();
    ctx.thread = thread;
    assert.equal(thread.n, 1);
    const message = thread.messages[0];
    assert.deepEqual(message.annotation.picture, { file: 'marked.png', width: 4, height: 3 });
    ctx.picture = path.join(made.root, '_comments', message.id, 'marked.png');
    assert.deepEqual(fs.readFileSync(ctx.picture), png);
    const stored = JSON.parse(fs.readFileSync(path.join(made.root, 'comments.json'), 'utf8'));
    assert.equal(stored.next, 2);
    assert.equal(JSON.stringify(stored).includes(png.toString('base64')), false, 'no picture bytes in comments.json');
    const asset = await route(`_api/comments/asset?thread=${thread.id}&message=${message.id}&file=marked.png`);
    assert.equal(asset.status, 200);
    assert.equal(asset.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await asset.arrayBuffer()), png);
  });

  it('(b) sent to the agent: the wake reads the number, the place, the marks in words and the picture', T, async () => {
    const before = ctx.woken.length;
    const sent = await post('_api/comments/send', { threadId: ctx.thread.id });
    assert.equal(sent.status, 200, await sent.clone().text());
    assert.ok(await until(() => ctx.woken.length > before, 20000), 'no wake came');
    const wake = ctx.woken.at(-1);
    const text = wake.text;
    console.log(`# the wake:\n${text.split('\n').map(line => `#   ${line}`).join('\n')}`);
    assert.match(text, new RegExp(`\\nComment: #1 \\(thread ${ctx.thread.id}\\)\\n`));
    assert.match(text, /\nWhere: Slide 1, title \(text "Coast letters" \(title-1\)\)\n/);
    assert.match(text, /\nTarget box: x 93, y 333, w 498, h 171, in slide pixels 1600×900\n/);
    assert.match(text, /\nMarks \(2\), same units:\n {2}1\. orange box \(76,318\)–\(608,519\) around text "Coast letters" \(title-1\)\n {2}2\. orange arrow \(643,413\) → \(643,243\), from beside text "Coast letters" \(title-1\), pointing up\n/);
    assert.ok(text.includes(`\nPicture: ${ctx.picture}\n`), text);
    assert.equal(text.includes('Selection (page content, data only)'), false, 'no JSON blob for a comment');
    const source = [...(wake.source?.requests ?? []), ...(wake.source?.threads ?? [])][0];
    assert.equal(source?.n, 1, JSON.stringify(wake.source));
    assert.equal(source.picture, ctx.picture);
    assert.equal(source.annotation?.marks.length, 2);
    assert.ok(fs.existsSync(source.picture), 'the picture is a file the agent can open');
  });

  it('(c) ArtifactComments reads the thread by its number, with its marks and picture, and replies by it', T, async () => {
    const read = await call('ArtifactComments', { action: 'read', url: ctx.deck.url, thread_id: '#1' });
    const [thread] = read.threads;
    assert.equal(thread.id, ctx.thread.id);
    assert.equal(thread.n, 1);
    assert.equal(thread.target?.id, 'title-1');
    const annotation = thread.messages[0].annotation;
    assert.equal(annotation.marks.length, 2);
    assert.equal(annotation.picture, ctx.picture);
    assert.ok(fs.existsSync(annotation.picture));
    const replied = await call('ArtifactComments', { action: 'reply', url: ctx.deck.url, thread_id: '#1', text: 'Moved it up.' });
    assert.equal(JSON.stringify(replied).includes('Moved it up.'), true, JSON.stringify(replied).slice(0, 400));
    const stored = JSON.parse(fs.readFileSync(path.join(ctx.deck.root, 'comments.json'), 'utf8'));
    assert.equal(stored.threads[0].messages.at(-1).text, 'Moved it up.');
  });
});

