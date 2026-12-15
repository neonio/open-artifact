import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { checkBoardDocuments } from '../src/check.ts';
import { composeBoard, decomposeBoard, type DocumentValue } from '../src/codec.ts';
import { duplicateSelection, pasteElements, removeElements } from '../src/edits.ts';
import { applyJsonMergePatch } from '../src/json.ts';
import { parseBoardContent } from '../src/normalize.ts';
import {
  STRAY_PAINT_TTL_MS,
  composeElementPaint,
  mergePaints,
  paintPath,
  paintPlaceOfPath,
  splitElementPaint,
  splitPaint,
  strayPaintChanges,
  strayPaintUpkeep,
} from '../src/paint-docs.ts';
import type { Board, BoardContent, StrokeElement, StrokeReplay } from '../src/schema.ts';
import { createLiveBoardDocument } from '../src/sync/live-board.ts';
import { collectionOfPath, type SyncChangeEvent, type SyncDocument, type SyncTimers, type SyncTransport, type SyncWrite } from '../src/sync/transport.ts';

const RECIPE: StrokeReplay = { points: '0,0,1e,0 1jk,0,0,0 0,1jk,0,0', size: 8, seed: 12345, zoom: 1, box: [0, 0, 100, 100], count: 3 };
const OTHER_RECIPE: StrokeReplay = { ...RECIPE, seed: 777 };

const brushStroke = (id: string, extra: Partial<StrokeElement> = {}): StrokeElement => ({
  type: 'stroke',
  id,
  x: 0,
  y: 0,
  points: [0, 0, 100, 0, 100, 100],
  color: 'ink',
  width: 8,
  brush: 'watercolor',
  wet: RECIPE,
  ...extra,
});

const strokeDoc = (extra: Record<string, unknown> = {}): DocumentValue => ({ type: 'stroke', x: 0, y: 0, points: [0, 0, 100, 0, 100, 100], color: 'ink', width: 8, brush: 'watercolor', ...extra });

const board = (elements: BoardContent['elements']): Board => ({ title: 'B', content: { elements } });

const keys = (...names: string[]): (() => string) => {
  const queue = [...names];
  return () => queue.shift() ?? 'zzzz';
};

const readBack = (documents: ReadonlyMap<string, DocumentValue>): BoardContent => parseBoardContent(composeBoard(documents).content);

