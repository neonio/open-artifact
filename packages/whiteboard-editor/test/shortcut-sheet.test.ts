/**
 * The keyboard shortcuts sheet: its groups for an editable and a view-only
 * board, single keys left out while they are off, and every key it shows
 * answered by the board's own key readers in the same state.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { HelpChord } from '@openartifactsai/editor-kit';
import { BLOCK_TEXT_PROFILE } from '@openartifactsai/whiteboard-core';
import { keyChord } from '../src/elements/edit.ts';
import { markShortcutOf } from '../src/elements/mark-across.ts';
import { isFindShortcut } from '../src/find/find-text.ts';
import { regionKeyStep } from '../src/lib/regions.ts';
import { boardHelpGroups, isHelpPress, shownGroups, type SheetOffer } from '../src/lib/shortcut-sheet.ts';
import { textSizeKeyStep } from '../src/lib/text-size-step.ts';
import { alignShortcutOf, layerOrderShortcutOf, toolShortcutOf } from '../src/lib/tools.ts';
import { isZoomToolKey } from '../src/lib/zoom-tool.ts';
import { resizeKeyStep } from '../src/selection/key-shape.ts';
import {
  groupingKeyCommand,
  isCommentModeShortcut,
  isContextMenuKey,
  isCopyLinkShortcut,
  isDuplicateShortcut,
  isLockShortcut,
  isSelectAllShortcut,
  isSelectionLinkShortcut,
  listKeyOf,
  nudgeOffset,
  pageStepKey,
  rotationKeyStep,
  undoKeyCommand,
  zoomKeyCommand,
  type KeyPress,
} from '../src/services/keyboard.ts';

const offer = (overrides: Partial<SheetOffer> = {}): SheetOffer => ({ editable: true, comments: true, singleKeys: true, browserZooms: false, apple: true, ...overrides });

const SHIFTED: Readonly<Record<string, string>> = { '0': ')', '1': '!', '2': '@', '7': '&', '8': '*', '.': '>', ',': '<', '[': '{', ']': '}' };
const CODES: Readonly<Record<string, string>> = { '/': 'Slash', '.': 'Period', ',': 'Comma', '[': 'BracketLeft', ']': 'BracketRight', '+': 'Equal', '-': 'Minus' };

/** The keydown a chord makes on a US layout. */
function pressOf(chord: HelpChord, apple: boolean): KeyPress {
  const one = [...chord.key].length === 1;
  const letter = one && /[a-z]/i.test(chord.key);
  const key = chord.key === 'Space' ? ' ' : letter ? (chord.shift ? chord.key.toUpperCase() : chord.key.toLowerCase()) : chord.shift ? (SHIFTED[chord.key] ?? chord.key) : chord.key;
  const code = letter ? `Key${chord.key.toUpperCase()}` : /^\d$/.test(chord.key) ? `Digit${chord.key}` : (CODES[chord.key] ?? chord.key);
  const mod = chord.mod === true;
  return { key, code, metaKey: apple && mod, ctrlKey: (!apple && mod) || chord.ctrl === true, altKey: chord.alt === true, shiftKey: chord.shift === true };
}

