import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCanvas } from '@openartifactsai/design-core';
import { roomForNotes, roomRefusal } from '../src/lib/canvas-room.ts';
import { historyRoomMessage, useDocument } from '../src/state/document.ts';

function notes(n: number) {
  return Object.fromEntries(Array.from({ length: n }, (_, i) => [`n${i}`, { x: i, y: 0, text: 'keep' }]));
}

test('an addition must fit as one operation, even in a file already above the limit', () => {
  const canvas = normalizeCanvas({ notes: notes(199) });
  assert.equal(roomForNotes(canvas), 1);
  assert.equal(roomRefusal(canvas, 1, 'paste'), null);
  assert.match(roomRefusal(canvas, 3, 'paste')!, /Delete 2 first or paste fewer/);
  const larger = normalizeCanvas({ notes: notes(208) });
  assert.equal(Object.keys(larger.notes).length, 208);
  assert.match(roomRefusal(larger, 2, 'copy')!, /Delete 10 first/);
  assert.equal(roomRefusal(larger, 0, 'undo'), null);
});

test('when another editor fills the canvas, undo and redo wait without losing the entry', () => {
  const doc = useDocument.getState;
  const original = { notes: notes(200) };
  const open = { notes: notes(199) };
  const full = { notes: { ...open.notes, colleague: { x: 30, y: 40, text: 'new' } } };
  for (const direction of ['undo', 'redo'] as const) {
    doc().load({ title: 'Shared', readOnly: false, canvas: { text: JSON.stringify(original), hash: 'a' }, boards: {} });
    doc().updateCanvas(canvas => ({ ...canvas, notes: open.notes }), 'Delete');
    const steps = doc().undo;
    if (direction === 'redo') useDocument.setState({ undo: [], redo: [{ scope: 'canvas', before: doc().canvas, after: normalizeCanvas(original) }] });
    assert.equal(steps.length, 1);
    doc().remoteCanvas(JSON.stringify(full), 'b');
    const run = direction === 'undo' ? doc().undoLast : doc().redoLast;
    assert.match(historyRoomMessage(doc(), direction)!, /would bring back 1 object/);
    assert.equal(run(), null);
    assert.equal(doc()[direction].length, 1);
    assert.equal(doc().canvas.notes.colleague?.text, 'new');
    doc().remoteCanvas(JSON.stringify(open), 'c');
    assert.equal(historyRoomMessage(doc(), direction), null);
    assert.ok(run());
    assert.equal(doc().canvas.notes.n199?.text, 'keep');
  }
});
