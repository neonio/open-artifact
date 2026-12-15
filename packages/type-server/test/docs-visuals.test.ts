import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, test } from 'node:test';
import { WorkspaceDirectory } from '@openartifactsai/protocol/workspace-files';
import type { Viewer } from '@openartifactsai/runtime/capabilities';
import type { DocMember } from '@openartifactsai/runtime/doc-api';
import { deleteAsset } from '../src/artifact-files.ts';
import { runDocAction } from '../src/docs/actions.ts';
import { putDocBlob } from '../src/docs/blobs.ts';
import { birth, runCall } from '../src/docs/calls.ts';
import { DocHost } from '../src/docs/host.ts';
import { DocStore, docDirOf } from '../src/docs/store.ts';
import { checkDoc, readDocFiles } from '../src/docs/type.ts';
import { listFiles } from '../src/docs/uploads.ts';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const owner = { id: 'owner', name: 'Owner' };
const reader: Viewer = { id: 'reader', name: 'Pat', role: 'viewer' };
const editor: Viewer = { id: 'guest', name: 'Jan', role: 'editor' };
const svg = '<svg viewBox="0 0 400 120" role="img" aria-label="Overview"><text x="20" y="50" data-text-id="title">Overview</text></svg>';
const drawing = (tab: string, visual: unknown) => ({
  $lid: 'w', verb: 'create', object: 'node', engine: 'widget', payload: { parent: { object: 'file', id: tab }, visual },
});
const embedded = { markdown: '<?oa block map?>', blocks: { map: { type: 'embed', ref: 'node/$lid:w', caption: 'See the pattern' } } };
const insert = (tab: string, suggest = false) => ({
  verb: 'update', ref: { object: 'node', id: tab },
  payload: { suggest, ops: [{ op: 'insert', target: { kind: 'root' }, side: 'end', source: embedded }] },
});
const node = (id: string) => ({ engine: 'widget', ref: { object: 'node' as const, id } });

function made() {
  const root = mkdtempSync(join(tmpdir(), 'docs-drawing-'));
  roots.push(root);
  const outcome = birth(docDirOf(root), { name: 'Report', batch: [drawing('$lid:f', { svg })], doc: { ...embedded, markdown: '# Report\n\n' + embedded.markdown } }, owner);
  assert.equal(outcome.status, 200, JSON.stringify(outcome.body));
  const store = DocStore.open(docDirOf(root));
  const { f: tab, w: id } = outcome.body.lids as { f: string; w: string };
  const call = (change: Record<string, unknown>) => runCall(store, change, owner).body;
  const update = (payload: Record<string, unknown>) => call({ tool: 'update', ...node(id), payload });
  const read = () => call({ tool: 'read', ...node(id) });
  return { root, store, tab, id, call, update, read };
}

test('a drawing is born before its embed, and a rejected batch leaves no publication behind', () => {
  const { store, tab, id, call, read } = made();
  assert.equal(store.doc(tab).blocks[1]?.attrs?.ref, 'node/' + id);
  assert.deepEqual(read().visual, { svg });
  const failed = call({ tool: 'batch', batch: [drawing(tab, { svg }), insert('unknown-tab')] });
  assert.equal(failed.ok, false);
  assert.deepEqual(Object.keys(store.manifest.visuals!), [id]);
  assert.deepEqual(Object.keys(DocStore.open(store.root).manifest.visuals!), [id]);
  assert.equal(call({ tool: 'batch', batch: [{ verb: 'read', ...node(id), payload: { kind: 'screenshot' } }] }).code, 'batch-shape');
  assert.equal(call({ tool: 'read', ...node('__proto__') }).code, 'absent');
});

test('a draft is separate until published and a refused edit leaves its source untouched', () => {
  const { read, update, root } = made();
  const change = (exact: string, replacement: string) => ({ quote: { exact }, replacement });
  const edit = (edits: unknown[]) => update({ kind: 'draft-edit', edits });
  assert.equal(edit([change('Overview', 'Bad')]).code, 'quote-ambiguous');
  assert.equal(edit([change('>Overview<', '>First<'), change('Missing', '')]).code, 'quote-not-found');
  assert.equal(read().draft, undefined);
  assert.equal(edit([change('>Overview<', '>First<')]).outcome, 'staged');
  assert.deepEqual(read().visual, { svg });
  assert.equal(update({ kind: 'publish' }).outcome, 'published');
  assert.match(String(read().code), />First</);
  assert.equal(update({ kind: 'draft', basePub: 1, code: '{}' }).code, 'widget-stale');
  assert.equal(update({ kind: 'draft', basePub: 2, code: 'wrong' }).outcome, 'staged-with-errors');
  assert.equal(update({ kind: 'publish' }).code, 'widget-invalid');
  assert.equal(read().pub, 2);
  assert.equal(update({ kind: 'discard' }).outcome, 'discarded');
  assert.equal(read().draft, undefined);
  assert.equal(update({ kind: 'text', id: 'title', value: 'Second' }).pub, 3);
  assert.match(String(read().code), />Second</);
  assert.equal(Object.values(DocStore.open(docDirOf(root)).manifest.visuals!)[0]?.pub, 3);
});

