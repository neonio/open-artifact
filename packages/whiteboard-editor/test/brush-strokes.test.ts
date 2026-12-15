import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BoardElement, BoardFileItem, BoardFileStroke } from '@openartifactsai/whiteboard-core';
import { encodeGestureFrame, readGestureFrame, type GestureFrame } from '../src/collab/gesture-wire.ts';
import { handSketches } from '../src/collab/peer-hands.ts';
import { boardFileItems, type BoardItemsContext } from '../src/export/board-items.ts';
import { elementInkColor } from '../src/export/look.ts';

const frameJson = (frame: GestureFrame): string => {
  const parts = encodeGestureFrame(1, 1, frame);
  assert.ok(parts !== undefined);
  return parts.map((part) => part.d).join('');
};

const context: BoardItemsContext = { rowHeights: (table) => Object.keys(table.rows).map(() => 40), picture: () => undefined, now: 0 };

describe('brush strokes being drawn and exported', () => {
  it('sends a brush stroke with its brush and width, and no pressure widths', () => {
    const json = frameJson({ elements: [], ink: { color: 'ink', width: 120, points: [0, 0, 50, 10], brush: 'highlighter', widths: 'cc' } });
    const frame = readGestureFrame(json);
    assert.deepEqual(frame?.ink, { color: 'ink', width: 120, points: [0, 0, 50, 10], brush: 'highlighter' });
  });

  it('reads a peer\u2019s brush stroke within its brush width, and drops a brush that is not one', () => {
    const read = (ink: Record<string, unknown>) => readGestureFrame(JSON.stringify({ elements: [], ink: { color: 'blue', points: [0, 0, 5, 5], ...ink } }))?.ink;
    assert.equal(read({ width: 300, brush: 'highlighter' })?.width, 300);
    assert.equal(read({ width: 60, brush: 'marker' })?.width, 40, 'a marker is held to its brush width');
    assert.equal(read({ width: 500, brush: 'highlighter' }), undefined, 'past any brush: not drawn');
    assert.deepEqual(read({ width: 6, brush: 'spray', widths: 'cc' }), { color: 'blue', width: 6, points: [0, 0, 5, 5], widths: 'cc' });
    assert.deepEqual(read({ width: 6, brush: 'pencil', widths: 'cc' }), { color: 'blue', width: 6, points: [0, 0, 5, 5], brush: 'pencil' });
  });

  it('sketches a peer\u2019s brush stroke with its brush and points', () => {
    const [sketch] = handSketches({ elements: [], ink: { color: 'ink', width: 30, points: [0, 0, 40, 0], brush: 'highlighter' } });
    assert.ok(sketch?.kind === 'ink');
    assert.deepEqual([sketch.brush, sketch.points, sketch.width], ['highlighter', [0, 0, 40, 0], 30]);
    assert.equal(elementInkColor(sketch, 'light'), '#ffe45c');
  });

  it('exports a brush stroke with its brush and its brush color', () => {
    const elements: BoardElement[] = [
      { id: 'h1', type: 'stroke', x: 0, y: 0, points: [0, 0, 20, 0], color: 'ink', width: 30, brush: 'highlighter' },
      { id: 'p1', type: 'stroke', x: 0, y: 40, points: [0, 0, 20, 0], color: 'ink', width: 4, brush: 'pencil' },
      { id: 'k1', type: 'stroke', x: 0, y: 80, points: [0, 0, 20, 0], color: 'ink', width: 4 },
    ];
    const items = boardFileItems(elements, context).filter((item: BoardFileItem): item is BoardFileStroke => item.type === 'stroke');
    assert.deepEqual(
      items.map((item) => [item.id, item.color, item.brush]),
      [
        ['h1', '#ffe45c', 'highlighter'],
        ['p1', '#2b2b2b', 'pencil'],
        ['k1', '#0B0B0B', undefined],
      ],
    );
    assert.equal(Object.hasOwn(items[2]!, 'brush'), false);
  });
});
