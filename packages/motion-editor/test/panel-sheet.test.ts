import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SHEET_LEAST_PX, keyboardCover, sheetHeight } from '../src/panels/sheet.ts';

test('the keyboard covers what the visual viewport leaves at the foot of the window', () => {
  assert.equal(keyboardCover(null, 800), 0);
  assert.equal(keyboardCover({ height: 800, offsetTop: 0 }, 800), 0);
  assert.equal(keyboardCover({ height: 460, offsetTop: 0 }, 800), 340);
  assert.equal(keyboardCover({ height: 460, offsetTop: 40 }, 800), 300);
});

test('the sheet stays between its least height and most of the room', () => {
  assert.equal(sheetHeight(50, 800), SHEET_LEAST_PX);
  assert.equal(sheetHeight(400, 800), 400);
  assert.equal(sheetHeight(2000, 800), 720);
  assert.equal(sheetHeight(50, 100), 90);
});

test('a lifted box moves up just clear of the keyboard and keeps a least height', async () => {
  const { liftBy, liftRoom, LIFT_LEAST_PX } = await import('../src/panels/keyboard-lift.ts');
  assert.equal(liftBy(500, 0, 600), 0);
  assert.equal(liftBy(700, 0, 600), 100);
  assert.equal(liftBy(600, 100, 600), 100);
  assert.equal(liftRoom(600, 100), 500);
  assert.equal(liftRoom(150, 100), LIFT_LEAST_PX);
});

test('with the focus in it over a keyboard, the sheet keeps to a share of the room left', async () => {
  const { clearedSheetHeight, SHEET_CLEARED_LEAST_PX } = await import('../src/panels/sheet.ts');
  assert.equal(clearedSheetHeight(400, 1000), 400);
  assert.equal(clearedSheetHeight(700, 1000), 550);
  assert.equal(clearedSheetHeight(400, 300), SHEET_CLEARED_LEAST_PX);
  assert.equal(clearedSheetHeight(400, 150), 150);
});

test('a key opening of the panel gives up its focus once the person goes on', async () => {
  const { movesOn } = await import('../src/panels/key-focus.ts');
  const view = {};
  assert.equal(movesOn({ type: 'keydown', target: null, key: 'a' }, view), true);
  assert.equal(movesOn({ type: 'keydown', target: null, key: 'Shift' }, view), false);
  assert.equal(movesOn({ type: 'keydown', target: null, key: 'a', repeat: true }, view), false);
  assert.equal(movesOn({ type: 'pointerdown', target: null }, view), true);
  assert.equal(movesOn({ type: 'wheel', target: null }, view), true);
  assert.equal(movesOn({ type: 'blur', target: null }, view), false);
  assert.equal(movesOn({ type: 'blur', target: view }, view), true);
});

test('the panel gives way to the comments list, but not as a sheet', async () => {
  const { panelYields } = await import('../src/panels/comments-yield.ts');
  assert.equal(panelYields(true, true, false), true);
  assert.equal(panelYields(true, true, true), false);
  assert.equal(panelYields(true, false, false), false);
  assert.equal(panelYields(false, true, false), false);
});
