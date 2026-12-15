import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseTemplate } from '@openartifactsai/dc';
import { coveredBoards, coveredNote, describeArea, type AreaAnchor } from '../src/lib/comment-area.ts';
import { anchorDetail, anchorHighlight, areaAnchor, parseAnchor, pinWorld, resolveAnchor, serializeAnchor, type PinContext } from '../src/lib/comment-anchors.ts';

const origin = { x: 0, y: 0 };
const box = { x: 0.25, y: 0.125, w: 0.5, h: 0.25 };
const board = { ...origin, w: 400, h: 200 };
const drag = areaAnchor(null, origin, { x: 400, y: 200 });
const noNotes = () => board;

describe('dragged comment areas', () => {
  it('resolves the original board set after movement, resize, partial and complete deletion', () => {
    const anchor: AreaAnchor = { ...drag, frame: { kind: 'boards', boards: ['A', 'B'], box } };
    const live = { A: { ...board, x: 100 }, B: { ...board, x: 500 }, Other: { ...board, x: -500 } };
    for (const [boards, expected] of [
      [live, { x: 300, y: 25, w: 400, h: 50 }],
      [{ B: { ...board, w: 600 } }, { x: 150, y: 25, w: 300, h: 50 }],
      [{ Other: board }, null],
    ] as const) {
      const ctx: PinContext = { boards, notes: {}, noteRect: noNotes };
      const resolved = resolveAnchor(parseAnchor(serializeAnchor(anchor)), { canvas: ctx, model: () => null });
      assert.deepEqual(anchorHighlight(resolved, ctx), expected);
      assert.deepEqual(pinWorld(resolved, ctx), expected && { x: expected.x + expected.w, y: expected.y + expected.h });
    }
  });

  it('keeps the chosen instance, finds a moved named container and hides a removed one', () => {
    const anchor: AreaAnchor = { ...drag, frame: { kind: 'element', board: 'A', tid: 0, path: [0], instance: 1, tag: 'section', id: 'picked', measured: board, box } };
    const canvas = { boards: { A: board }, notes: {} };
    const model = parseTemplate('<section></section><section id="picked">New words</section>');
    const resolved = resolveAnchor(parseAnchor(serializeAnchor(anchor)), { canvas, model: () => model });
    assert.equal(resolved.state, 'moved');
    const ctx: PinContext = { ...canvas, noteRect: noNotes, elementRect: (_board, tid, instance) => {
      assert.deepEqual([tid, instance], [1, 1]);
      return { x: 20, y: 30, w: 100, h: 80 };
    } };
    assert.deepEqual(anchorHighlight(resolved, ctx), { x: 45, y: 40, w: 50, h: 20 });
    const measured = { ...ctx, areaMeasurements: new WeakMap() };
    const live = anchorHighlight(resolved, measured);
    assert.deepEqual(anchorHighlight(resolved, { ...measured, elementRect: undefined }), live);
    assert.equal(pinWorld(resolved, { ...measured, elementRect: () => null }), null);
    assert.equal(pinWorld(resolved, { ...measured, elementRect: undefined }), null);
    assert.deepEqual(anchorHighlight(resolved, { ...ctx, elementRect: undefined }), { x: 100, y: 25, w: 200, h: 50 });
    const gone = resolveAnchor(anchor, { canvas, model: () => parseTemplate('<section id="other"></section>') });
    assert.equal(pinWorld(gone, ctx), null);
  });

  it('keeps absolute v1 areas and discards a malformed optional reference', () => {
    const legacy = { kind: 'area', page: null, x: -40, y: 7, w: 90, h: 26 };
    for (const f of [undefined, { kind: 'boards', boards: [], box }, { kind: 'boards', boards: ['A'], box: { ...box, x: 2 } }]) {
      const anchor = parseAnchor(JSON.stringify({ ...legacy, frame: f }));
      const ctx = { boards: {}, notes: {}, noteRect: noNotes };
      const resolved = resolveAnchor(anchor, { canvas: ctx, model: () => null });
      assert.deepEqual(pinWorld(resolved, ctx), { x: 50, y: 7 });
    }
  });

  it('ignores incidental board intersections and keeps the seven largest in paint order', () => {
    const boards = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [String(i), { x: i * 100, y: 0, w: 31 + i, h: 200 }]));
    const covered = coveredBoards({ ...origin, w: 839, h: 200 }, boards, Object.keys(boards));
    assert.deepEqual(covered.map((entry) => entry.path), ['2', '3', '4', '5', '6', '7', '8']);
    assert.deepEqual(coveredBoards({ x: -100, y: -100, w: 101, h: 101 }, { A: board }, ['A']), []);
  });

  it('does not let a section obscure a note or bind a comment on unoccupied space', () => {
    const section = { id: 's', note: { ...board, kind: 'section' as const }, rect: board };
    const area = areaAnchor(null, { x: 20, y: 20 }, { x: 60, y: 50 });
    assert.equal(coveredNote(area, [section], false), null);
    assert.equal(coveredNote(area, [{ id: 'paper', note: board, rect: board }, section], false)?.frame.note, 'paper');
  });

  it('keeps the release corner on the note through a quarter turn and resizing', () => {
    const note = { ...origin, w: 200, h: 100 };
    const area = areaAnchor(null, { x: 20, y: 20 }, { x: 60, y: 50 });
    const hit = coveredNote(area, [{ id: 'sticky', note, rect: note }], false);
    assert.ok(hit);
    const anchor = parseAnchor(serializeAnchor({ ...area, ...hit }));
    const turned = { x: 100, y: 50, w: 400, h: 200, rotate: 90 };
    const ctx: PinContext = { boards: {}, notes: { sticky: turned }, noteRect: () => turned };
    const resolved = resolveAnchor(anchor, { canvas: ctx, model: () => null });
    const round = (v: number) => Math.round(v) + 0;
    const rect = anchorHighlight(resolved, ctx)!;
    assert.deepEqual([rect.x, rect.y, rect.w, rect.h, rect.rotate!].map(round), [290, 0, 80, 60, 90]);
    const pin = pinWorld(resolved, ctx)!;
    assert.deepEqual([pin.x, pin.y].map(round), [300, 70]);
    const flipped = { ...note, flipX: true };
    const flippedCtx = { ...ctx, notes: { sticky: flipped }, noteRect: () => flipped };
    const mirrored = pinWorld(resolved, flippedCtx)!;
    assert.deepEqual([mirrored.x, mirrored.y].map(round), [140, 50]);
    const fromFlipped = coveredNote(area, [{ id: 'sticky', note: flipped, rect: note }], false)!;
    const again = parseAnchor(serializeAnchor({ ...area, ...fromFlipped }));
    const restored = pinWorld(resolveAnchor(again, { canvas: flippedCtx, model: () => null }), flippedCtx)!;
    assert.deepEqual([restored.x, restored.y].map(round), [60, 50]);
  });

  it('keeps a bounded description on the thread without duplicating it in the anchor', () => {
    const hits = Array.from({ length: 8 }, (_, i) => ({ address: `A.dc.html#${i}:0`, tag: 'span', words: '计划😀'.repeat(30) }));
    const detail = describeArea([{ board: 'A.dc.html', total: 30, whole: false, hits }]);
    assert.ok(Buffer.byteLength(detail) <= 512);
    assert.match(detail, /A\.dc\.html#0:0/);
    assert.match(detail, /\+\d+ more/);
    const draft = { ...drag, draftDetail: detail };
    assert.equal(anchorDetail(draft), detail);
    assert.deepEqual(parseAnchor(serializeAnchor(draft)), drag);
  });
});