/** Whether the board takes the press for the row, in this state. */
function answers(label: string, group: string, press: KeyPress, state: SheetOffer): boolean {
  const { singleKeys: keysOn, apple } = state;
  const plain = !press.metaKey && !press.ctrlKey && !press.altKey && !press.shiftKey;
  const layer = layerOrderShortcutOf(press, keysOn, apple);
  const zoom = zoomKeyCommand(press, keysOn, state.browserZooms);
  const typed = BLOCK_TEXT_PROFILE.keys?.[keyChord(press, apple)];
  if (group === 'Tools') return toolShortcutOf(press, { enabled: keysOn, readOnly: !state.editable })?.label === label;
  if (group === 'While typing') {
    if (label === 'Link') return press.metaKey !== press.ctrlKey && !press.shiftKey && press.key === 'k';
    return typed === { 'New line in a sticky note, shape, or text': 'line', Indent: 'indent', 'Add the next sticky note, shape, or text': 'next', 'Finish typing': 'end' }[label];
  }
  switch (label) {
    case 'Undo':
      return undoKeyCommand(press) === 'undo';
    case 'Redo':
      return undoKeyCommand(press) === 'redo';
    case 'Cut':
    case 'Copy':
    case 'Paste':
      return (press.metaKey || press.ctrlKey) && !press.altKey && !press.shiftKey && press.key === { Cut: 'x', Copy: 'c', Paste: 'v' }[label];
    case 'Delete':
      return plain && press.key === 'Backspace';
    case 'Select all':
      return isSelectAllShortcut(press);
    case 'Find':
      return isFindShortcut(press, apple);
    case 'Comment':
      return isCommentModeShortcut(press, keysOn);
    case 'Copy link':
      return isCopyLinkShortcut(press, apple);
    case 'Go to the next part of the page':
      return regionKeyStep({ ...press, isComposing: false, keyCode: 0 }) === 1;
    case 'Go to the previous part of the page':
      return regionKeyStep({ ...press, isComposing: false, keyCode: 0 }) === -1;
    case 'Keyboard shortcuts':
      return isHelpPress(press, apple);
    case 'Open the right-click menu':
      return isContextMenuKey(press);
    case 'Leave the item and clear the selection':
    case 'Edit or open what is selected':
      return plain && press.key === (label.startsWith('Leave') ? 'Escape' : 'Enter');
    case 'Bold':
    case 'Italic':
    case 'Underline':
    case 'Strikethrough':
      return markShortcutOf(press) === { Bold: 'bold', Italic: 'italic', Underline: 'underline', Strikethrough: 'strike' }[label];
    case 'Link':
      return isSelectionLinkShortcut(press);
    case 'Bulleted list':
      return listKeyOf(press) === 'ul';
    case 'Numbered list':
      return listKeyOf(press) === 'ol';
    case 'Bigger text':
      return textSizeKeyStep(press, apple) === 1;
    case 'Smaller text':
      return textSizeKeyStep(press, apple) === -1;
    case 'Duplicate':
      return isDuplicateShortcut(press);
    case 'Group':
      return groupingKeyCommand(press) === 'group';
    case 'Ungroup':
      return groupingKeyCommand(press) === 'ungroup';
    case 'Lock or unlock':
      return isLockShortcut(press);
    case 'Bring to front':
      return layer === 'front';
    case 'Send to back':
      return layer === 'back';
    case 'Bring forward':
      return layer === 'forward';
    case 'Send backward':
      return layer === 'backward';
    case 'Move a little':
      return nudgeOffset(press)?.dx === 1;
    case 'Move more':
      return nudgeOffset(press)?.dx === 10;
    case 'Resize':
      return resizeKeyStep(press)?.dw === 1;
    case 'Rotate':
      return rotationKeyStep(press) === 15;
    case 'Zoom in':
      return zoom === 'in';
    case 'Zoom out':
      return zoom === 'out';
    case 'Fit the board':
      return zoom === 'board';
    case 'Zoom to selection':
      return zoom === 'selection';
    case 'Zoom to 100%':
      return zoom === 'actual';
    case 'Hold, then click or drag to zoom':
      return isZoomToolKey(press, keysOn);
    case 'Hold to move the view':
      return plain && press.key === ' ';
    case 'Next page':
      return pageStepKey(press) === 1;
    case 'Previous page':
      return pageStepKey(press) === -1;
    default: {
      const edge = alignShortcutOf(press);
      return edge !== undefined && label === `Align ${{ left: 'left', hcenter: 'horizontal centers', right: 'right', top: 'top', vcenter: 'vertical centers', bottom: 'bottom' }[edge]}`;
    }
  }
}