describe('paint documents', () => {
  it('names a paint document by element id and key, the id taken up to the last ~', () => {
    assert.equal(paintPath('a~b', 'k1'), 'paint/a~b~k1');
    assert.deepEqual(paintPlaceOfPath('paint/a~b~k1'), { id: 'a~b', key: 'k1' });
    assert.equal(paintPlaceOfPath('paint/a~B1'), undefined, 'keys are lower-case letters and digits');
    assert.equal(paintPlaceOfPath('paint/nokey'), undefined);
    assert.equal(paintPlaceOfPath('elements/a~k'), undefined);
  });

  it('leaves an element without paint as it is', () => {
    const stored = strokeDoc();
    const split = splitPaint(stored, [], undefined, new Map());
    assert.equal(split.element, stored);
    assert.equal(split.paints.size, 0);
  });

  it('moves a new recipe into a new paint document the element names', () => {
    const split = splitPaint(strokeDoc({ wet: RECIPE }), [], undefined, new Map(), keys('k1'));
    assert.deepEqual(split.element, strokeDoc({ paint: { k1: true } }));
    assert.deepEqual([...split.paints], [['k1', { wet: RECIPE }]]);
    assert.deepEqual(mergePaints(split.element, [...split.paints.values()]), strokeDoc({ paint: { k1: true }, wet: RECIPE }), 'and reads back');
  });

  it('writes each part back where it was', () => {
    const previous = strokeDoc({ wet: OTHER_RECIPE, paint: { k1: true } });
    const inline = splitPaint(strokeDoc({ wet: RECIPE }), ['k1'], previous, new Map([['k1', {}]]), keys('new'));
    assert.deepEqual(inline.element, strokeDoc({ wet: RECIPE, paint: { k1: true } }), 'a recipe written in the element stays there');
    const inDoc = splitPaint(strokeDoc({ wet: RECIPE }), ['k1'], strokeDoc({ paint: { k1: true } }), new Map([['k1', { wet: OTHER_RECIPE }]]), keys('new'));
    assert.deepEqual([inDoc.element, [...inDoc.paints]], [strokeDoc({ paint: { k1: true } }), [['k1', { wet: RECIPE }]]]);
  });

  it('splits entry maps entry by entry and puts new entries in the first paint document', () => {
    const image = { type: 'image', src: '/_blob/0123456789abcdef0123456789abcdef' };
    const previous = { ...image, brushed: { a: 1 }, paint: { k1: true, k2: true } };
    const paints = new Map<string, DocumentValue>([
      ['k1', { brushed: { b: 2 } }],
      ['k2', { brushed: { c: 3 }, brushedOff: true }],
    ]);
    const split = splitPaint({ ...image, brushed: { a: 10, b: 20, c: 30, d: 40 }, brushedOff: true }, ['k1', 'k2'], previous, paints, keys('new'));
    assert.deepEqual(split.element, { ...image, brushed: { a: 10 }, paint: { k1: true, k2: true } });
    assert.deepEqual(Object.fromEntries(split.paints), { k1: { brushed: { b: 20, d: 40 } }, k2: { brushed: { c: 30 }, brushedOff: true } });
    assert.deepEqual(mergePaints({ brushed: { a: 1 } }, [{ brushed: { a: 9, z: 2 } }]), { brushed: { a: 1, z: 2 } }, 'the element\u2019s own entries win');
    assert.deepEqual(mergePaints({ wet: RECIPE }, [{ wet: OTHER_RECIPE }]), { wet: RECIPE });
    assert.deepEqual(mergePaints({}, [{ wet: OTHER_RECIPE, gone: 5 }]), { wet: OTHER_RECIPE }, 'other fields of a paint document stay out');
  });

  it('keeps a stroke\u2019s paint document left empty as {}, and its name', () => {
    const previous = strokeDoc({ paint: { k1: true, k9: true } });
    const split = splitPaint(strokeDoc(), ['k1', 'k9'], previous, new Map([['k1', { wet: { bad: true } }]]), keys('new'));
    assert.deepEqual(split.element, strokeDoc({ paint: { k1: true, k9: true } }));
    assert.deepEqual([...split.paints], [['k1', {}]]);
  });

  it('round-trips a stroke whose paint document is left empty', () => {
    const documents = new Map<string, DocumentValue>([
      ['board/meta', { v: 1, title: 'B', order: ['s1'] }],
      ['elements/s1', strokeDoc({ paint: { k1: true } })],
      ['paint/s1~k1', { wet: { ...RECIPE, count: 0 } }],
    ]);
    const content = readBack(documents);
    const { wet: _wet, ...plain } = brushStroke('s1');
    assert.deepEqual(content.elements, [plain], 'a recipe that is not one is dropped');
    const written = decomposeBoard(board(content.elements), documents, undefined, keys('new'));
    assert.deepEqual(written.get('elements/s1'), strokeDoc({ paint: { k1: true } }));
    assert.deepEqual(written.get('paint/s1~k1'), {});
    assert.deepEqual(readBack(written).elements, content.elements, 'reading it back loses nothing');
    const again = decomposeBoard(board(readBack(written).elements), written, undefined, keys('other'));
    assert.deepEqual(Object.fromEntries(again), Object.fromEntries(written), 'and writing it again changes nothing');
    assert.equal(strayPaintChanges(written, 5_000_000).changes.size, 0, 'a named empty paint document is not tidied away');
    assert.deepEqual(checkBoardDocuments(written), []);
  });

  it('round-trips a board through documents', () => {
    const stroke = brushStroke('s1');
    const documents = decomposeBoard(board([stroke]), undefined, undefined, keys('k1'));
    assert.deepEqual(documents.get('elements/s1'), strokeDoc({ paint: { k1: true } }));
    assert.deepEqual(documents.get('paint/s1~k1'), { wet: RECIPE });
    assert.deepEqual(readBack(documents).elements, [stroke]);
    const again = decomposeBoard(board(readBack(documents).elements), documents, undefined, keys('other'));
    assert.deepEqual([...again.keys()].sort(), [...documents.keys()].sort(), 'writing it again keeps the same documents');
    assert.equal(again.get('paint/s1~k1'), documents.get('paint/s1~k1'));
  });

  it('reads an older board that keeps the recipe in the element, and keeps it there', () => {
    const documents = new Map<string, DocumentValue>([
      ['board/meta', { v: 1, title: 'B', order: ['s1'] }],
      ['elements/s1', strokeDoc({ wet: RECIPE })],
    ]);
    const content = readBack(documents);
    assert.deepEqual(content.elements, [brushStroke('s1')]);
    const written = decomposeBoard(board(content.elements), documents, undefined, keys('k1'));
    assert.deepEqual(written.get('elements/s1'), strokeDoc({ wet: RECIPE }));
    assert.equal([...written.keys()].some((path) => path.startsWith('paint/')), false);
  });

  it('deletes a deleted stroke\u2019s paint documents with it', () => {
    const documents = decomposeBoard(board([brushStroke('s1'), brushStroke('s2', { wet: OTHER_RECIPE })]), undefined, undefined, keys('k1', 'k2'));
    const after = decomposeBoard(board(removeElements(readBack(documents), new Set(['s1'])).elements), documents);
    assert.equal(after.has('elements/s1'), false);
    assert.equal(after.has('paint/s1~k1'), false);
    assert.deepEqual(after.get('paint/s2~k2'), { wet: OTHER_RECIPE });
  });

  it('gives a copy, a paste and an undone delete their own paint documents', () => {
    const documents = decomposeBoard(board([brushStroke('s1')]), undefined, undefined, keys('k1'));
    const content = readBack(documents);
    const duplicated = duplicateSelection(content, new Set(['s1']));
    const copyId = duplicated.newIds[0]!;
    const withCopy = decomposeBoard(board(duplicated.content.elements), documents, undefined, keys('c1'));
    assert.deepEqual(withCopy.get(`elements/${copyId}`)?.paint, { c1: true });
    assert.deepEqual(withCopy.get(`paint/${copyId}~c1`), { wet: RECIPE });
    assert.deepEqual(withCopy.get('paint/s1~k1'), { wet: RECIPE }, 'the copied stroke keeps its own');
    const pasted = pasteElements(content, content.elements, 40, 40);
    const withPaste = decomposeBoard(board(pasted.content.elements), documents, undefined, keys('p1'));
    assert.deepEqual(withPaste.get(`paint/${pasted.newIds[0]!}~p1`), { wet: RECIPE });
    const deleted = decomposeBoard(board([]), documents);
    const restored = decomposeBoard(board(content.elements), deleted, undefined, keys('u1'));
    assert.deepEqual([restored.get('elements/s1')?.paint, restored.get('paint/s1~u1')], [{ u1: true }, { wet: RECIPE }]);
    assert.equal(restored.has('paint/s1~k1'), false);
  });

  it('leaves paint documents no element names as they are, and writes a picture\u2019s paint back as the board reads it', () => {
    const stray: DocumentValue = { wet: RECIPE };
    const picturePaint: DocumentValue = { brushed: { a: { tool: 'x' } } };
    const previous = new Map<string, DocumentValue>([
      ['board/meta', { v: 1, title: 'B', order: ['i1'] }],
      ['elements/i1', { type: 'image', x: 0, y: 0, w: 10, h: 10, src: '/_blob/0123456789abcdef0123456789abcdef', paint: { p1: true } }],
      ['paint/i1~p1', picturePaint],
      ['paint/gone~k1', stray],
    ]);
    const written = decomposeBoard(board(readBack(previous).elements), previous);
    assert.equal(written.get('paint/gone~k1'), stray);
    assert.deepEqual(written.get('paint/i1~p1'), { brushed: {} }, 'a picture that is no drawing keeps no strokes');
    assert.deepEqual(written.get('elements/i1')?.paint, { p1: true });
    assert.deepEqual(composeElementPaint('i1', previous.get('elements/i1')!, previous).brushed, picturePaint.brushed);
  });

  it('splits against the documents as they are now', () => {
    const now = new Map<string, DocumentValue>([
      ['elements/s1', strokeDoc({ paint: { k1: true } })],
      ['paint/s1~k1', { wet: OTHER_RECIPE }],
    ]);
    const split = splitElementPaint('s1', strokeDoc({ wet: RECIPE }), now, keys('new'));
    assert.deepEqual(Object.fromEntries(split.paints), { k1: { wet: RECIPE } });
  });

  it('tidies paint documents no element names: marked gone, then deleted once gone long enough', () => {
    const now = 5_000_000;
    assert.equal(strayPaintUpkeep({ wet: RECIPE }, true, now), undefined);
    assert.deepEqual(strayPaintUpkeep({ wet: RECIPE, gone: 1 }, true, now), { gone: null }, 'named again: no longer gone');
    assert.deepEqual(strayPaintUpkeep({ wet: RECIPE }, false, now), { gone: now });
    assert.deepEqual(strayPaintUpkeep({ gone: 'soon' }, false, now), { gone: now });
    assert.deepEqual(strayPaintUpkeep({ gone: now + STRAY_PAINT_TTL_MS + 1 }, false, now), { gone: now }, 'a mark in the future is set again');
    assert.equal(strayPaintUpkeep({ gone: now - STRAY_PAINT_TTL_MS }, false, now), undefined);
    assert.equal(strayPaintUpkeep({ gone: now - STRAY_PAINT_TTL_MS - 1 }, false, now), null);
    const { changes, strays } = strayPaintChanges(
      new Map<string, DocumentValue>([
        ['elements/s1', strokeDoc({ paint: { k1: true } })],
        ['paint/s1~k1', { wet: RECIPE }],
        ['paint/s2~k1', { wet: RECIPE }],
      ]),
      now,
    );
    assert.deepEqual([[...changes], strays], [[['paint/s2~k1', { gone: now }]], true]);
  });
});

