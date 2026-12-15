/**
 * Images sent with a message from the Ask pane (#160): the Shell sends each picked image to `artifacts.attach`, which
 * keeps it in the artifact's agent channel (`_agent/attachments/<id>/<name>`) and answers its id; `artifacts.ask` names
 * the ids, and the owner session's wake names the images' paths (`text`) and lists them (`source.requests[]`,
 * `wake.request.attachments`). Only PNG, JPEG, GIF and WebP by their bytes, at most 20 MB and four a message; only the
 * person adds them (this daemon's own page, never another origin or an agent's session), and a message names images
 * of its own artifact only. A page or a site cannot hand the agent a file as an image the person attached.
 */

import { TEST_HOME, tempDir, until } from './helpers.ts';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync, utimesSync } from 'node:fs';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { createHarness, type Harness } from '@openartifactsai/harness-kit';
import { ASK_ATTACHMENT_BYTES, HARNESS_FEATURES, type ArtifactDetail, type AskAttachmentResult, type DaemonState, type WakeDeliverParams } from '@openartifactsai/protocol';
import { readDaemon } from '../src/client.ts';
import { startDaemon, type Daemon } from '../src/daemon.ts';
import { UNSENT_ATTACHMENT_MS, sweepAskAttachments } from '../src/ask-attachments.ts';

let daemon: Daemon;
let state: DaemonState;
let harness: Harness;
let workspace: string;
const delivered: WakeDeliverParams[] = [];
let n = 0;

before(async () => {
  daemon = await startDaemon({ port: 0, quiet: true, shellDir: tempDir('open-artifacts-shell-'), homeDir: tempDir('open-artifacts-no-home-') });
  state = (await readDaemon())!;
  harness = await createHarness({ harness: 'attach-app', home: TEST_HOME, autoStart: false, wake: (params) => (delivered.push(params), 'delivered') });
  workspace = tempDir('open-artifacts-attach-ws-');
  await harness.attach({ session: 'chat-1', workspace });
});

after(async () => {
  await harness.close();
  await daemon.close();
});

const owner = () => ({ harness: 'attach-app', session: 'chat-1', workspace });
const artifact = (type = 'slides') => daemon.store.create({ root: join(workspace, `attach-${++n}`), type, owner: owner(), title: `Attach ${n}` });

