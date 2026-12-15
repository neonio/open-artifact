/**
 * Files dropped and stored: where files dropped together land, replacing a
 * picture by dropping on it with the key held, storing a shrunk video again
 * after a miss, and ⌘Z in a text taking back a picture that just landed.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ImageElement } from '@openartifactsai/whiteboard-core';
import { DROP_ROW_GAP, firstDropSpot, nextInRow } from '../src/lib/drop-rows.ts';
import { afterBoardHistory, boardTakesKey, LANDED_UNDO_START } from '../src/lib/landed-undo.ts';
import { dragOffersReplacement, droppedReplacement, matrixTurn, placeReplaceHint, replaceHintText, takesDroppedReplacement, turnedBox, type ReplaceSpot } from '../src/lib/replace-drop.ts';
import { storeAskingAgain, type StoreTry } from '../src/lib/upload-retry.ts';
import type { UploadMiss } from '../src/lib/media.ts';

describe('files dropped together', () => {
  it('lands the first at the drop, moved into the band between the bars when it fits', () => {
    const band = { top: 0, bottom: 600 };
    assert.deepEqual(firstDropSpot({ x: 50, y: 20 }, { w: 100, h: 100 }, band), { x: 50, y: 50 });
    assert.deepEqual(firstDropSpot({ x: 50, y: 590 }, { w: 100, h: 100 }, band), { x: 50, y: 550 });
    assert.deepEqual(firstDropSpot({ x: 50, y: 300 }, { w: 100, h: 100 }, band), { x: 50, y: 300 });
    assert.deepEqual(firstDropSpot({ x: 50, y: 20 }, { w: 100, h: 900 }, band), { x: 50, y: 20 });
  });

  it('puts the rest in a row, and a new row under all of them past the right edge', () => {
    assert.equal(nextInRow([], { w: 10, h: 10 }, 1000), undefined);
    const first = { x: 0, y: 0, w: 100, h: 80 };
    assert.deepEqual(nextInRow([first], { w: 100, h: 50 }, 1000), { x: 100 + DROP_ROW_GAP + 50, y: 25 });
    const second = { x: 124, y: 0, w: 100, h: 120 };
    assert.deepEqual(nextInRow([first, second], { w: 100, h: 50 }, 300), { x: 50, y: 120 + DROP_ROW_GAP + 25 });
  });
});

describe('replacing a picture by dropping on it', () => {
  const image: ImageElement = { type: 'image', id: 'i1', x: 0, y: 0, w: 100, h: 100, src: '/_blob/a' };
  const png = new File([new Uint8Array(1)], 'a.png', { type: 'image/png' });
  const mov = new File([new Uint8Array(1)], 'a.mp4', { type: 'video/mp4' });

  it('takes a file on a chosen picture only', () => {
    assert.ok(takesDroppedReplacement(image));
    assert.ok(!takesDroppedReplacement({ ...image, sketch: '<p></p>' }));
    assert.ok(!takesDroppedReplacement({ ...image, src: 'data:image/svg+xml;base64,PHN2Zy8+' }));
    assert.ok(!takesDroppedReplacement({ ...image, locked: true }));
  });

  it('offers it while one file of the kind is dragged', () => {
    assert.ok(dragOffersReplacement([{ kind: 'file', type: 'image/png' }], false));
    assert.ok(dragOffersReplacement([{ kind: 'file', type: '' }, { kind: 'string', type: 'text/uri-list' }], false));
    assert.ok(!dragOffersReplacement([{ kind: 'file', type: 'image/png' }, { kind: 'file', type: 'image/png' }], false));
    assert.ok(!dragOffersReplacement([{ kind: 'file', type: 'image/png' }], true));
    assert.ok(dragOffersReplacement([{ kind: 'file', type: 'video/mp4' }], true));
  });

  it('replaces with the file only when the key is held', () => {
    assert.equal(droppedReplacement([png], true, false), png);
    assert.equal(droppedReplacement([png], false, false), undefined);
    assert.equal(droppedReplacement([png, png], true, false), undefined);
    assert.equal(droppedReplacement([mov], true, false), undefined);
    assert.equal(droppedReplacement([mov], true, true), mov);
    const heic = new File([new Uint8Array(1)], 'IMG.HEIC');
    assert.equal(droppedReplacement([heic], true, false), heic);
  });

  it('names the key as the platform does', () => {
    assert.equal(replaceHintText(true), 'Hold \u2325 to replace');
    assert.equal(replaceHintText(false), 'Hold Alt to replace');
  });

  it('puts the hint near the top of a roomy picture and under a small one', () => {
    const view = { left: 0, top: 0, right: 1000, bottom: 800 };
    const spot: ReplaceSpot = { x: 300, y: 300, w: 400, h: 400, deg: 0, outer: { left: 100, top: 100, right: 500, bottom: 500 }, view, held: false };
    assert.deepEqual(placeReplaceHint(spot).hint, { left: 300, top: 120 });
    const small = { ...spot, outer: { left: 100, top: 100, right: 200, bottom: 140 } };
    assert.deepEqual(placeReplaceHint(small).hint, { left: 150, top: 155 });
    assert.deepEqual(placeReplaceHint({ ...spot, outer: { left: -50, top: -20, right: 500, bottom: 500 } }).ring, { left: 2, top: 2, width: 498, height: 498 });
    assert.equal(placeReplaceHint({ ...spot, deg: 30 }).ring.rotate, 30);
  });

  it('reads how far a picture is turned', () => {
    assert.equal(Math.round(matrixTurn('matrix(0, 1, -1, 0, 0, 0)')), 90);
    assert.equal(matrixTurn('none'), 0);
    assert.equal(matrixTurn('matrix(-1, 0, 0, 1, 0, 0)'), 0);
    const turned = turnedBox({ left: 0, top: 0, width: 100, height: 200 }, { w: 200, h: 100 }, 90);
    assert.deepEqual({ ...turned, w: Math.round(turned.w), h: Math.round(turned.h) }, { x: 50, y: 100, w: 200, h: 100, deg: 90 });
  });
});

describe('storing a shrunk video again', () => {
  /** Hooks whose tries answer in turn, and what happened. */
  function hooks(tries: Array<StoreTry<string>>, answers: boolean[]) {
    const log: string[] = [];
    return {
      log,
      store: async () => tries.shift() ?? { missed: 'failed' as UploadMiss },
      cancelled: () => false,
      rest: () => void log.push('rest'),
      resume: () => (log.push('resume'), true),
      ask: async (missed: UploadMiss) => (log.push(`ask ${missed}`), answers.shift() ?? false),
    };
  }

  it('asks after a miss that may pass, and stores again when told to', async () => {
    const h = hooks([{ missed: 'failed' }, { stored: '/_blob/v' }], [true]);
    assert.deepEqual(await storeAskingAgain(h), { kind: 'stored', value: '/_blob/v' });
    assert.deepEqual(h.log, ['rest', 'ask failed', 'resume']);
  });

  it('lets it go when the question is closed', async () => {
    const h = hooks([{ missed: 'failed' }], [false]);
    assert.deepEqual(await storeAskingAgain(h), { kind: 'dropped' });
  });

  it('only says why after a refusal that lasts', async () => {
    const h = hooks([{ missed: 'file_refused' }], []);
    assert.deepEqual(await storeAskingAgain(h), { kind: 'refused', miss: 'file_refused' });
    assert.deepEqual(h.log, []);
  });

  it('drops a video cancelled meanwhile', async () => {
    const h = { ...hooks([{ stored: 'x' }], []), cancelled: () => true };
    assert.deepEqual(await storeAskingAgain(h), { kind: 'dropped' });
  });
});

describe('a picture landing while a text is typed in', () => {
  it('lets Cmd+Z take it back and Shift+Cmd+Z bring it again, until something else happens', () => {
    let state = LANDED_UNDO_START;
    assert.ok(boardTakesKey(state, 'undo'));
    assert.ok(!boardTakesKey(state, 'redo'));
    state = afterBoardHistory(state, true, false);
    assert.ok(boardTakesKey(state, 'redo'));
    assert.ok(!boardTakesKey(state, 'undo'));
    state = afterBoardHistory(state, false, true);
    assert.ok(boardTakesKey(state, 'undo'));
    state = afterBoardHistory(state, true, false);
    state = afterBoardHistory(state, false, false);
    assert.ok(state.over);
    assert.ok(!boardTakesKey(state, 'undo') && !boardTakesKey(state, 'redo'));
  });

  it('gives the text its keys once the board changes on top', () => {
    const state = afterBoardHistory(LANDED_UNDO_START, false, false);
    assert.ok(!boardTakesKey(state, 'undo'));
  });
});