test('a page only sees published content, locks hold, and a new publication refreshes the project', () => {
  const { root, id, update } = made();
  assert.equal(update({ kind: 'draft', basePub: 1, code: 'private' }).outcome, 'staged-with-errors');
  const seen: string[] = [];
  const host = new DocHost({ root, owner, emit: frame => seen.push(frame.kind), log() {} });
  const tab = host.session('a', editor);
  const read = { verb: 'read' as const, ...node(id) };
  const modify: DocMember = { ...node(id), verb: 'update', payload: { kind: 'text', id: 'title', value: 'Visible' } };
  assert.equal(host.call({ sess: 'read', member: modify }, 'b', reader).verdict, 'deny');
  assert.doesNotMatch(JSON.stringify(host.call({ sess: 'read', member: read }, 'b', reader)), /private/);
  assert.doesNotMatch(JSON.stringify(host.call({ sess: tab.sess!, batch: [read] }, 'a', editor)), /private/);
  assert.equal(host.call({ sess: tab.sess!, member: { ...modify, payload: { kind: 'publish' } } }, 'a', editor).verdict, 'deny');
  assert.equal(host.call({ sess: tab.sess!, member: modify }, 'a', editor).verdict, 'allow');
  assert.ok(seen.includes('project'));
  assert.match(JSON.stringify(host.call({ sess: 'read', member: read }, 'b', reader)), />Visible</);
  host.store.lock(owner);
  const locked = host.call({ sess: tab.sess!, member: modify }, 'a', editor);
  assert.ok(locked.verdict === 'deny' && locked.reason === 'locked');
});

test('a chart reads CSV from one uploaded blob, keeps track of its file and validates a whole patch before landing', async () => {
  const { store, root, id, call, update, read } = made();
  const ref = putDocBlob(root, Buffer.from('Stage,Hours,Extra\n"East, phase 1",12,private1\nWest,8,private2\n'));
  const input = {
    definition: { kind: 'chart', source: 'rows', title: 'Hours', axes: { x: [{ type: 'band', column: 'Stage' }] }, marks: [{ type: 'bar', y: 'Hours' }] },
    sources: { rows: { kind: 'ref', ref, adapter: { kind: 'csv', hasHeader: true, columns: ['string', { type: { kind: 'literal', type: 'number' } }, 'string'] } } },
  };
  assert.equal(update({ kind: 'draft', basePub: 1, visual: input }).outcome, 'published', JSON.stringify(read()));
  assert.match(JSON.stringify(read().visual), /"Hours":12/);
  assert.equal(listFiles(store, new WorkspaceDirectory(root))[0]?.use, 'in');
  await assert.rejects(deleteAsset(root, ref.slice(5)), /still named by doc\/doc.json/);
  assert.equal(update({ kind: 'definition', path: ['title'], value: 'Load', basePub: 1 }).code, 'definition-stale');
  assert.equal(update({ kind: 'definition', path: ['title'], value: 'Load', basePub: 2 }).pub, 3);
  const patch = (path: string, value: string) => ({ op: 'set', path, value });
  assert.equal(update({ kind: 'spec-patch', patches: [patch('definition.title', 'Lost'), patch('definition.__proto__.name', 'bad')] }).code, 'patch-path');
  assert.equal(update({ kind: 'spec-patch', patches: [patch('definition.marks.0.type', 'unknown')] }).code, 'widget-invalid');
  assert.equal(update({ kind: 'spec-patch', patches: [patch('sources.rows.data.0', 'bad')] }).code, 'patch-path');
  assert.equal(update({ kind: 'spec-patch', patches: [patch('definition.marks.0.type', 'point')] }).pub, 4);
  assert.match(String(read().code), /Load/);
  const host = new DocHost({ root, owner, emit() {}, log() {} });
  const shown = host.call({ sess: 'read', member: { verb: 'read', ...node(id) } }, 'r', reader);
  assert.ok(shown.verdict === 'allow' && shown.drawing);
  assert.doesNotMatch(JSON.stringify(shown), /private1|private2/);
  const action = await runDocAction('read', { call: node(id) }, { root, owner });
  assert.equal(action.body.pub, 4);
  assert.equal(call({ tool: 'batch', batch: [drawing(store.tabIds()[0]!, input), insert(store.tabIds()[0]!, true)] }).code, 'loads_in_pending');
  assert.equal(update({ kind: 'text', id: 'title', value: 'Effort' }).pub, 5);
  assert.match(String(read().code), /Effort/);
  assert.ok(String(read().code).includes(ref));
  input.sources.rows.ref = 'blob/../../outside';
  assert.equal(update({ kind: 'draft', basePub: 5, visual: input }).outcome, 'staged-with-errors');
  assert.equal(read().pub, 5);
});