describe('keyboard shortcuts sheet', () => {
  it('lists the groups in order, Text with Underline and Strikethrough', () => {
    const groups = shownGroups(offer());
    assert.deepEqual(
      groups.map((group) => group.title),
      ['General', 'Tools', 'Text', 'While typing', 'Objects', 'View'],
    );
    const text = groups.find((group) => group.title === 'Text')!.rows;
    assert.deepEqual(text.find((each) => each.label === 'Underline')?.keys, ['\u2318U']);
    assert.deepEqual(text.find((each) => each.label === 'Strikethrough')?.keys, ['\u21e7\u2318X']);
    const view = groups.find((group) => group.title === 'View')!.rows;
    assert.deepEqual(view.find((each) => each.label === 'Next page')?.keys, ['Page Down']);
    assert.deepEqual(view.find((each) => each.label === 'Previous page')?.keys, ['Page Up']);
    assert.deepEqual(view.find((each) => each.label === 'Center view here'), { label: 'Center view here', where: 'Right-click', keys: [] });
  });

  it('lists the tools as the board names them, Rectangle on R and the arrow on L', () => {
    const tools = shownGroups(offer()).find((group) => group.title === 'Tools')!.rows;
    assert.deepEqual(tools.find((each) => each.label === 'Rectangle')?.keys, ['R']);
    assert.deepEqual(tools.find((each) => each.label === 'Arrow')?.keys, ['L', '\u21e7L', 'X']);
    assert.deepEqual(tools.find((each) => each.label === 'Table')?.keys, ['\u21e7T']);
    assert.deepEqual(tools.find((each) => each.label === 'Pen')?.keys, ['P', 'M', '\u21e7P']);
    assert.deepEqual(tools.find((each) => each.label === 'Eraser')?.keys, ['W']);
  });

  it('leaves single keys out while they are off, and the Comment row shows the key that works then', () => {
    const groups = shownGroups(offer({ singleKeys: false }));
    assert.equal(groups.some((group) => group.title === 'Tools'), false);
    const rows = groups.flatMap((group) => group.rows);
    assert.deepEqual(rows.find((each) => each.label === 'Comment')?.keys, ['\u2325\u2318M']);
    assert.deepEqual(rows.find((each) => each.label === 'Zoom to 100%')?.keys, ['\u23180']);
    assert.deepEqual(rows.find((each) => each.label === 'Bring to front')?.keys, ['\u2325\u2318]']);
    assert.equal(rows.some((each) => each.label === 'Fit the board' || each.label === 'Hold, then click or drag to zoom'), false);
    assert.deepEqual(rows.find((each) => each.label === 'Hold to move the view')?.keys, ['Space']);
    assert.deepEqual(shownGroups(offer()).flatMap((group) => group.rows).find((each) => each.label === 'Comment')?.keys, ['C']);
  });

  it('lists what a view-only board still answers', () => {
    const groups = shownGroups(offer({ editable: false }));
    assert.deepEqual(
      groups.map((group) => group.title),
      ['General', 'Tools', 'View'],
    );
    assert.deepEqual(
      groups[1]!.rows.map((each) => each.label),
      ['Select', 'Hand'],
    );
    assert.equal(groups[0]!.rows.some((each) => each.label === 'Undo' || each.label === 'Paste'), false);
  });

  it('leaves the board zoom keys out while the browser zooms the page', () => {
    const rows = shownGroups(offer({ browserZooms: true })).flatMap((group) => group.rows);
    assert.equal(rows.some((each) => each.label === 'Zoom in' || each.label === 'Zoom out'), false);
    assert.deepEqual(rows.find((each) => each.label === 'Zoom to 100%')?.keys, ['\u21e70']);
  });

  it('writes the keys for other platforms with Ctrl', () => {
    const rows = shownGroups(offer({ apple: false })).flatMap((group) => group.rows);
    assert.deepEqual(rows.find((each) => each.label === 'Keyboard shortcuts')?.keys, ['Ctrl+/']);
    assert.deepEqual(rows.find((each) => each.label === 'Bring to front')?.keys, [']', 'Ctrl+Shift+]']);
  });

  it('shows only keys the board answers, with single keys on and off, editable or not, on each platform', () => {
    for (const editable of [true, false])
      for (const singleKeys of [true, false])
        for (const apple of [true, false])
          for (const browserZooms of [false, true]) {
            const state = offer({ editable, singleKeys, apple, browserZooms });
            for (const group of boardHelpGroups(state))
              for (const row of group.rows)
                for (const chord of row.keys) {
                  const shown = singleKeys || !(!chord.mod && !chord.ctrl && !chord.alt && [...chord.key].length === 1);
                  if (!shown) continue;
                  assert.ok(answers(row.label, group.name, pressOf(chord, apple), state), `${group.name} / ${row.label} / ${JSON.stringify(chord)} (${JSON.stringify({ editable, singleKeys, apple, browserZooms })})`);
                }
          }
  });
});

describe('the help key', () => {
  const press = (overrides: Partial<KeyPress>): KeyPress => ({ key: '/', code: 'Slash', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, ...overrides });

  it('is \u2318/ on Apple and Ctrl+/ elsewhere, never with \u2325', () => {
    assert.equal(isHelpPress(press({}), true), true);
    assert.equal(isHelpPress(press({ metaKey: false, ctrlKey: true }), false), true);
    assert.equal(isHelpPress(press({ metaKey: false, ctrlKey: true }), true), false);
    assert.equal(isHelpPress(press({ altKey: true }), true), false);
    assert.equal(isHelpPress(press({ metaKey: false }), true), false);
  });

  it('takes \u21e7 where the layout types / with it, but not on the list and layer keys', () => {
    assert.equal(isHelpPress(press({ shiftKey: true, code: 'Slash' }), true), false);
    assert.equal(isHelpPress(press({ shiftKey: true, code: 'Period' }), true), true);
    assert.equal(isHelpPress(press({ shiftKey: true, code: 'Digit7' }), true), false);
    assert.equal(isHelpPress(press({ shiftKey: true, code: 'BracketLeft' }), true), false);
  });
});