/* ------------------------------------------------------------------ live */

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

class ManualTimers implements SyncTimers {
  time = 1_000_000;
  private nextId = 1;
  private queue = new Map<number, { at: number; callback: () => void }>();
  setTimeout = (callback: () => void, ms: number): number => {
    const id = this.nextId++;
    this.queue.set(id, { at: this.time + Math.max(0, ms), callback });
    return id;
  };
  clearTimeout = (handle: unknown): void => {
    this.queue.delete(handle as number);
  };
  now = (): number => this.time;
  random = (): number => 0;
  async advance(ms: number): Promise<void> {
    const target = this.time + ms;
    await settle();
    for (;;) {
      const due = [...this.queue].filter(([, item]) => item.at <= target).sort((a, b) => a[1].at - b[1].at)[0];
      if (due === undefined) break;
      this.queue.delete(due[0]);
      this.time = Math.max(this.time, due[1].at);
      due[1].callback();
      await settle();
    }
    this.time = target;
    await settle();
  }
}

class MemoryStore implements SyncTransport {
  docs = new Map<string, Record<string, unknown>>();
  constructor(docs: Record<string, Record<string, unknown>>) {
    for (const [path, data] of Object.entries(docs)) this.docs.set(path, structuredClone(data));
  }
  async get(path: string): Promise<Record<string, unknown> | null> {
    return structuredClone(this.docs.get(path) ?? null);
  }
  async list(collection: string): Promise<SyncDocument[]> {
    return [...this.docs].filter(([path]) => collectionOfPath(path) === collection).map(([path, data]) => ({ path, data: structuredClone(data) }));
  }
  async write(writes: SyncWrite[]): Promise<void> {
    for (const write of writes) {
      if (write.op === 'delete') this.docs.delete(write.path);
      else if (write.op === 'set') this.docs.set(write.path, structuredClone(write.data));
      else this.docs.set(write.path, applyJsonMergePatch(this.docs.get(write.path), write.patch));
    }
  }
  onChange(_listener: (event: SyncChangeEvent) => void): () => void {
    return () => {};
  }
}

