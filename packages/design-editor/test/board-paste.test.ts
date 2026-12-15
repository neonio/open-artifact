import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseDcDocument } from '@openartifactsai/dc';
import { staticBoards, systemPayload } from '../src/lib/board-paste.ts';
import { clipboardData, type ObjectsPayload } from '../src/lib/clipboard-data.ts';
import { newBoardSource } from '../src/lib/frame.ts';

const entry = { x: -30, y: 5, w: 550, h: 420, title: 'Notes & sketches', is_interactive: true };
const source = newBoardSource({
  title: entry.title, width: entry.w, height: entry.h,
  content: '<p style="color:blue" sc-click="jump">Deep blue</p><img src="sky.png" alt="Sky"><x-import name="Missing"></x-import>',
}).replace('extends DCLogic {}', 'extends DCLogic { jump() { this.value = 1; } }');
const board = { source, entry, path: 'Study.dc.html' };
const payload: ObjectsPayload = { kind: 'objects', boards: [board], notes: [
  { x: 0, y: 0, kind: 'section', name: 'Overview' },
  { x: 70, y: 60, kind: 'link', live: { editable: true }, href: 'https://example.test' },
] };

test('static paste keeps the editable markup and position, drops imports and logic, and leaves the original copy intact', () => {
  const clean = staticBoards(payload);
  const next = clean.boards[0]!;
  assert.equal(next.entry.x, entry.x);
  assert.equal(next.entry.title, entry.title);
  assert.equal(next.entry.is_interactive, undefined);
  assert.match(parseDcDocument(next.source).template!.text, /Deep blue/);
  assert.match(next.source, /src="sky.png"/);
  assert.doesNotMatch(next.source, /jump|x-import|Missing|sc-click/);
  assert.equal(clean.notes[0]?.name, 'Overview');
  assert.equal(clean.notes[1]?.live, undefined);
  assert.equal(payload.notes[1]?.live?.editable, true);
  assert.match(payload.boards[0]!.source, /jump/);
});

test('a board from an older tab needs a choice, and invalid artboard geometry is rejected before paste', () => {
  const old = systemPayload(clipboardData(payload).html);
  assert.ok(old?.kind === 'objects' && old.externalCode);
  const invalid = { ...board, entry: { ...entry, w: Number.NaN } };
  assert.equal(systemPayload(clipboardData({ ...payload, boards: [invalid] }).html), null);
});
