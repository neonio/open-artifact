/**
 * `_api/artifact-info`: the owner's page asks what the artifacts its links point at are called, relayed to the
 * daemon's `type.artifact.info`; a viewer's page, and a server whose daemon cannot tell, get none (and
 * `stores.artifactInfo` says so).
 */

import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { OpenArtifactsError } from '@openartifactsai/protocol';
import { createTypeServer, type TypeApiLike, type TypeServer } from '../src/index.ts';

describe('the linked artifacts route', () => {
  let dir: string;
  let assets: string;
  let server: TypeServer;
  let readOnly = false;
  let old = false;
  const asked: { id: string; links: string[] }[] = [];

  const daemon = {
    artifact: async () => ({ read_only: readOnly }),
    wake: async () => ({ status: 'queued', via: 'inbox' }),
    presence: async () => ({ presence: 'none', canSend: false, canSendSession: false, busy: false, agentName: 'Agent' }),
    touch: async () => ({}),
    async artifactInfo(id: string, links: string[]) {
      if (old) throw new OpenArtifactsError('not_found', 'No such route.');
      asked.push({ id, links });
      return { artifacts: { [links[0]!]: { title: 'Spring menu deck', type: 'slides' } } };
    },
  } as unknown as TypeApiLike;

  const post = (page: string, body: unknown): Promise<Response> =>
    fetch(new URL('_api/artifact-info', page), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const stores = async (page: string): Promise<Record<string, unknown>> => ((await (await fetch(new URL('_api/session', page))).json()) as { stores: Record<string, unknown> }).stores;

  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'open-artifacts-artifact-info-'));
    assets = join(dir, 'assets');
    await mkdir(join(assets, 'editors', 'design'), { recursive: true });
    await writeFile(join(assets, 'editors', 'design', 'index.html'), '<!doctype html><title>design</title>');
    await mkdir(join(assets, 'shell'), { recursive: true });
    await writeFile(join(assets, 'shell/index.html'), '<script>window.boot = /*__OPEN_ARTIFACTS_BOOT__*/null;</script>');
    await writeFile(join(assets, 'support.js'), '/* runtime */');
    server = createTypeServer({ assetsDir: assets, secret: 'test-secret', idleMs: 0, downloadsDir: join(dir, 'downloads'), daemon });
    await server.listen();
  });

  after(async () => {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  });

  it('answers the owner by each link, from the daemon', async () => {
    const opened = await server.open({ id: 'art_canvas0001', root: join(dir, 'Canvas'), type: 'design', title: 'Canvas' });
    assert.equal((await stores(opened.url)).artifactInfo, true);
    const res = await post(opened.url, { links: ['http://localhost:4319/a/art_deck000001'] });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { artifacts: { 'http://localhost:4319/a/art_deck000001': { title: 'Spring menu deck', type: 'slides' } } });
    assert.deepEqual(asked.at(-1), { id: 'art_canvas0001', links: ['http://localhost:4319/a/art_deck000001'] });
  });

  it('refuses more than 200 links, and says not found when the daemon is older', async () => {
    const opened = await server.open({ id: 'art_canvas0001', root: join(dir, 'Canvas'), type: 'design', title: 'Canvas' });
    assert.equal((await post(opened.url, { links: Array.from({ length: 201 }, (_, i) => `l${i}`) })).status, 400);
    old = true;
    try {
      const res = await post(opened.url, { links: ['x'] });
      assert.equal(res.status, 404);
      assert.equal(((await res.json()) as { code: string }).code, 'not_found');
    } finally {
      old = false;
    }
  });

  it('only the owner: a viewer’s page gets none', async () => {
    readOnly = true;
    try {
      const opened = await server.open({ id: 'art_canvas0002', root: join(dir, 'Viewer'), type: 'design', title: 'Viewer' });
      assert.equal((await stores(opened.url)).artifactInfo, undefined);
      const count = asked.length;
      const refused = await post(opened.url, { links: ['x'] });
      assert.equal(refused.status, 403);
      assert.equal(asked.length, count);
    } finally {
      readOnly = false;
    }
  });

  it('a server with no daemon: no store, the route is not found', async () => {
    const plain = createTypeServer({ assetsDir: assets, secret: 'test-secret', idleMs: 0, downloadsDir: join(dir, 'downloads2') });
    await plain.listen();
    try {
      const opened = await plain.open({ root: join(dir, 'Plain'), type: 'design', title: 'Plain' });
      assert.equal((await stores(opened.url)).artifactInfo, undefined);
      assert.equal((await post(opened.url, { links: ['x'] })).status, 404);
    } finally {
      await plain.stop();
    }
  });
});
