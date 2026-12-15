/**
 * The annotation tools driven as the views drive them: presses in layer pixels, keys, the composer's buttons, posting
 * (the picture cannot be taken without a DOM, which is the failure path), and the collaboration glue around them.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { AnnotationBox, AnnotationSpace, CommentAnnotation, CommentsCapability, CommentThread } from '@openartifactsai/runtime';
import { createCollab, createComments, type AnnotateSurface, type CommentsAdapter } from '../src/index.ts';

const SPACE: AnnotationSpace = { kind: 'slide', unit: 'px', width: 1000, height: 500, at: { slide: 's1' } };
/** Layer px = space × 2 + (10, 20). */
const CAMERA = { x: 10, y: 20, zoom: 2 };
const at = (x: number, y: number) => ({ x: x * 2 + 10, y: y * 2 + 20 });

const boxOfAnchor = (anchor: string): AnnotationBox | null => {
  if (anchor === 'title') return { x: 100, y: 100, w: 200, h: 50 };
  const area = /^area:(.+)$/.exec(anchor);
  if (!area) return null;
  const [x, y, w, h] = area[1]!.split(',').map(Number) as [number, number, number, number];
  return { x, y, w, h };
};

function setup(options: { space?: () => AnnotationSpace | null; picture?: () => Promise<Blob> } = {}) {
  const drawing: boolean[] = [];
  const surface: AnnotateSurface<string> = {
    space: options.space ?? (() => SPACE),
    camera: () => CAMERA,
    anchorOf: (box) => `area:${box.x},${box.y},${box.w},${box.h}`,
    boxOf: boxOfAnchor,
    targets: () => [{ id: 'title', kind: 'text', label: 'Coast letters', bounds: [100, 100, 200, 50] }],
    picture: options.picture ?? (() => Promise.reject(new Error('no picture here'))),
    drawing: (on) => void drawing.push(on),
  };
  const created: Record<string, unknown>[] = [];
  const capability = {
    list: async () => [],
    create: async (input: Record<string, unknown>) => {
      created.push(input);
      return { id: `t${created.length}`, anchor: input.anchor, label: input.label, status: 'open', messages: [] } as unknown as CommentThread;
    },
    onChange: () => () => {},
  } as unknown as CommentsCapability;
  const adapter: CommentsAdapter<string> = {
    parse: (text) => text,
    serialize: (anchor) => anchor,
    label: (anchor) => `on ${anchor}`,
    location: (anchor) => ({ anchor }),
    place: (anchor) => (anchor === 'title' ? { target: { id: 'title' }, space: SPACE } : {}),
    detail: () => 'own words',
    canComment: () => true,
    canSendToAgent: () => false,
    annotate: surface,
  };
  const comments = createComments(adapter);
  const annotate = comments.annotate!;
  return { comments, annotate, capability, created, drawing };
}

async function started() {
  const s = setup();
  await s.comments.start(s.capability);
  s.comments.store.getState().setOn(true);
  return s;
}

const drag = (annotate: ReturnType<typeof setup>['annotate'], from: { x: number; y: number }, to: { x: number; y: number }, shift = false) => {
  const taken = annotate.pointerDown({ ...from, shift });
  annotate.pointerMove({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2, shift });
  annotate.pointerMove({ ...to, shift });
  annotate.pointerUp({ ...to, shift });
  return taken;
};

