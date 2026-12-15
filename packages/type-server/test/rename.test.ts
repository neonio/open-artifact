import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { TYPE_SERVER_ROUTES } from '@openartifactsai/protocol';
import { WorkspaceDirectory } from '@openartifactsai/protocol/workspace-files';
import { DocStore, docDirOf } from '../src/docs/store.ts';
import { createTypeServer, type TypeServer } from '../src/server.ts';
import { TYPES, contentDirOf, type TypeName } from '../src/types.ts';
import { readArtifactTitle } from '../src/title.ts';

describe('library renames through the type server', () => {
  const secret = 'rename-test';
  let dir: string;
  let server: TypeServer;
  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'open-artifacts-rename-'));
    server = createTypeServer({ assetsDir: join(dir, 'assets'), secret, idleMs: 0 });
    await server.listen();
  });
  after(async () => {
    await server.stop();
    await rm(dir, { recursive: true, force: true });
  });

  const rename = async (id: string, title: string, extra = {}) => {
    const response = await fetch(new URL(TYPE_SERVER_ROUTES.rename, server.url), {
      method: 'POST',
      headers: { authorization: 'Bearer ' + secret, 'content-type': 'application/json' },
      body: JSON.stringify({ id, root: join(dir, id), title, ...extra }),
    });
    return { status: response.status, body: await response.json() };
  };

  for (const type of Object.keys(TYPES) as TypeName[]) {
    it(`${type}: saves into the existing content before first open and in a live session`, async () => {
      const root = join(dir, type);
      const content = join(root, contentDirOf(type));
      for (const [path, bytes] of Object.entries(TYPES[type].scaffold('One', content))) {
        await mkdir(dirname(join(content, path)), { recursive: true });
        await writeFile(join(content, path), bytes);
      }
      await writeFile(join(root, '.artifact.json'), JSON.stringify({ id: type, type, title: 'One' }));
      const marker = join(content, TYPES[type].marker);
      const initial = JSON.parse(await readFile(marker, 'utf8'));
      await writeFile(marker, JSON.stringify({ ...initial, retained: { flag: true } }));
      const first = await rename(type, '  Two  ', { expectedTitle: 'One', workspaceDirectory: new WorkspaceDirectory(dir).identity });
      assert.deepEqual(first, { status: 200, body: { title: 'Two' } });
      assert.equal(await readArtifactTitle(root, type), 'Two');
      server.close(type);
      const page = await server.open({ id: type, root, type });
      assert.equal((await (await fetch(new URL('_api/session', page.url))).json()).artifact.title, 'Two');
      const next = await rename(type, 'Three', { expectedTitle: 'Two', viewer: { id: 'ada', name: 'Ada', role: 'editor' } });
      assert.deepEqual(next, { status: 200, body: { title: 'Three' } });
      assert.equal((await rename(type, 'Stale', { expectedTitle: 'Two' })).status, 409);
      assert.equal((await rename(type, 'Denied', { viewer: { id: 'eve', name: 'Eve', role: 'viewer' } })).status, 403);
      const bytes = await readFile(marker, 'utf8');
      assert.equal((await rename(type, 'Three', { expectedTitle: 'Two' })).status, 200, 'idempotent retry');
      assert.equal(await readFile(marker, 'utf8'), bytes);
      const session = await (await fetch(new URL('_api/session', page.url))).json();
      assert.equal(session.artifact.title, 'Three');
      assert.equal(await readArtifactTitle(root, type), 'Three');
      const updated = JSON.parse(await readFile(marker, 'utf8'));
      assert.deepEqual(updated.retained, { flag: true });
      if (type === 'docs') assert.deepEqual(updated.tabs, initial.tabs);
      else assert.deepEqual(updated, { ...initial, retained: { flag: true }, title: 'Three' });
    });
  }

  it('checks the film title length in Unicode characters before creating or writing anything', async () => {
    const id = 'new-film';
    const root = join(dir, id);
    await mkdir(root);
    const valid = 'a'.repeat(119) + '\u{1f39e}';
    assert.equal((await rename(id, valid + '!', { type: 'motion' })).status, 400);
    assert.equal(await readArtifactTitle(root, 'motion'), undefined);
    assert.equal((await rename(id, valid, { type: 'motion' })).status, 200);
    assert.equal((await rename(id, valid + '!')).status, 400);
    assert.equal(await readArtifactTitle(root, 'motion'), valid);
  });

  it('does not initialize a new workbook over unreadable metadata', async () => {
    const root = join(dir, 'broken-workbook', 'sheet');
    await mkdir(root, { recursive: true });
    const file = join(root, 'sheet.json');
    await writeFile(file, '{}');
    assert.equal((await rename('broken-workbook', 'No', { type: 'sheets' })).status, 409);
    assert.equal(await readFile(file, 'utf8'), '{}');
  });

  it('keeps the previous document name and revision in memory if the manifest cannot be written', async (t) => {
    const root = join(dir, 'failed-doc');
    const opened = await server.open({ root, type: 'docs', title: 'Existing' });
    server.close(opened.id);
    const store = DocStore.open(docDirOf(root));
    const previous = structuredClone(store.manifest);
    t.mock.method(store, 'saveManifest', () => { throw new Error('Disk full'); });
    assert.throws(() => store.exclusive(() => store.rename('Failed')), /Disk full/);
    assert.deepEqual(store.manifest, previous);
  });

  it('checks the latest lock even if the document was open before it was locked', async () => {
    const id = 'locked';
    const root = join(dir, id);
    await server.open({ id, root, type: 'docs', title: 'Locked document' });
    const file = join(root, 'doc/doc.json');
    const doc = JSON.parse(await readFile(file, 'utf8'));
    const locked = JSON.stringify({ ...doc, locked: { by: { id: 'owner', name: 'Owner' }, at: new Date().toISOString() } });
    await writeFile(file, locked);
    const result = await rename(id, 'Denied');
    assert.equal(result.status, 423);
    assert.equal(result.body.code, 'not_granted');
    assert.equal(await readFile(file, 'utf8'), locked);
  });

  it('can name a blank artifact, but never replaces a damaged index or fills one over existing work', async () => {
    const type = 'design';
    const root = join(dir, 'blank');
    await mkdir(root);
    assert.equal((await rename('blank', 'Fresh', { type })).status, 200);
    assert.equal(await readArtifactTitle(root, type), 'Fresh');
    const project = join(dir, 'existing/project');
    await mkdir(project, { recursive: true });
    await writeFile(join(project, 'slide.html'), 'Existing work');
    assert.equal((await rename('existing', 'No', { type })).status, 409);
    assert.equal(await readArtifactTitle(join(dir, 'existing'), type), undefined);
    await writeFile(join(project, 'canvas.json'), '{');
    assert.equal((await rename('existing', 'No', { type })).status, 409);
    assert.equal(await readFile(join(project, 'canvas.json'), 'utf8'), '{');
  });
});