test('a proposed diagram waits for acceptance and a decision undo withdraws its publication', () => {
  const { root, tab, store, call } = made();
  const result = call({ tool: 'batch', batch: [drawing(tab, { svg }), insert(tab, true)] });
  assert.equal(result.ok, true, JSON.stringify(result));
  const [{ minted, outcome }, { suggestId }] = result.acks as [{ minted: string; outcome: string }, { suggestId: string }];
  assert.equal(outcome, 'proposed_not_created');
  const body = store.tab(tab).node;
  const host = new DocHost({ root, owner, emit() {}, log() {} });
  const sess = host.session('a', editor).sess!;
  const read = () => host.call({ sess: 'read', member: { verb: 'read', ...node(minted) } }, 'b', reader);
  assert.doesNotMatch(JSON.stringify(read()), /Overview/);
  const write = (op: string) => host.call({ sess, member: { verb: 'update', ref: { object: 'node', id: body }, payload: { ops: [{ op, suggestId, verdict: 'accept' }] } } }, 'a', editor);
  assert.equal(write('decide').verdict, 'allow');
  assert.match(JSON.stringify(read()), /Overview/);
  assert.equal(write('undecide').verdict, 'allow');
  assert.doesNotMatch(JSON.stringify(read()), /Overview/);
});

test('restoring the tab brings back its drawing under a fresh publication without losing drafts', () => {
  const { store, tab, id, read, update, call } = made();
  const rev = store.doc(tab).rev;
  const edit = { quote: { exact: '>Overview<' }, replacement: '>Draft<' };
  assert.equal(update({ kind: 'draft-edit', edits: [edit] }).outcome, 'staged');
  assert.equal(update({ kind: 'text', id: 'title', value: 'Saved' }).pub, 2);
  assert.equal(update({ kind: 'publish' }).code, 'widget-stale');
  assert.match(JSON.stringify(read().draft), /Draft/);
  const kept = call({ tool: 'read', ...node(id), payload: { tab, atRev: rev } });
  assert.deepEqual(kept.visual, { svg });
  assert.equal(kept.draft, undefined);
  assert.match(String(read().code), /Saved/);
  const restore = call({ tool: 'update', ref: { object: 'node', id: tab }, payload: { ifRev: store.doc(tab).rev, ops: [{ op: 'restore', rev }] } });
  assert.equal(restore.restored, true, JSON.stringify(restore));
  assert.deepEqual(read().visual, { svg });
  assert.equal(read().pub, 3);
  assert.equal(update({ kind: 'publish' }).code, 'widget-stale');
});

test('a version with an unaccepted drawing cannot be restored', () => {
  const { store, tab, call } = made();
  assert.equal(call({ tool: 'batch', batch: [drawing(tab, { svg }), insert(tab, true)] }).ok, true);
  const rev = store.doc(tab).rev;
  const ref = { object: 'node', id: tab };
  const source = { text: 'Additional line' };
  assert.equal(call({ tool: 'update', ref, payload: { ops: [{ op: 'insert', target: { kind: 'root' }, side: 'end', source }] } }).ok, true);
  const answer = call({ tool: 'update', ref, payload: { ifRev: store.doc(tab).rev, ops: [{ op: 'restore', rev }] } });
  assert.equal(answer.code, 'widget_pending');
});

test('check validates the drawings the doc embeds and names a broken reference', () => {
  const { root, store, id } = made();
  assert.deepEqual(checkDoc(readDocFiles(root)), []);
  const drawings = store.manifest.visuals!;
  drawings[id]!.visual = { svg: '<svg><script/></svg>' };
  store.touch();
  assert.match(checkDoc(readDocFiles(root))[0]!.message, /cannot be shown/);
  delete drawings[id];
  store.touch();
  assert.match(checkDoc(readDocFiles(root))[0]!.message, /missing or unreadable drawing/);
});
