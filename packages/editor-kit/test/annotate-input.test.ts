/**
 * The annotation tools' input as the layer and the editors feed it: presses held by one pointer (a second finger, a
 * cancelled or lost pointer), the text tool's flow, the keys (Enter with a tool, a held arrow, Ctrl+Y, undo during a
 * stroke, an editor's own letters), and the announcements.
 */

import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import type { AnnotationSpace, CommentsCapability, CommentThread } from '@openartifactsai/runtime';
import { createComments, isApplePlatform, type AnnotateSurface, type CommentsAdapter } from '../src/index.ts';
import { useAnnouncer } from '../src/announce.ts';

const SPACE: AnnotationSpace = { kind: 'slide', unit: 'px', width: 1000, height: 500, at: { slide: 's1' } };
/** Layer px = space × 2 + (10, 20). */
const CAMERA = { x: 10, y: 20, zoom: 2 };
const at = (x: number, y: number, more: Record<string, unknown> = {}) => ({ x: x * 2 + 10, y: y * 2 + 20, ...more });

async function started(extra: Partial<AnnotateSurface<string>> = {}) {
  const surface: AnnotateSurface<string> = {
    space: () => SPACE,
    camera: () => CAMERA,
    anchorOf: (box) => `area:${box.x},${box.y},${box.w},${box.h}`,
    boxOf: () => null,
    targets: () => [],
    picture: () => Promise.reject(new Error('no picture here')),
    ...extra,
  };
  const capability = { list: async () => [], create: async () => ({}) as CommentThread, onChange: () => () => {} } as unknown as CommentsCapability;
  const adapter: CommentsAdapter<string> = {
    parse: (text) => text,
    serialize: (anchor) => anchor,
    label: (anchor) => anchor,
    location: (anchor) => ({ anchor }),
    place: () => ({}),
    detail: () => '',
    canComment: () => true,
    canSendToAgent: () => false,
    annotate: surface,
  };
  const comments = createComments(adapter);
  await comments.start(capability);
  comments.store.getState().setOn(true);
  return comments.annotate!;
}

const said = (): string => useAnnouncer.getState().message;
const key = (k: string, more: { meta?: boolean; shift?: boolean; alt?: boolean; repeat?: boolean; code?: string } = {}) => ({ key: k, meta: false, shift: false, alt: false, ...more });

beforeEach(() => useAnnouncer.setState({ message: '', serial: 0 }));