describe('paint documents in a live board', () => {
  const seed = (): Record<string, Record<string, unknown>> => ({
    'board/meta': { v: 1, title: 'B', order: ['s1', 'n1'] },
    'board/inks': { colors: {} },
    'elements/s1': strokeDoc({ paint: { k1: true } }),
    'paint/s1~k1': { wet: RECIPE },
    'elements/n1': { type: 'note', x: 300, y: 0, w: 180, h: 180, color: 'yellow', text: 'a', tilt: 0 },
    'paint/lost~k1': { wet: OTHER_RECIPE },
  });

  it('reads a stroke\u2019s recipe from its paint document and keeps both through other edits', async () => {
    const store = new MemoryStore(seed());
    const timers = new ManualTimers();
    const doc = createLiveBoardDocument({ transport: store, timers });
    await timers.advance(0);
    const stroke = doc.content().elements.find((element) => element.id === 's1');
    assert.deepEqual(stroke?.type === 'stroke' ? stroke.wet : undefined, RECIPE);
    doc.updateContent((content) => ({ ...content, elements: content.elements.map((element) => (element.type === 'note' ? { ...element, text: 'b' } : element)) }));
    await doc.flush();
    assert.deepEqual(store.docs.get('paint/s1~k1'), { wet: RECIPE });
    assert.deepEqual(store.docs.get('elements/s1'), strokeDoc({ paint: { k1: true } }));
    assert.equal(store.docs.get('paint/lost~k1')?.wet !== undefined, true, 'an edit does not delete a paint document no element names');
    doc.dispose();
  });

  it('marks a paint document no element names gone, and deletes it once gone long enough', async () => {
    const store = new MemoryStore(seed());
    const timers = new ManualTimers();
    const doc = createLiveBoardDocument({ transport: store, timers });
    await timers.advance(0);
    await timers.advance(4000);
    assert.equal(typeof store.docs.get('paint/lost~k1')?.gone, 'number');
    assert.equal(store.docs.get('paint/s1~k1')?.gone, undefined, 'a named one is left alone');
    await timers.advance(STRAY_PAINT_TTL_MS + 5000);
    assert.equal(store.docs.has('paint/lost~k1'), false);
    assert.deepEqual(store.docs.get('paint/s1~k1'), { wet: RECIPE });
    doc.dispose();
  });

  it('deletes a stroke\u2019s paint documents when the stroke is deleted', async () => {
    const store = new MemoryStore(seed());
    const timers = new ManualTimers();
    const doc = createLiveBoardDocument({ transport: store, timers });
    await timers.advance(0);
    doc.updateContent((content) => removeElements(content, new Set(['s1'])));
    await doc.flush();
    assert.equal(store.docs.has('elements/s1'), false);
    assert.equal(store.docs.has('paint/s1~k1'), false);
    doc.dispose();
  });
});
