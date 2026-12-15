import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fittedBoard, inspectBoard, focusedFit, storedFit, storeFit } from '../src/lib/focused-fit.ts';

function memoryStorage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    clear: () => items.clear(),
    getItem: (key) => items.get(key) ?? null,
    key: (index) => [...items.keys()][index] ?? null,
    removeItem: (key) => void items.delete(key),
    setItem: (key, value) => void items.set(key, String(value)),
  };
}

describe('Fill / Fit in the focused view', () => {
  it('opens as the artboard’s expand says until a choice is made', () => {
    assert.equal(focusedFit(null, undefined), true);
    assert.equal(focusedFit(null, 'fill'), false);
  });

  it('opens every artboard in the kept choice', () => {
    assert.equal(focusedFit(false, undefined), false);
    assert.equal(focusedFit(true, 'fill'), true);
  });

  it('keeps the choice for later visits', () => {
    const storage = memoryStorage();
    assert.equal(storedFit(() => storage), null);
    storeFit(false, () => storage);
    assert.equal(storedFit(() => storage), false);
    storeFit(true, () => storage);
    assert.equal(storedFit(() => storage), true);
  });

  it('falls back to expand when storage is missing, throws or holds something else', () => {
    assert.equal(storedFit(() => undefined), null);
    const throwing = {
      getItem() {
        throw new Error('denied');
      },
      setItem() {
        throw new Error('denied');
      },
    } as unknown as Storage;
    assert.equal(storedFit(() => throwing), null);
    assert.doesNotThrow(() => storeFit(true, () => throwing));
    const storage = memoryStorage();
    storage.setItem('mc-focused/fit', 'yes');
    assert.equal(storedFit(() => storage), null);
  });
});

describe('Inspecting an artboard in Fit', () => {
  const board = { width: 1600, height: 1000 };
  const viewport = { width: 1000, height: 596 };
  const fit = { x: 100, y: 48, zoom: 0.5 };

  it('centers the whole board again when zooming out to Fit or trying to pan at Fit', () => {
    assert.deepEqual(fittedBoard(board, viewport, 0.01), fit);
    for (const zoom of [0.5, 0.25]) assert.deepEqual(inspectBoard(board, viewport, fit, { zoom, x: -200, y: 60 }), fit);
  });

  it('shows the whole of a tall board even on a short landscape screen', () => {
    const fit = fittedBoard({ width: 390, height: 8000 }, { width: 720, height: 320 }, 0.01);
    assert.equal(fit.y, 48);
    assert.equal(fit.zoom * 8000, 224);
  });

  it('keeps the requested anchor until the board would go out of reach', () => {
    const zoomed = { zoom: 1, x: -375, y: -40 };
    assert.deepEqual(inspectBoard(board, viewport, fit, zoomed), zoomed);
    assert.deepEqual(inspectBoard(board, viewport, fit, { zoom: 1, x: -3000, y: 3000 }), { zoom: 1, x: -1552, y: 548 });
  });

  it('never enlarges a small board to fit and keeps even a narrow board reachable', () => {
    const small = { width: 20, height: 15 };
    const home = fittedBoard(small, viewport, 0.01);
    assert.equal(home.zoom, 1);
    assert.deepEqual(inspectBoard(small, viewport, home, { zoom: 2, x: -300, y: 800 }), { zoom: 2, x: 0, y: 566 });
  });
});