describe('annotation tools', () => {
  it('exist only with a surface', () => {
    assert.equal(createComments({ parse: (t) => t, serialize: (a) => a, label: (a) => a, canComment: () => true, canSendToAgent: () => false }).annotate, undefined);
    assert.ok(setup().annotate);
  });

  it('draw a pen stroke in the space, its width by the zoom', async () => {
    const { annotate } = await started();
    annotate.setTool('pen');
    assert.equal(drag(annotate, at(0, 0), at(50, 25)), true);
    const [mark] = annotate.marks();
    assert.ok(mark?.kind === 'freehand');
    assert.deepEqual(mark.points[0], { x: 0, y: 0 });
    assert.deepEqual(mark.points.at(-1), { x: 50, y: 25 });
    assert.equal(mark.width, 2);
    assert.equal(mark.color, '#e03131');
  });

  it('keeps a pen click that did not move, as a dot', async () => {
    const { annotate } = await started();
    annotate.setTool('pen');
    annotate.pointerDown(at(10, 10));
    annotate.pointerUp(at(10, 10));
    assert.deepEqual(annotate.marks(), [{ kind: 'freehand', color: '#e03131', width: 2, points: [{ x: 10, y: 10 }] }]);
  });

  it('draws a shape, then selects it with the pick tool', async () => {
    const { annotate } = await started();
    annotate.setTool('rect');
    drag(annotate, at(10, 10), at(60, 30), true);
    assert.deepEqual(annotate.marks()[0], { kind: 'rect', color: '#e03131', x1: 10, y1: 10, x2: 60, y2: 60, width: 2 });
    assert.equal(annotate.store.getState().tool, 'pick');
    assert.equal(annotate.store.getState().selected, 0);
    assert.equal(annotate.store.getState().shape, 'rect');
  });

  it('keeps no shape under 4 screen px', async () => {
    const { annotate } = await started();
    annotate.setTool('line');
    drag(annotate, at(10, 10), at(11, 10));
    assert.equal(annotate.marks().length, 0);
  });

  it('moves a mark with the pick tool, one undo step', async () => {
    const { annotate } = await started();
    annotate.setTool('rect');
    drag(annotate, at(10, 10), at(60, 30));
    annotate.setTool('pick');
    // On its top edge, then 20 units right.
    drag(annotate, at(30, 10), at(50, 10));
    assert.deepEqual(annotate.marks()[0], { kind: 'rect', color: '#e03131', x1: 30, y1: 10, x2: 80, y2: 30, width: 2 });
    annotate.undo();
    assert.deepEqual(annotate.marks()[0], { kind: 'rect', color: '#e03131', x1: 10, y1: 10, x2: 60, y2: 30, width: 2 });
  });

  it('leaves a press on nothing to the comment pick, but deselects first', async () => {
    const { annotate } = await started();
    annotate.setTool('rect');
    drag(annotate, at(10, 10), at(60, 30));
    assert.equal(annotate.pointerDown(at(500, 400)), true, 'deselects');
    annotate.pointerUp(at(500, 400));
    assert.equal(annotate.store.getState().selected, null);
    assert.equal(annotate.pointerDown(at(500, 400)), false, 'places a comment');
  });

  it('numbers stamps, numbers them again after a delete, and undo and redo bring the numbers back', async () => {
    const { annotate } = await started();
    annotate.setTool('step');
    annotate.pointerDown(at(100, 100));
    annotate.pointerUp(at(100, 100));
    annotate.pointerDown(at(200, 100));
    annotate.pointerUp(at(200, 100));
    assert.deepEqual(
      annotate.marks().map((m) => (m.kind === 'step' ? [m.value, m.size] : null)),
      [
        ['1', 12],
        ['2', 12],
      ],
    );
    const [first, second] = annotate.marks().map((m) => (m.kind === 'step' ? m.x : NaN));
    annotate.setTool('pick');
    annotate.pointerDown(at(100, 100));
    annotate.pointerUp(at(100, 100));
    assert.equal(annotate.key({ key: 'Delete', meta: false, shift: false, alt: false }), true);
    assert.deepEqual(
      annotate.marks().map((m) => (m.kind === 'step' ? m.value : null)),
      ['1'],
    );
    assert.deepEqual(
      annotate.marks().map((m) => (m.kind === 'step' ? m.x : null)),
      [second],
      'the second stamp is now 1',
    );
    annotate.undo();
    assert.deepEqual(
      annotate.marks().map((m) => (m.kind === 'step' ? [m.value, m.x] : null)),
      [
        ['1', first],
        ['2', second],
      ],
    );
    annotate.redo();
    assert.deepEqual(
      annotate.marks().map((m) => (m.kind === 'step' ? [m.value, m.x] : null)),
      [['1', second]],
    );
  });

  it('types a text label, keeps it trimmed, and drops an emptied one', async () => {
    const { annotate } = await started();
    annotate.setTool('text');
    annotate.pointerDown(at(20, 20));
    annotate.setText('bigger  ');
    // ⌘/Ctrl+Enter: kept, and the pick tool with the label selected.
    annotate.finishText(true, true);
    assert.deepEqual(annotate.marks()[0], { kind: 'text', color: '#e03131', x: 20, y: 20, size: 8, text: 'bigger' });
    assert.equal(annotate.store.getState().tool, 'pick');
    assert.equal(annotate.store.getState().selected, 0);
    assert.equal(annotate.doubleClick({ ...at(22, 22) }), true);
    annotate.setText('');
    annotate.finishText(true);
    assert.equal(annotate.marks().length, 0);
  });

  it('takes the tool keys, undo and redo, and Escape drops the selection', async () => {
    const { comments, annotate } = await started();
    const key = (k: string, meta = false, shift = false) => annotate.key({ key: k, code: `Key${k.toUpperCase()}`, meta, shift, alt: false });
    assert.equal(key('r'), true);
    assert.equal(annotate.store.getState().tool, 'rect');
    key('p');
    assert.equal(annotate.store.getState().tool, 'pen');
    key('p');
    assert.equal(annotate.store.getState().tool, 'pick', 'P again puts the pen down');
    key('r');
    drag(annotate, at(10, 10), at(60, 30));
    assert.equal(key('z', true), true);
    assert.equal(annotate.marks().length, 0);
    key('z', true, true);
    assert.equal(annotate.marks().length, 1);
    annotate.store.setState({ selected: 0 });
    assert.equal(annotate.key({ key: 'ArrowRight', meta: false, shift: true, alt: false }), true);
    assert.equal((annotate.marks()[0] as { x1: number }).x1, 15, 'Shift+arrow: 10 screen px');
    const collab = createCollab({ comments, history: { store: Object.assign(() => null, { getState: () => ({ available: false, open: false, previewing: null }), subscribe: () => () => {} }) as never, toggle() {} }, adapter: { onSurface: () => true, readOnly: () => false } });
    assert.equal(collab.runShortcut({ key: 'Escape', meta: false, shift: false, alt: false }), true);
    assert.equal(annotate.store.getState().selected, null);
    assert.equal(comments.store.getState().on, true, 'the mode stays');
    assert.equal(annotate.key({ key: 'c', code: 'KeyC', meta: false, shift: false, alt: false }), false, 'C is the mode’s');
  });

  it('tells the surface when drawing starts and stops', async () => {
    const { annotate, comments, drawing } = await started();
    annotate.setTool('pen');
    annotate.setTool('pick');
    comments.store.getState().setOn(false);
    assert.deepEqual(drawing, [true, false]);
  });

  it('opens the composer on the marks, or on the element it began on', async () => {
    const { comments, annotate } = await started();
    annotate.setTool('rect');
    drag(annotate, at(10, 10), at(60, 30));
    annotate.writeComment();
    assert.match(String(comments.store.getState().draft), /^area:/);
    // Begun on an element: "Mark" keeps it.
    comments.store.getState().setDraft('title');
    comments.store.getState().setDraftText('words');
    annotate.keepMarking();
    assert.equal(comments.store.getState().draft, null);
    assert.equal(comments.store.getState().draftText, 'words', 'the words wait');
    assert.equal(annotate.store.getState().tool, 'pen');
    annotate.writeComment();
    assert.equal(comments.store.getState().draft, 'title');
    assert.equal(comments.store.getState().draftText, 'words');
  });

  it('asks the composer to take focus on every Write comment, also with the comment already open', async () => {
    const { comments, annotate } = await started();
    const before = annotate.store.getState().compose;
    annotate.setTool('rect');
    drag(annotate, at(10, 10), at(60, 30));
    annotate.writeComment();
    const draft = comments.store.getState().draft;
    assert.equal(annotate.store.getState().compose, before + 1);
    // More marks with the composer open, then Write comment again: the same comment, asked to take focus again.
    drag(annotate, at(70, 10), at(90, 30));
    annotate.writeComment();
    assert.equal(comments.store.getState().draft, draft);
    assert.equal(annotate.store.getState().compose, before + 2);
  });

  it('asks before marks are dropped with the mode', async () => {
    const { comments, annotate } = await started();
    annotate.requestClose();
    assert.equal(comments.store.getState().on, false, 'nothing to lose: closes');
    comments.store.getState().setOn(true);
    annotate.setTool('rect');
    drag(annotate, at(10, 10), at(60, 30));
    annotate.requestClose();
    assert.equal(annotate.store.getState().confirm, true);
    assert.equal(comments.store.getState().on, true);
    annotate.keepEditing();
    assert.equal(annotate.store.getState().confirm, false);
    // The editor turning the mode off itself keeps the marks for later.
    comments.store.getState().setOn(false);
    comments.store.getState().setOn(true);
    assert.equal(annotate.marks().length, 1);
    annotate.requestClose();
    annotate.discard();
    assert.equal(comments.store.getState().on, false);
    assert.equal(annotate.marks().length, 0);
  });

  it('drops the words written with marks on Discard, asks before unposted words go, and keeps a comment set aside', async () => {
    const { comments, annotate } = await started();
    const state = () => comments.store.getState();
    // Marks and words, then Discard: both go, and the next comment, begun anywhere, starts empty.
    annotate.setTool('rect');
    drag(annotate, at(10, 10), at(60, 30));
    annotate.writeComment();
    state().setDraftText('about the box');
    annotate.requestClose();
    assert.equal(annotate.store.getState().confirm, true);
    annotate.keepEditing();
    assert.equal(state().draftText, 'about the box', 'Keep editing keeps the words');
    assert.equal(annotate.marks().length, 1, 'Keep editing keeps the marks');
    annotate.requestClose();
    annotate.discard();
    assert.equal(state().on, false);
    assert.equal(annotate.marks().length, 0);
    assert.equal(state().draftText, '', 'Discard left the words for the next comment');
    state().setOn(true);
    state().setDraft('title');
    assert.equal(state().draftText, '');
    // Words and no marks: leaving asks too, and Discard drops them.
    state().setDraftText('a plain comment');
    annotate.requestClose();
    assert.equal(annotate.store.getState().confirm, true, 'unposted words went without a question');
    assert.equal(annotate.unsentWords(), true);
    annotate.discard();
    assert.equal(state().on, false);
    assert.equal(state().draftText, '');
    // The editor ending the mode itself (no question) with no marks: the composer closes and its words go.
    state().setOn(true);
    state().setDraft('title');
    state().setDraftText('left behind');
    state().setOn(false);
    assert.equal(state().draftText, '');
    // ...with marks waiting: the words wait with them.
    state().setOn(true);
    annotate.setTool('rect');
    drag(annotate, at(10, 10), at(60, 30));
    annotate.writeComment();
    state().setDraftText('with the marks');
    state().setOn(false);
    assert.equal(state().draftText, 'with the marks');
    assert.equal(annotate.marks().length, 1);
    state().setOn(true);
    annotate.requestClose();
    annotate.discard();
    assert.equal(state().draftText, '');
  });

  it('posts the marks: a picture that fails can be skipped, the words may be empty', async () => {
    const { comments, annotate, created } = await started();
    annotate.setTool('rect');
    drag(annotate, at(90, 90), at(310, 160));
    annotate.setTool('arrow');
    drag(annotate, at(500, 300), at(150, 120));
    comments.store.getState().setDraft('title');
    assert.equal(await annotate.post('title', '', {}), false);
    assert.equal(annotate.store.getState().picture.status, 'failed');
    assert.equal(created.length, 0);
    assert.equal(await annotate.postWithoutPicture(), true);
    assert.equal(created.length, 1);
    const sent = created[0]!;
    assert.equal(sent.text, '');
    assert.equal(sent.detail, 'own words\nmarks: red box around “Coast letters” (title); red arrow to “Coast letters” (title)');
    assert.deepEqual(sent.location, { anchor: 'title', target: { id: 'title' }, space: SPACE });
    const annotation = sent.annotation as CommentAnnotation;
    assert.equal(annotation.version, 1);
    assert.deepEqual(annotation.space, SPACE);
    assert.deepEqual(annotation.frame, { x: 100, y: 100, w: 200, h: 50 });
    assert.equal(annotation.marks.length, 2);
    assert.deepEqual(annotation.marks[0]!.covers, [0]);
    assert.equal(annotation.marks[1]!.to, 0);
    assert.deepEqual(annotation.targets, [{ id: 'title', kind: 'text', label: 'Coast letters', bounds: [100, 100, 200, 50] }]);
    assert.equal('picture' in annotation, false);
    assert.equal(annotate.marks().length, 0, 'posted: the marks are done with');
  });

  it('retries a picture', async () => {
    let tries = 0;
    const s = setup({ picture: () => (tries++, Promise.reject(new Error('busy'))) });
    await s.comments.start(s.capability);
    s.comments.store.getState().setOn(true);
    s.annotate.setTool('rect');
    drag(s.annotate, at(10, 10), at(60, 30));
    await s.annotate.post('title', 'x');
    await s.annotate.retry();
    assert.equal(tries, 2);
    assert.equal(s.annotate.store.getState().picture.status, 'failed');
  });

  it('waits on another space, and offers nothing without one', async () => {
    let space: AnnotationSpace | null = SPACE;
    const s = setup({ space: () => space });
    await s.comments.start(s.capability);
    s.comments.store.getState().setOn(true);
    s.annotate.setTool('rect');
    drag(s.annotate, at(10, 10), at(60, 30));
    space = { ...SPACE, at: { slide: 's2' } };
    assert.equal(s.annotate.marks().length, 0, 'the marks wait on their slide');
    assert.equal(s.annotate.pending(), true);
    space = null;
    assert.equal(s.annotate.ready(), false);
    assert.equal(s.annotate.pointerDown(at(1, 1)), false);
  });

  it('shows posted marks where the anchor is now, or the picture', async () => {
    const { annotate } = await started();
    const annotation: CommentAnnotation = {
      version: 1,
      space: SPACE,
      frame: { x: 0, y: 0, w: 100, h: 25 },
      marks: [{ kind: 'step', color: '#e03131', x: 10, y: 10, size: 10, value: '1' }],
      picture: { file: 'marked.png', width: 10, height: 10 },
      capturedAt: '2026-12-01T00:00:00Z',
    };
    const thread = (anchor: string) => ({ id: 't', anchor, label: '', status: 'open', messages: [{ id: 'm1', author: { kind: 'person', name: 'Ada' }, text: '', at: '', annotation }] }) as unknown as CommentThread;
    const view = annotate.view(thread('title'));
    assert.equal(view?.kind, 'marks');
    // Frame 100×25 → title 200×50 at (100, 100): (10, 10) → (120, 120) → layer (250, 260), size 20 → 40.
    assert.deepEqual(view?.kind === 'marks' ? view.marks[0] : null, { kind: 'step', color: '#e03131', x: 250, y: 260, size: 40, value: '1' });
    assert.equal(annotate.view(thread('area:0,0,100,100'))?.kind, 'picture', 'another shape');
    assert.equal(annotate.view(thread('gone'))?.kind, 'picture', 'not here');
    assert.equal(annotate.annotationOf(thread('title'))?.messageId, 'm1');
    // Drawn on another slide: elsewhere, not "the place changed", even where the anchor does not resolve here.
    const away = { ...annotation, space: { ...SPACE, at: { slide: 's2' } } };
    const other = { ...thread('gone'), messages: [{ ...thread('gone').messages[0]!, annotation: away }] } as unknown as CommentThread;
    assert.equal(annotate.view(other)?.kind, 'elsewhere');
  });

  it("asks the surface whether two spaces are one, when it says (a slide's place in the deck changes)", async () => {
    const s = setup({ space: () => ({ ...SPACE, at: { slide: 's1', index: 3 } }) });
    s.annotate.surface.sameSpace = (a, b) => a.at?.slide === b.at?.slide;
    await s.comments.start(s.capability);
    s.comments.store.getState().setOn(true);
    const annotation: CommentAnnotation = {
      version: 1,
      space: { ...SPACE, at: { slide: 's1', index: 1 } },
      frame: { x: 100, y: 100, w: 200, h: 50 },
      marks: [{ kind: 'step', color: '#e03131', x: 110, y: 110, size: 10, value: '1' }],
      capturedAt: '2026-12-01T00:00:00Z',
    };
    const thread = { id: 't', anchor: 'title', label: '', status: 'open', messages: [{ id: 'm1', author: { kind: 'person', name: 'Ada' }, text: '', at: '', annotation }] } as unknown as CommentThread;
    assert.equal(s.annotate.view(thread)?.kind, 'marks', 'the slide moved to third place: its marks still show');
    s.annotate.surface.sameSpace = undefined;
    assert.equal(s.annotate.view(thread)?.kind, 'elsewhere', 'without the surface the places differ');
  });

  it('draws posted marks in their own space on a surface that shows several at once', async () => {
    const s = setup();
    // Two boards side by side: b1 at layer (0, 0), b2 at layer (500, 0), both at zoom 1; the draft is on b1.
    const board = (id: string): AnnotationSpace => ({ kind: 'artboard', unit: 'px', width: 400, height: 300, at: { artboard: id } });
    s.annotate.surface.space = () => board('b1');
    s.annotate.surface.cameraIn = (space) => (space.at?.artboard === 'b1' ? { x: 0, y: 0, zoom: 1 } : space.at?.artboard === 'b2' ? { x: 500, y: 0, zoom: 1 } : null);
    const asked: (AnnotationSpace | undefined)[] = [];
    s.annotate.surface.boxOf = (_anchor, space) => {
      asked.push(space);
      return { x: 10, y: 10, w: 100, h: 50 };
    };
    await s.comments.start(s.capability);
    s.comments.store.getState().setOn(true);
    const posted = (id: string): CommentThread => ({
      id: 't', anchor: 'title', label: '', status: 'open',
      messages: [{ id: 'm1', author: { kind: 'person', name: 'Ada' }, text: '', at: '', annotation: { version: 1, space: board(id), frame: { x: 10, y: 10, w: 100, h: 50 }, marks: [{ kind: 'step', color: '#e03131', x: 20, y: 20, size: 10, value: '1' }], capturedAt: '2026-12-01T00:00:00Z' } }],
    }) as unknown as CommentThread;
    const view = s.annotate.view(posted('b2'));
    assert.equal(view?.kind, 'marks', 'marks on the other board show');
    assert.deepEqual(view?.kind === 'marks' ? [view.marks[0]!.kind === 'step' && view.marks[0]!.x, asked.at(-1)?.at?.artboard] : null, [520, 'b2']);
    assert.equal(s.annotate.view(posted('gone'))?.kind, 'elsewhere', 'a board that does not show');
  });

  it('keeps the spot marks are posted on, and leaves them where they were drawn once the pin is dragged elsewhere', async () => {
    const { annotate, created } = await started();
    annotate.setTool('rect');
    drag(annotate, at(100, 100), at(300, 150));
    await annotate.post('title', 'Look here');
    assert.equal(await annotate.postWithoutPicture(), true);
    const sent = created.at(-1)?.annotation as CommentAnnotation;
    assert.equal(sent.anchor, 'title', 'the spot goes with the marks');
    const annotation: CommentAnnotation = { ...sent, capturedAt: '2026-12-01T00:00:00Z' };
    const thread = (anchor: string) => ({ id: 't', anchor, label: '', status: 'open', messages: [{ id: 'm1', author: { kind: 'person', name: 'Ada' }, text: '', at: '', annotation }] }) as unknown as CommentThread;
    const corner = (view: ReturnType<typeof annotate.view>) => (view?.kind === 'marks' && view.marks[0]!.kind === 'rect' ? [view.marks[0]!.x1, view.marks[0]!.y1] : view?.kind);
    // On its spot, the marks follow its box: the title moved 50 right.
    annotate.surface.boxOf = (anchor) => (anchor === 'title' ? { x: 150, y: 100, w: 200, h: 50 } : boxOfAnchor(anchor));
    assert.deepEqual(corner(annotate.view(thread('title'))), [...Object.values(at(150, 100))]);
    // Dragged to an area elsewhere: they stay where they were drawn, whatever box that area has.
    assert.deepEqual(corner(annotate.view(thread('area:600,300,0,0'))), [...Object.values(at(100, 100))]);
    // Marks posted before the spot was kept still follow the anchor.
    const { anchor: _kept, ...older } = annotation;
    const old = { ...thread('area:600,300,0,0'), messages: [{ ...thread('x').messages[0]!, annotation: older }] } as unknown as CommentThread;
    assert.deepEqual(corner(annotate.view(old)), [...Object.values(at(600, 300))]);
  });

  it('keeps a text label inside the surface when it is committed near an edge', async () => {
    const { annotate } = await started();
    annotate.setMeasure((text, size) => text.length * size * 0.5);
    annotate.setTool('text');
    // 1000 × 500 space; size 8: "far right" is 9 × 4 = 36 wide, plus a caret's room (8): 44.
    annotate.pointerDown(at(990, 496));
    annotate.setText('far right');
    annotate.finishText(true);
    const mark = annotate.marks()[0];
    assert.equal(mark?.kind, 'text');
    assert.deepEqual(mark?.kind === 'text' ? [mark.x, mark.y] : null, [1000 - 44, 500 - 8 * 1.2]);
    assert.deepEqual(annotate.bounds(), { x: 0, y: 0, w: 1000, h: 500 });
  });
});

