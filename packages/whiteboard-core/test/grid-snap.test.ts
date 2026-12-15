import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BOARD_GRID_PATH, SNAP_GRID_GAP, SNAP_GRID_PITCH, composeBoard, decomposeBoard, isReplaceOnlyPath, normalizeBoardContent, snapBoxToGrid, type Board } from '../src/index.ts';

describe('snap to grid for everyone', () => {
  it('snaps a lone box to the nearest grid lines', () => {
    const snap = snapBoxToGrid({ x: 10, y: SNAP_GRID_PITCH - 5, w: 100, h: 100 }, []);
    assert.deepEqual(snap, { dx: -10, dy: 5, guides: [] });
  });

  it('lines a box up with where a neighbour starts, and shows it', () => {
    const neighbour = { x: 30, y: 300, w: 100, h: 100 };
    const snap = snapBoxToGrid({ x: 35, y: 60, w: 100, h: 100 }, [neighbour]);
    assert.equal(snap.dx, -5);
    assert.deepEqual(snap.guides, [{ axis: 'x', pos: 30, kind: 'edge' }]);
  });

  it('puts a box the snap gap beside a neighbour level with it, never into it', () => {
    const neighbour = { x: 0, y: 0, w: 100, h: 100 };
    const snap = snapBoxToGrid({ x: 118, y: 0, w: 100, h: 100 }, [neighbour]);
    assert.equal(snap.dx, 100 + SNAP_GRID_GAP - 118);
    const closer = snapBoxToGrid({ x: 101, y: 0, w: 100, h: 100 }, [neighbour]);
    assert.ok(101 + closer.dx >= 100, 'it stays clear of the neighbour');
  });

  it('leaves held axes alone', () => {
    assert.deepEqual(snapBoxToGrid({ x: 10, y: 10, w: 50, h: 50 }, [], ['x', 'y']), { dx: 0, dy: 0, guides: [] });
  });

  it('keeps the setting in its own document, saved whole, and reads it back', () => {
    const board: Board = { title: 'Grid', content: { elements: [], snap: true } };
    const documents = decomposeBoard(board);
    assert.deepEqual(documents.get(BOARD_GRID_PATH), { snap: true });
    assert.ok(isReplaceOnlyPath(BOARD_GRID_PATH));
    assert.equal(composeBoard(documents).content.snap, true);
    assert.equal(composeBoard(decomposeBoard({ title: 'Plain', content: { elements: [] } })).content.snap, undefined);
  });

  it('keeps a true or false setting and drops anything else', () => {
    assert.equal(normalizeBoardContent({ elements: [], snap: false }).snap, false);
    assert.equal('snap' in normalizeBoardContent({ elements: [], snap: 'yes' } as unknown as Parameters<typeof normalizeBoardContent>[0]), false);
  });
});
