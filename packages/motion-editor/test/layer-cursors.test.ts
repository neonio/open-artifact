import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resizeCursor, turnCursor } from '../src/layers/cursors.ts';

test('a handle points the way the turned layer does', () => {
  assert.equal(resizeCursor('n', 0), 'ns-resize');
  assert.equal(resizeCursor('e', 0), 'ew-resize');
  assert.equal(resizeCursor('ne', 0), 'nesw-resize');
  assert.equal(resizeCursor('nw', 0), 'nwse-resize');
  assert.equal(resizeCursor('n', 90), 'ew-resize');
  assert.equal(resizeCursor('n', 44), 'nesw-resize');
  assert.equal(resizeCursor('e', -45), 'nesw-resize');
  assert.equal(resizeCursor('s', 180), 'ns-resize');
});

test('the turning pointer is drawn round its corner and falls back to a grab', () => {
  const ne = turnCursor('ne', 0);
  assert.match(ne, /^url\("data:image\/svg\+xml,.+"\) 12 12, grab$/);
  assert.match(decodeURIComponent(ne), /rotate\(0 12 12\)/);
  assert.match(decodeURIComponent(turnCursor('sw', 30)), /rotate\(210 12 12\)/);
});