describe('collaboration glue with the tools', () => {
  const history = { store: Object.assign(() => null, { getState: () => ({ available: false, open: false, previewing: null }), subscribe: () => () => {} }) as never, toggle() {} };

  it('reports annotate and starts with the tool the Shell asks for', async () => {
    const { comments, annotate } = await started();
    comments.store.getState().setOn(false);
    const collab = createCollab({ comments, history, adapter: { onSurface: () => true, readOnly: () => false } });
    assert.equal(collab.chromeReport().comments?.annotate, true);
    collab.handleCommand({ cmd: 'comments_mode', tool: 'pen' });
    assert.equal(comments.store.getState().on, true);
    assert.equal(annotate.store.getState().tool, 'pen');
    drag(annotate, at(0, 0), at(40, 40));
    collab.handleCommand({ cmd: 'comments_mode', on: false });
    assert.equal(annotate.store.getState().confirm, true, 'marks: asks');
    assert.equal(comments.store.getState().on, true);
  });

  it('closes through the question on C and Escape', async () => {
    const { comments, annotate } = await started();
    const collab = createCollab({ comments, history, adapter: { onSurface: () => true, readOnly: () => false } });
    annotate.setTool('rect');
    drag(annotate, at(10, 10), at(60, 30));
    annotate.store.setState({ selected: null });
    collab.runShortcut({ key: 'c', code: 'KeyC', meta: false, shift: false, alt: false });
    assert.equal(annotate.store.getState().confirm, true);
    collab.runShortcut({ key: 'Escape', meta: false, shift: false, alt: false });
    assert.equal(annotate.store.getState().confirm, false, 'Escape keeps editing');
    collab.runShortcut({ key: 'Escape', meta: false, shift: false, alt: false });
    assert.equal(annotate.store.getState().confirm, true);
  });

  it('reports no annotate without a surface', async () => {
    const comments = createComments({ parse: (t) => t, serialize: (a) => a, label: (a) => a, canComment: () => true, canSendToAgent: () => false });
    await comments.start({ list: async () => [], onChange: () => () => {} } as unknown as CommentsCapability);
    const collab = createCollab({ comments, history, adapter: { onSurface: () => true, readOnly: () => false } });
    assert.equal('annotate' in (collab.chromeReport().comments ?? {}), false);
  });
});
