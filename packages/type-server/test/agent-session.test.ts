/**
 * The owner session's details (its app, its title there, its model and effort), as the daemon says them: a page of the
 * owner on this computer gets them, cleaned to one short line each; a hosted page never does, the owner's included,
 * since they are about the person's own computer.
 */

import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { TypeApiPresence } from '@openartifactsai/protocol';
import { sameSession, sessionInfoOf } from '../src/agent.ts';
import { createTypeServer, type TypeApiLike, type TypeServer } from '../src/index.ts';

it('session info: one clean short line each, nothing when there is none', () => {
  assert.equal(sessionInfoOf(null), undefined);
  assert.equal(sessionInfoOf(['x']), undefined);
  assert.equal(sessionInfoOf({ title: '  ', model: 3 }), undefined);
  assert.deepEqual(sessionInfoOf({ app: 'Antigravity', title: 'Fix\nthe ‮login\u0007 page', model: 'Gemini 4 Carbon', effort: 'High', extra: 'dropped' }), {
    app: 'Antigravity',
    title: 'Fix the login page',
    model: 'Gemini 4 Carbon',
    effort: 'High',
  });
  assert.equal(sessionInfoOf({ title: 'x'.repeat(500) })?.title?.length, 160);
  assert.equal(sameSession({ title: 'a', model: 'm' }, { title: 'a', model: 'm' }), true);
  assert.equal(sameSession({ title: 'a' }, { title: 'a', effort: 'High' }), false);
  assert.equal(sameSession(undefined, undefined), true);
});

describe('the owner session, on this computer and hosted', () => {
  let dir: string;
  const servers: TypeServer[] = [];
  const session = { app: 'Antigravity', title: 'Agent\u0000 cursor', model: 'Gemini 4 Carbon', effort: 'High' };
  const daemon: TypeApiLike = {
    async wake() {
      return { status: 'inbox', via: 'link' };
    },
    async presence(): Promise<TypeApiPresence> {
      return { presence: 'online', canSend: true, canSendSession: true, busy: true, agentName: 'Antigravity', session };
    },
    async touch() {
      return {};
    },
  };

  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'open-artifacts-agent-session-'));
    const assets = join(dir, 'assets');
    await mkdir(join(assets, 'editors', 'whiteboard'), { recursive: true });
    await writeFile(join(assets, 'editors', 'whiteboard', 'index.html'), '<!doctype html><title>whiteboard</title>');
    await mkdir(join(assets, 'shell'), { recursive: true });
    await writeFile(join(assets, 'shell', 'index.html'), '<!doctype html>');
    await writeFile(join(assets, 'support.js'), '');
  });

  after(async () => {
    for (const server of servers) await server.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it("reaches the owner's page on this computer", async () => {
    const server = createTypeServer({ assetsDir: join(dir, 'assets'), secret: 's', idleMs: 0, downloadsDir: join(dir, 'downloads'), lanAddresses: () => [], daemon });
    servers.push(server);
    await server.listen(0);
    const opened = await server.open({ id: 'art_local', root: join(dir, 'local'), type: 'whiteboard', title: 'Board' });
    const answer = (await (await fetch(new URL('_api/session', opened.url))).json()) as { agent: Record<string, unknown> };
    assert.equal(answer.agent.busy, true);
    assert.deepEqual(answer.agent.session, { app: 'Antigravity', title: 'Agent cursor', model: 'Gemini 4 Carbon', effort: 'High' });
  });

  it('never reaches a hosted page, the owner\'s included', async () => {
    const root = join(dir, 'hosted');
    const host = 'art-h.content.test';
    const server = createTypeServer({
      assetsDir: join(dir, 'assets'),
      secret: 's',
      idleMs: 0,
      downloadsDir: join(dir, 'downloads'),
      lanAddresses: () => [],
      daemon,
      hosting: {
        hostAllowed: (name) => name === host || name === 'app.test',
        resolve: async (token) => (token === 'v1.owner' ? { id: 'art_h', root, title: 'Board', viewer: { id: 'owner', name: 'Ada', role: 'owner' } } : null),
        artifactOfHost: (name) => (name === host ? 'art_h' : null),
        pageBase: () => `https://${host}/`,
        shellUrl: () => 'https://app.test/a/art_h',
        ownerName: () => 'Ada',
      },
    });
    servers.push(server);
    await server.listen(0);
    await server.open({ id: 'art_h', root, type: 'whiteboard', title: 'Board' });
    // A cloud host puts the server behind its own front, which keeps the Host header.
    const front = createServer((req, res) => server.handle(req, res));
    await new Promise<void>((done) => front.listen(0, '127.0.0.1', done));
    const address = front.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const response = await new Promise<{ agent: Record<string, unknown> }>((resolvePromise, reject) => {
      const req = request({ host: '127.0.0.1', port, path: '/whiteboard/v1.owner/_api/session', headers: { host } }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolvePromise(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
      });
      req.on('error', reject);
      req.end();
    });
    front.closeAllConnections();
    await new Promise<void>((done) => front.close(() => done()));
    assert.equal(response.agent.available, true);
    assert.equal('session' in response.agent, false);
  });
});