describe('presses held by one pointer', () => {
  it('ignores a second finger while the first draws, and keeps the first one’s stroke', async () => {
    const annotate = await started();
    annotate.setTool('pen');
    assert.equal(annotate.pointerDown(at(10, 10, { pointerId: 1, pointerType: 'touch' })), true);
    // The second finger lands, moves and lifts: none of it is the stroke's.
    assert.equal(annotate.pointerDown(at(300, 300, { pointerId: 2, pointerType: 'touch', primary: false })), true);
    annotate.pointerMove(at(320, 300, { pointerId: 2, pointerType: 'touch' }));
    annotate.pointerUp(at(320, 300, { pointerId: 2, pointerType: 'touch' }));
    annotate.pointerMove(at(40, 10, { pointerId: 1, pointerType: 'touch' }));
    annotate.pointerUp(at(60, 10, { pointerId: 1, pointerType: 'touch' }));
    const marks = annotate.marks();
    assert.equal(marks.length, 1);
    assert.deepEqual(marks[0]?.kind === 'freehand' ? marks[0].points : null, [
      { x: 10, y: 10 },
      { x: 40, y: 10 },
      { x: 60, y: 10 },
    ]);
  });

  it('keeps a stroke and a shape whose pointer was cancelled, and puts a cancelled move back', async () => {
    const annotate = await started();
    annotate.setTool('pen');
    annotate.pointerDown(at(10, 10, { pointerId: 5, pointerType: 'touch' }));
    annotate.pointerMove(at(50, 10, { pointerId: 5, pointerType: 'touch' }));
    assert.equal(annotate.cancel(at(50, 10, { pointerId: 5, pointerType: 'touch' })), true);
    assert.equal(annotate.marks().length, 1, 'the stroke is kept where it got to');
    assert.equal(annotate.store.getState().gesture, false);
    annotate.setTool('rect');
    annotate.pointerDown(at(100, 100, { pointerId: 6 }));
    annotate.pointerMove(at(160, 150, { pointerId: 6 }));
    annotate.cancel(at(160, 150, { pointerId: 6 }));
    assert.deepEqual(annotate.marks()[1], { kind: 'rect', color: '#e03131', x1: 100, y1: 100, x2: 160, y2: 150, width: 2 });
    // The rectangle is selected: moving it, then losing the pointer, puts it back with no step.
    const before = annotate.store.getState().history;
    annotate.pointerDown(at(130, 100, { pointerId: 7 }));
    annotate.pointerMove(at(180, 100, { pointerId: 7 }));
    annotate.cancel(at(180, 100, { pointerId: 7 }));
    assert.equal(annotate.store.getState().history, before);
  });

  it('drops the stroke on Escape (a cancel without a pointer)', async () => {
    const annotate = await started();
    annotate.setTool('pen');
    annotate.pointerDown(at(10, 10, { pointerId: 1 }));
    annotate.pointerMove(at(50, 10, { pointerId: 1 }));
    assert.equal(annotate.escape(), true);
    assert.equal(annotate.marks().length, 0);
  });

  it('keeps a stroke whose release was lost when the same pointer presses again', async () => {
    const annotate = await started();
    annotate.setTool('pen');
    annotate.pointerDown(at(10, 10, { pointerId: 1 }));
    annotate.pointerMove(at(50, 10, { pointerId: 1 }));
    annotate.pointerDown(at(10, 100, { pointerId: 1 }));
    annotate.pointerUp(at(10, 100, { pointerId: 1 }));
    assert.equal(annotate.marks().length, 2);
  });

  it('places no stamp for a pointer that is not the primary one', async () => {
    const annotate = await started();
    annotate.setTool('step');
    annotate.pointerDown(at(100, 100, { pointerId: 2, pointerType: 'touch', primary: false }));
    assert.equal(annotate.marks().length, 0);
  });

  it('makes no undo step for a drag that comes back where it began', async () => {
    const annotate = await started();
    annotate.setTool('rect');
    annotate.pointerDown(at(10, 10));
    annotate.pointerMove(at(60, 30));
    annotate.pointerUp(at(60, 30));
    const before = annotate.store.getState().history;
    annotate.pointerDown(at(30, 10));
    annotate.pointerMove(at(50, 10));
    annotate.pointerMove(at(30, 10));
    annotate.pointerUp(at(30, 10));
    assert.equal(annotate.store.getState().history.past.length, before.past.length);
  });

  it('gives the pen a pencil, a mark a grab, and a move grabbing', async () => {
    const annotate = await started();
    annotate.setTool('pen');
    assert.match(annotate.cursorAt(at(0, 0)) ?? '', /^url\("data:image\/svg\+xml.* 2 22, crosshair$/);
    annotate.setTool('rect');
    annotate.pointerDown(at(10, 10));
    annotate.pointerMove(at(60, 30));
    annotate.pointerUp(at(60, 30));
    annotate.store.setState({ selected: null });
    assert.equal(annotate.cursorAt(at(30, 10)), 'grab');
    annotate.pointerDown(at(30, 10));
    assert.equal(annotate.cursorAt(at(30, 10)), 'grabbing');
  });
});

describe('the text tool', () => {
  it('ends typing on a click elsewhere: the label is kept and selected with the pick tool, no new field opens', async () => {
    const annotate = await started();
    annotate.setTool('text');
    annotate.pointerDown(at(20, 20));
    annotate.setText('first');
    annotate.pointerDown(at(300, 300));
    const state = annotate.store.getState();
    assert.equal(state.text, null);
    assert.equal(state.tool, 'pick');
    assert.equal(state.selected, 0);
    assert.equal(annotate.marks().length, 1);
  });

  it('keeps the tool when the field only loses focus, and Escape on a re-edit selects the original', async () => {
    const annotate = await started();
    annotate.setTool('text');
    annotate.pointerDown(at(20, 20));
    annotate.setText('label');
    annotate.finishText(true);
    assert.equal(annotate.store.getState().tool, 'text', 'a blur keeps the tool');
    assert.equal(annotate.store.getState().selected, null);
    annotate.setTool('pick');
    assert.equal(annotate.doubleClick(at(22, 22)), true);
    annotate.setText('changed');
    annotate.finishText(false, true);
    assert.equal(annotate.marks()[0]?.kind === 'text' ? annotate.marks()[0]!.kind : null, 'text');
    assert.equal((annotate.marks()[0] as { text: string }).text, 'label');
    assert.equal(annotate.store.getState().selected, 0);
  });

  it('edits a label on a double click only with the pick tool and no field open', async () => {
    const annotate = await started();
    annotate.setTool('text');
    annotate.pointerDown(at(20, 20));
    annotate.setText('label');
    annotate.finishText(true, true);
    annotate.setTool('pen');
    assert.equal(annotate.doubleClick(at(22, 22)), false);
    annotate.setTool('pick');
    assert.equal(annotate.doubleClick(at(22, 22)), true);
    assert.equal(annotate.doubleClick(at(22, 22)), false, 'not over an open field');
  });

  it('recolours a new label, but not one being edited', async () => {
    const annotate = await started();
    annotate.setTool('text');
    annotate.pointerDown(at(20, 20));
    annotate.setColor('#1971c2');
    assert.equal(annotate.store.getState().text?.color, '#1971c2');
    annotate.setText('blue');
    annotate.finishText(true, true);
    annotate.doubleClick(at(22, 22));
    annotate.setColor('#2f9e44');
    assert.equal(annotate.store.getState().text?.color, '#1971c2');
  });

  it('counts a label being typed as a mark', async () => {
    const annotate = await started();
    annotate.setTool('text');
    annotate.pointerDown(at(20, 20));
    assert.equal(annotate.labelPending(), false);
    annotate.setText('x');
    assert.equal(annotate.labelPending(), true);
    // Undo keeps it, then takes it back.
    annotate.undo();
    assert.equal(annotate.marks().length, 0);
  });
});

describe('the tools’ keys', () => {
  it('adds a shape over the middle of what shows with Enter, then selects it', async () => {
    const annotate = await started();
    annotate.setLayerSize(400, 200);
    annotate.setTool('rect');
    // The layer shows space x -5…195, y -10…90; cut to the slide's edges: 0…195 × 0…90.
    assert.equal(annotate.key(key('Enter')), true);
    const mark = annotate.marks()[0] as { kind: string; x1: number; y1: number; x2: number; y2: number; width: number };
    assert.deepEqual([mark.kind, mark.x1, mark.y1, mark.x2, mark.y2, mark.width], ['rect', 195 * 0.375, 90 * 0.375, 195 * 0.625, 90 * 0.625, 2]);
    assert.equal(annotate.store.getState().tool, 'pick');
    assert.equal(annotate.store.getState().selected, 0);
    // Of the slide's edges (1000 × 500), its line included.
    assert.equal(said(), 'Rectangle, 7% to 12% across, 7% to 11% down');
    annotate.setTool('rect');
    assert.equal(annotate.key(key('Enter', { repeat: true })), true, 'a held Enter adds nothing more');
    assert.equal(annotate.marks().length, 1);
  });

  it('stamps the middle, opens a field with the text tool, and leaves Enter to the editor with the pen', async () => {
    const annotate = await started();
    annotate.setLayerSize(400, 200);
    annotate.setTool('step');
    annotate.key(key('Enter'));
    assert.equal(annotate.marks()[0]?.kind, 'step');
    annotate.setTool('text');
    annotate.key(key('Enter'));
    assert.equal(annotate.store.getState().text?.byKey, true);
    annotate.finishText(false, true);
    annotate.setTool('pen');
    assert.equal(annotate.key(key('Enter')), false);
  });

  it('adds it over the middle of the part of the layer the surface says shows', async () => {
    // The layer spans the window; the dashboard shows in 100…300 × 40…140 of it (a bar above, a panel beside).
    const annotate = await started({ shownLayer: () => ({ x: 100, y: 40, w: 200, h: 100 }) });
    annotate.setLayerSize(400, 200);
    annotate.setTool('rect');
    annotate.key(key('Enter'));
    const mark = annotate.marks()[0] as { x1: number; y1: number; x2: number; y2: number };
    // Space = (layer − (10, 20)) / 2: x 45…145, y 10…60, inside the slide.
    assert.deepEqual([mark.x1, mark.y1, mark.x2, mark.y2], [45 + 100 * 0.375, 10 + 50 * 0.375, 45 + 100 * 0.625, 10 + 50 * 0.625]);
  });

  it('makes one undo step of a held arrow', async () => {
    const annotate = await started();
    annotate.setLayerSize(400, 200);
    annotate.setTool('rect');
    annotate.key(key('Enter'));
    const steps = annotate.store.getState().history.past.length;
    annotate.key(key('ArrowRight'));
    for (let i = 0; i < 5; i++) annotate.key(key('ArrowRight', { repeat: true }));
    assert.equal(annotate.store.getState().history.past.length, steps + 1);
    assert.equal((annotate.marks()[0] as { x1: number }).x1, 195 * 0.375 + 3);
    annotate.undo();
    assert.equal((annotate.marks()[0] as { x1: number }).x1, 195 * 0.375);
    assert.match(said(), /^Rectangle|^1 mark to select$/);
  });

  it('redoes with Ctrl+Y off Apple platforms, and refuses undo while a stroke is drawn', async () => {
    const annotate = await started();
    annotate.setTool('pen');
    annotate.pointerDown(at(10, 10));
    annotate.pointerUp(at(20, 10));
    annotate.key(key('z', { meta: true, code: 'KeyZ' }));
    assert.equal(annotate.marks().length, 0);
    // Ctrl+Y is redo only where ⌘ is not the modifier.
    if (isApplePlatform()) {
      assert.equal(annotate.key(key('y', { meta: true, code: 'KeyY' })), false);
      annotate.key(key('z', { meta: true, shift: true, code: 'KeyZ' }));
    } else assert.equal(annotate.key(key('y', { meta: true, code: 'KeyY' })), true);
    assert.equal(annotate.marks().length, 1);
    annotate.pointerDown(at(10, 50));
    annotate.pointerMove(at(40, 50));
    annotate.undo();
    assert.equal(annotate.marks().length, 1, 'the earlier stroke stays');
    annotate.pointerUp(at(40, 50));
    assert.equal(annotate.marks().length, 2, 'and the one being drawn is kept');
  });

  it('leaves an editor’s own letters to it', async () => {
    const annotate = await started({ reservedKeys: ['r', 'l', 'j', 'k'] });
    assert.equal(annotate.reserved('r'), true);
    assert.equal(annotate.reserved('R', 'KeyR'), true);
    assert.equal(annotate.key(key('r', { code: 'KeyR' })), false);
    assert.equal(annotate.key(key('l', { code: 'KeyL' })), false);
    assert.equal(annotate.store.getState().tool, 'pick');
    assert.equal(annotate.key(key('o', { code: 'KeyO' })), true);
    assert.equal(annotate.store.getState().tool, 'ellipse');
  });

  it('says how many marks are left to select when the selection clears, and what Delete removed', async () => {
    const annotate = await started();
    annotate.setLayerSize(400, 200);
    annotate.setTool('rect');
    annotate.key(key('Enter'));
    annotate.escape();
    assert.equal(said(), '1 mark to select');
    annotate.key(key('Enter'));
    assert.match(said(), /^Rectangle, /);
    annotate.key(key('Delete'));
    assert.equal(said(), 'Deleted Rectangle');
    annotate.key(key('z', { meta: true, code: 'KeyZ' }));
    assert.equal(said(), 'Rectangle, 7% to 12% across, 7% to 11% down', 'undo names the mark that came back');
  });
});