/** The smallest PNG there is: one transparent pixel. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const GIF = Buffer.from('R0lGODlhAQABAAAAACw=', 'base64');

/** An image sent as the Shell sends it: its bytes, from the daemon's own page. */
async function attach(id: string, name: string, bytes: Uint8Array, headers: Record<string, string> = { origin: state.url }) {
  const response = await fetch(`${state.url}/api/open-artifacts.artifacts.attach?id=${encodeURIComponent(id)}&name=${encodeURIComponent(name)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream', ...headers },
    body: new Blob([new Uint8Array(bytes)]),
  });
  return { status: response.status, body: (await response.json()) as AskAttachmentResult & { code?: string; message?: string } };
}

async function ask(body: Record<string, unknown>) {
  const response = await fetch(`${state.url}/api/open-artifacts.artifacts.ask`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: state.url },
    body: JSON.stringify(body),
  });
  return { status: response.status, body: (await response.json()) as { via?: string; code?: string; message?: string } };
}

test('the daemon lists wake.request.attachments', () => {
  assert.ok(HARNESS_FEATURES.includes('wake.request.attachments'));
});

test('an image is kept in the agent channel; the message names it, and the agent gets its path', async () => {
  const record = artifact();
  const kept = await attach(record.id, 'Screen shot 1.PNG', PNG);
  assert.equal(kept.status, 200, JSON.stringify(kept.body));
  assert.match(kept.body.attachment, /^att_[0-9a-f]{16}$/);
  assert.deepEqual({ name: kept.body.name, type: kept.body.type, size: kept.body.size }, { name: 'Screen shot 1.PNG', type: 'image/png', size: PNG.length });
  const path = join(record.root, '_agent', 'attachments', kept.body.attachment, 'Screen shot 1.PNG');
  assert.deepEqual(readFileSync(path), PNG);

  const gif = await attach(record.id, 'loop', GIF);
  assert.equal(gif.body.name, 'loop.gif', 'a name without its ending gets the type\u2019s');

  const before = delivered.length;
  const sent = await ask({ id: record.id, text: 'Match this layout', attachments: [kept.body.attachment, gif.body.attachment] });
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  await until(() => delivered.length > before);
  const wake = delivered.at(-1)!;
  const request = wake.source!.requests[0]!;
  assert.deepEqual(request.attachments, [
    { name: 'Screen shot 1.PNG', path, type: 'image/png' },
    { name: 'loop.gif', path: join(record.root, '_agent', 'attachments', gif.body.attachment, 'loop.gif'), type: 'image/gif' },
  ]);
  assert.equal(request.userText, 'Match this layout', 'the words stay the person\u2019s own');
  assert.match(wake.text, /Images the person attached \(2; open them/);
  assert.ok(wake.text.includes(`- ${path}`));
  assert.ok(wake.text.indexOf(path) < wake.text.indexOf('Match this layout'), 'named before the words');
  // Sent: kept from now on, however long the message waits.
  assert.ok(existsSync(join(record.root, '_agent', 'attachments', kept.body.attachment, '.sent')));
  // The pages' record of the message names the images, never where they are kept.
  const detail = (await (await fetch(`${state.url}/api/open-artifacts.artifact?id=${record.id}`, { headers: { origin: state.url } })).json()) as ArtifactDetail;
  const listed = detail.requests?.find((r) => r.text === 'Match this layout');
  assert.deepEqual(listed?.images, ['Screen shot 1.PNG', 'loop.gif']);
  assert.ok(!JSON.stringify(detail.requests).includes('_agent'), 'no path in what pages read');
});

test('only PNG, JPEG, GIF and WebP by their bytes, at most 20 MB', async () => {
  const record = artifact();
  const svg = await attach(record.id, 'logo.png', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'));
  assert.equal(svg.status, 415);
  assert.equal(svg.body.message, 'Only PNG, JPEG, GIF, and WebP images can be added.');
  const big = Buffer.alloc(ASK_ATTACHMENT_BYTES + 1);
  PNG.copy(big);
  const large = await attach(record.id, 'huge.png', big);
  assert.equal(large.status, 413);
  assert.match(large.body.message ?? '', /at most 20 MB/);
  assert.ok(!existsSync(join(record.root, '_agent', 'attachments')) || statSync(join(record.root, '_agent', 'attachments')).isDirectory());
});

test('only the person adds images: not another origin, not an agent\u2019s session, not a type that is not bytes', async () => {
  const record = artifact();
  const page = await attach(record.id, 'a.png', PNG, { origin: 'http://art-x.frame.localhost:1234' });
  assert.equal(page.status, 403);
  const agent = await attach(record.id, 'a.png', PNG, { origin: state.url, 'x-open-artifacts-agent': '1' });
  assert.equal(agent.status, 403);
  const form = await fetch(`${state.url}/api/open-artifacts.artifacts.attach?id=${record.id}&name=a.png`, { method: 'POST', headers: { 'content-type': 'text/plain', origin: state.url }, body: PNG });
  assert.equal(form.status, 403, 'a type a cross-site form can send is refused');
});

test('a message names images of its own artifact only, at most four, each once kept', async () => {
  const one = artifact();
  const other = artifact();
  const kept = await attach(other.id, 'a.png', PNG);
  const elsewhere = await ask({ id: one.id, text: 'Hi', attachments: [kept.body.attachment] });
  assert.equal(elsewhere.status, 404);
  assert.equal(elsewhere.body.code, 'not_found');
  const unknown = await ask({ id: one.id, text: 'Hi', attachments: ['../../etc/passwd'] });
  assert.equal(unknown.status, 400);
  const ids = [];
  for (let i = 0; i < 5; i++) ids.push((await attach(one.id, `p${i}.png`, PNG)).body.attachment);
  const five = await ask({ id: one.id, text: 'Hi', attachments: ids });
  assert.equal(five.status, 400);
  assert.match(five.body.message ?? '', /at most 4 images/);
  const words = await ask({ id: one.id, text: '  ', attachments: ids.slice(0, 1) });
  assert.equal(words.status, 400, 'a message has words');
});

test('a page\u2019s request cannot hand the agent a file as an image the person attached', async () => {
  const record = artifact();
  const before = delivered.length;
  const response = await fetch(`${state.url}/api/open-artifacts.type.wake`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${daemon.typeToken('slides')}` },
    body: JSON.stringify({ id: record.id, requests: [{ text: 'Look', attachments: [{ name: 'id_rsa', path: '/Users/me/.ssh/id_rsa', type: 'image/png' }] }] }),
  });
  assert.equal(response.status, 200, await response.text());
  await until(() => delivered.length > before);
  const wake = delivered.at(-1)!;
  assert.equal(wake.source!.requests[0]!.attachments, undefined);
  assert.ok(!wake.text.includes('id_rsa'));
  assert.ok(!wake.text.includes('Images the person attached'));
});

test('an image added and never sent is removed a day later; a sent one stays', async () => {
  const record = artifact();
  const unsent = await attach(record.id, 'draft.png', PNG);
  const sent = await attach(record.id, 'sent.png', PNG);
  assert.equal((await ask({ id: record.id, text: 'With one', attachments: [sent.body.attachment] })).status, 200);
  const dir = join(record.root, '_agent', 'attachments');
  const old = (Date.now() - UNSENT_ATTACHMENT_MS - 60_000) / 1000;
  for (const id of [unsent.body.attachment, sent.body.attachment]) utimesSync(join(dir, id), old, old);
  sweepAskAttachments(record.root);
  assert.ok(!existsSync(join(dir, unsent.body.attachment)));
  assert.ok(existsSync(join(dir, sent.body.attachment, 'sent.png')));
});
