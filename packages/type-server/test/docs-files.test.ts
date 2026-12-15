/**
 * A doc's files: who added each and when, whether the doc uses it (its tabs, only a deleted tab, nothing), and deleting
 * one nothing uses, for everyone: only one's own (the owner may delete anyone's), never one added in the last minutes.
 */
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import type { Viewer } from '@openartifactsai/runtime/capabilities';
import { WorkspaceDirectory } from '@openartifactsai/protocol/workspace-files';
import { deleteAsset } from '../src/artifact-files.ts';
import { putDocBlob } from '../src/docs/blobs.ts';
import { birth, type DocPerson, runCall } from '../src/docs/calls.ts';
import { DocHost } from '../src/docs/host.ts';
import { DocStore, docDirOf } from '../src/docs/store.ts';
import { SETTLE_MS, deleteUpload, listFiles, noteUpload } from '../src/docs/uploads.ts';

const person: DocPerson = { id: 'owner', name: 'Owner' };
const editor: Viewer = { id: 'guest-ed', name: 'Ed', role: 'editor' };
const png = (seed: number) => Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, seed, 1, 2, 3]);

describe('a doc’s files', () => {
  const roots: string[] = [];
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  function made() {
    const root = mkdtempSync(join(tmpdir(), 'open-artifacts-docs-files-'));
    roots.push(root);
    assert.equal(birth(docDirOf(root), { name: 'Plan', doc: { markdown: '# Plan\n\nWords.\n' } }, person).status, 200);
    const store = DocStore.open(docDirOf(root));
    const files = new WorkspaceDirectory(root);
    const write = (markdown: string) => runCall(store, { tool: 'update', ref: { object: 'node', id: '' }, payload: { ops: [{ op: 'insert', target: { kind: 'root' }, side: 'end', source: { markdown } }] } }, person);
    return { root, store, files, write };
  }

  it('says who added each file, and whether the tabs, only a deleted tab, or nothing names it', () => {
    const { store, files, write } = made();
    const used = putDocBlob(store.root + '/..', png(1)).slice(5);
    const spare = putDocBlob(store.root + '/..', png(2)).slice(5);
    const now = Date.parse('2026-01-02T03:04:05Z');
    noteUpload(store, files, used, 'owner', now);
    noteUpload(store, files, spare, editor.id, now + 1000);
    write(`![Chart](blob/${used})`);
    const listed = listFiles(store, files);
    assert.deepEqual(
      listed.map(file => [file.id, file.use, file.by]),
      [
        [spare, 'none', editor.id],
        [used, 'in', 'owner'],
      ],
    );
    assert.equal(listed[0]!.settlesAt, now + 1000 + SETTLE_MS);

    // In a tab that was deleted: still listed apart, and deletable.
    const tab = runCall(store, { tool: 'batch', batch: [{ verb: 'create', object: 'file', payload: { birthName: 'Spare' } }] }, person).body.acks as Array<{ minted: string }>;
    const spareTab = tab[0]!.minted;
    runCall(store, { tool: 'update', ref: { object: 'node', id: store.tab(spareTab).node }, payload: { ops: [{ op: 'insert', target: { kind: 'root' }, side: 'end', source: { markdown: `![Old](blob/${spare})` } }] } }, person);
    assert.equal(listFiles(store, files).find(file => file.id === spare)?.use, 'in');
    runCall(store, { tool: 'batch', batch: [{ verb: 'delete', ref: { object: 'file', id: spareTab } }] }, person);
    assert.equal(listFiles(store, files).find(file => file.id === spare)?.use, 'deleted-tab');
  });

  it('deletes only what nothing uses, one’s own (the owner anyone’s), and not while just added', () => {
    const { root, store, files, write } = made();
    const used = putDocBlob(root, png(3)).slice(5);
    const mine = putDocBlob(root, png(4)).slice(5);
    const theirs = putDocBlob(root, png(5)).slice(5);
    const now = Date.parse('2026-01-02T03:04:05Z');
    noteUpload(store, files, used, editor.id, now);
    noteUpload(store, files, mine, editor.id, now);
    noteUpload(store, files, theirs, 'someone', now);
    write(`![Chart](blob/${used})`);
    const asEditor = { id: editor.id, owner: false };
    const later = now + SETTLE_MS + 1;
    assert.deepEqual(deleteUpload(store, files, used, asEditor, later), { ok: false, code: 'in_use' });
    assert.deepEqual(deleteUpload(store, files, mine, asEditor, now + 1000), { ok: false, code: 'too_new' });
    assert.deepEqual(deleteUpload(store, files, theirs, asEditor, later), { ok: false, code: 'not_uploader' });
    assert.deepEqual(deleteUpload(store, files, mine, asEditor, later), { ok: true });
    assert.deepEqual(deleteUpload(store, files, theirs, { id: 'owner', owner: true }, later), { ok: true });
    assert.deepEqual(deleteUpload(store, files, mine, asEditor, later), { ok: false, code: 'absent' });
    assert.deepEqual(readdirSync(join(root, '_blobs')).map(name => name.slice(0, 32)), [used]);
  });

  it('adding the same bytes again counts from then, so they are not deleted under a new insert', () => {
    const { root, store, files } = made();
    const id = putDocBlob(root, png(6)).slice(5);
    const then = Date.parse('2026-01-02T03:04:05Z');
    noteUpload(store, files, id, editor.id, then);
    noteUpload(store, files, id, editor.id, then + SETTLE_MS * 3);
    assert.deepEqual(deleteUpload(store, files, id, { id: editor.id, owner: false }, then + SETTLE_MS * 3 + 1000), { ok: false, code: 'too_new' });
  });

  it('the page reads and deletes through the doc’s host; delete-asset leaves a picture a tab shows', async () => {
    const { root, store, write } = made();
    const used = putDocBlob(root, png(7)).slice(5);
    write(`![Chart](blob/${used})`);
    const frames: unknown[] = [];
    const host = new DocHost({ root, owner: person, emit: frame => frames.push(frame), log: () => {} });
    host.noteUpload(used, editor);
    const page = host.session('page-a', editor);
    const read = host.call({ sess: page.sess!, member: { verb: 'read', object: 'project', payload: { kind: 'files' } } }, 'page-a', editor) as unknown as { verdict: string; files: Array<{ id: string; by: string; use: string }>; owner: boolean };
    assert.equal(read.verdict, 'allow');
    assert.equal(read.owner, false);
    assert.deepEqual(read.files.map(file => [file.id, file.by, file.use]), [[used, editor.id, 'in']]);
    const refused = host.call({ sess: page.sess!, member: { verb: 'update', object: 'project', payload: { kind: 'delete-file', file: used } } }, 'page-a', editor);
    assert.equal(refused.verdict, 'deny');
    assert.equal((refused as { reason?: string }).reason, 'in_use');
    // Someone who only comments sees the list, and deletes nothing.
    const commenter: Viewer = { id: 'guest-cy', name: 'Cy', role: 'commenter' };
    const looked = host.call({ sess: 'read', member: { verb: 'read', object: 'project', payload: { kind: 'files' } } }, 'page-b', commenter) as unknown as { verdict: string; edit: boolean; files: unknown[] };
    assert.equal(looked.verdict, 'allow');
    assert.equal(looked.edit, false);
    assert.equal(looked.files.length, 1);
    const barred = host.call({ sess: 'read', member: { verb: 'update', object: 'project', payload: { kind: 'delete-file', file: used } } }, 'page-b', commenter);
    assert.equal((barred as { reason?: string }).reason, 'not_writer');
    await assert.rejects(deleteAsset(root, used), /still named/);
    assert.ok(existsSync(join(root, '_blobs')) && readdirSync(join(root, '_blobs')).some(name => name.startsWith(used)));
    void store;
  });
});
