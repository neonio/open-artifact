import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { DEFAULT_STICKER_SIZE, TEXT_SIZE_STYLES, type BoardElement, type ImageElement, type ShapeElement } from '@openartifactsai/whiteboard-core';
import { SHAPE_MENU_KINDS, TOOL_SHORTCUTS, gridStep, shownShapeKind } from '../src/lib/tools.ts';
import { DEFAULT_PEN_PREFS, penPrefsText, readPenPrefs, withOwnInk } from '../src/lib/pen-prefs.ts';
import { DEFAULT_INK_LABEL, inkSwatches } from '../src/lib/color-rows.ts';
import { arrowInkOptions, removedInkMessage } from '../src/lib/draw-tray.ts';
import { textSizeName, textStyleChip, textStyleChipText } from '../src/lib/text-style-chip.ts';
import { PICTURE_COPY_SIZE, boardPictures, pictureCopyAt, pictureCopySize } from '../src/lib/sticker-pictures.ts';
import { describeElementKind } from '../src/elements/describe.ts';
import { textSizeMessage } from '../src/services/announce.ts';
import { newArrowWeight, useTool } from '../src/state/tool.ts';
import { draggedToolOf } from '../src/tools/toolbar-drag.ts';

describe('shape choices', () => {
  it('offers the rectangle first and no rounded rectangle', () => {
    assert.equal(SHAPE_MENU_KINDS[0], 'rect');
    assert.ok(!SHAPE_MENU_KINDS.includes('rounded'));
  });

  it('shows a rounded rectangle as a rectangle', () => {
    assert.equal(shownShapeKind('rounded'), 'rect');
    assert.equal(shownShapeKind('ellipse'), 'ellipse');
    const rounded: ShapeElement = { id: 's1', type: 'shape', kind: 'rounded', x: 0, y: 0, w: 100, h: 60, color: 'white', text: '' };
    assert.equal(describeElementKind(rounded), describeElementKind({ ...rounded, kind: 'rect' }));
  });

  it('places a rectangle with R', () => {
    const r = TOOL_SHORTCUTS.find((shortcut) => shortcut.key === 'R');
    assert.equal(r?.tool, 'shape');
    assert.equal(r?.kind, 'rect');
  });
});

describe('grid keys', () => {
  it('moves along a row and between rows', () => {
    assert.equal(gridStep(0, 14, 5, 'ArrowRight'), 1);
    assert.equal(gridStep(1, 14, 5, 'ArrowLeft'), 0);
    assert.equal(gridStep(2, 14, 5, 'ArrowDown'), 7);
    assert.equal(gridStep(7, 14, 5, 'ArrowUp'), 2);
  });

  it('mirrors left and right right to left', () => {
    assert.equal(gridStep(1, 14, 5, 'ArrowRight', true), 0);
    assert.equal(gridStep(1, 14, 5, 'ArrowLeft', true), 2);
  });

  it('lands on the last item when Down meets a short last row, and stops at the ends', () => {
    assert.equal(gridStep(9, 14, 5, 'ArrowDown'), 13);
    assert.equal(gridStep(0, 14, 5, 'ArrowLeft'), undefined);
    assert.equal(gridStep(13, 14, 5, 'ArrowRight'), undefined);
    assert.equal(gridStep(12, 14, 5, 'ArrowDown'), undefined);
    assert.equal(gridStep(0, 14, 5, 'Enter'), undefined);
  });

  it('steps one item with Up and Down when all fit on one row', () => {
    assert.equal(gridStep(1, 4, 5, 'ArrowDown'), 2);
    assert.equal(gridStep(1, 4, 5, 'ArrowUp'), 0);
  });
});

describe('the pen kept between visits', () => {
  it('stores only what differs from the defaults', () => {
    assert.equal(penPrefsText(DEFAULT_PEN_PREFS), null);
    assert.deepEqual(JSON.parse(penPrefsText({ ...DEFAULT_PEN_PREFS, colors: { ...DEFAULT_PEN_PREFS.colors, pen: 'blue' }, sizes: { ...DEFAULT_PEN_PREFS.sizes, marker: 2 }, arrowWeight: 4 }) ?? ''), { color: { pen: 'blue' }, size: { marker: 2 }, arrowPx: 4 });
    assert.deepEqual(JSON.parse(penPrefsText({ ...DEFAULT_PEN_PREFS, arrowInk: 'green', ownInks: ['#a1b2c3'] }) ?? ''), { arrowInk: 'green', ownInks: ['#a1b2c3'] });
    assert.deepEqual(JSON.parse(penPrefsText({ ...DEFAULT_PEN_PREFS, markers: [{ color: '#123456', sheer: false }] }) ?? ''), { markers: [{ color: '#123456', sheer: false }] });
  });

  it('reads back what it stored, and the defaults for what it cannot read', () => {
    const pens = { ...DEFAULT_PEN_PREFS, colors: { ...DEFAULT_PEN_PREFS.colors, pencil: '#a1b2c3' as const }, sizes: { ...DEFAULT_PEN_PREFS.sizes, eraser: 0 as const }, arrowWeight: 4 };
    assert.deepEqual(readPenPrefs(penPrefsText(pens)), pens);
    assert.deepEqual(readPenPrefs(penPrefsText({ ...DEFAULT_PEN_PREFS, arrowInk: '#0000FF', ownInks: ['#111111', '#222222'] })), { ...DEFAULT_PEN_PREFS, arrowInk: '#0000ff', ownInks: ['#111111', '#222222'] });
    assert.deepEqual(readPenPrefs(null), DEFAULT_PEN_PREFS);
    assert.deepEqual(readPenPrefs('not json'), DEFAULT_PEN_PREFS);
    assert.deepEqual(readPenPrefs('[1]'), DEFAULT_PEN_PREFS);
    assert.deepEqual(readPenPrefs(JSON.stringify({ ink: 'chartreuse', penPx: 0, arrowPx: 99, arrowInk: 7, ownInks: 'red', color: { pen: 3 }, size: { pen: 5 }, markers: 'x' })), DEFAULT_PEN_PREFS);
  });

  it('reads what was kept before each pen had its own color and size', () => {
    const before = readPenPrefs(JSON.stringify({ ink: '#A1B2C3', penPx: 8, arrowPx: 4, arrowInk: 'green', ownInks: ['#111111'] }));
    assert.deepEqual(before, { ...DEFAULT_PEN_PREFS, colors: { ...DEFAULT_PEN_PREFS.colors, pen: '#a1b2c3' }, arrowWeight: 4, arrowInk: 'green', ownInks: ['#111111'] });
    assert.deepEqual(JSON.parse(penPrefsText(before) ?? ''), { color: { pen: '#a1b2c3' }, arrowPx: 4, arrowInk: 'green', ownInks: ['#111111'] });
    assert.equal(readPenPrefs(JSON.stringify({ ink: 'blue', color: { pen: 'green' } })).colors.pen, 'green');
  });

  it('keeps the last three colors of one\u2019s own, each once', () => {
    assert.deepEqual(readPenPrefs(JSON.stringify({ ownInks: ['#111111', 'red', '#222222', '#111111', '#333333', '#444444'] })).ownInks, ['#222222', '#333333', '#444444']);
    assert.deepEqual(withOwnInk(['#111111', '#222222', '#333333'], '#444444'), ['#222222', '#333333', '#444444']);
    assert.deepEqual(withOwnInk(['#111111', '#222222'], '#111111'), ['#222222', '#111111']);
  });
});

describe('pen and arrow colors', () => {
  it('lists Default and the nine tones, then the board colors not among them', () => {
    const rows = inkSwatches('ink', [{ color: '#123456', at: 1 }], (ink) => ink);
    assert.equal(rows[0]?.label, DEFAULT_INK_LABEL);
    assert.equal(rows.length, 11);
    assert.equal(rows.at(-1)?.label, '#123456');
  });

  it('says which color went and when the tool in hand is back to Default', () => {
    assert.equal(removedInkMessage('#abcdef', undefined), 'Removed #ABCDEF from the board\u2019s colors.');
    assert.equal(removedInkMessage('#abcdef', 'arrow'), 'Removed #ABCDEF from the board\u2019s colors. The arrow is back to Default.');
  });

  it('lays out the arrow\u2019s colors: the palette, then the board\u2019s, one\u2019s own and a custom one in hand, each once', () => {
    const options = arrowInkOptions('#0000ff', ['#123456', '#abcdef'], ['#abcdef', '#fedcba'], (ink) => ink);
    assert.equal(options[0]?.label, DEFAULT_INK_LABEL);
    assert.deepEqual(
      options.slice(10).map((option) => [option.label, option.removeLabel]),
      [
        ['#123456', 'Remove color #123456 for everyone'],
        ['#ABCDEF', 'Remove color #ABCDEF for everyone'],
        ['#FEDCBA', undefined],
        ['#0000FF', undefined],
      ],
    );
    assert.equal(arrowInkOptions('ink', [], [], (ink) => ink).length, 10);
  });
});

describe('the tool store', () => {
  it('shows the arrow on Shapes once the arrow is picked', () => {
    useTool.getState().pick({ tool: 'arrow' });
    assert.deepEqual(useTool.getState().shapesPick, { tool: 'arrow' });
    useTool.getState().pick({ tool: 'shape', kind: 'ellipse' });
    assert.deepEqual(useTool.getState().shapesPick, { tool: 'shape', kind: 'ellipse' });
    useTool.getState().pick({ tool: 'select' });
  });

  it('gives new arrows a weight only when it is not the default', () => {
    useTool.getState().setArrowWeight(3);
    assert.equal(useTool.getState().arrowWeight, undefined);
    assert.deepEqual(newArrowWeight(), {});
    useTool.getState().setArrowWeight(1.5);
    assert.deepEqual(newArrowWeight(), { weight: 1.5 });
    useTool.getState().setArrowWeight(3);
  });
});

describe('text style names', () => {
  it('names the title size Extra large, in the chrome and in speech', () => {
    assert.equal(textSizeName('title'), 'Extra large');
    assert.equal(textSizeName('body'), TEXT_SIZE_STYLES.body.label);
    assert.equal(textSizeMessage('title'), 'Text size Extra large');
  });

  it('shows a named size with its pixels, a pixel size with the typeface, and Mixed', () => {
    assert.deepEqual(textStyleChip(['body', 'body'], 16), { name: TEXT_SIZE_STYLES.body.label, size: String(TEXT_SIZE_STYLES.body.px) });
    assert.equal(textStyleChipText(textStyleChip([31], 31)), 'Sans 31');
    assert.equal(textStyleChipText(textStyleChip([undefined], 16)), 'Sans 16');
    assert.equal(textStyleChipText(textStyleChip(['body', 'title'], undefined)), 'Mixed');
  });
});

describe('the agent pictures in the sticker picker', () => {
  const picture = (id: string, fields: Partial<ImageElement> = {}): ImageElement => ({ id, type: 'image', x: 0, y: 0, w: 100, h: 100, src: `/_blob/${id}`, by: 'agent', ...fields });

  it('lists near-square pictures the agent put down, newest first, each once', () => {
    const elements: BoardElement[] = [
      picture('a'),
      picture('mine', { by: undefined }),
      picture('wide', { w: 300, h: 100 }),
      picture('sketch', { sketch: '<div></div>' }),
      picture('video', { video: '/_blob/v' }),
      picture('crop', { crop: { zoom: 2, x: 0.5, y: 0.5 } }),
      picture('b'),
      picture('again', { src: '/_blob/a' }),
    ];
    assert.deepEqual(
      boardPictures(elements, 7).map((element) => element.id),
      ['again', 'b'],
    );
    assert.equal(boardPictures(elements, 1).length, 1);
  });

  it('copies a picture at twice a sticker, centered on the point, without its link', () => {
    assert.equal(PICTURE_COPY_SIZE, 2 * DEFAULT_STICKER_SIZE);
    assert.deepEqual(pictureCopySize({ w: 200, h: 100 }), { w: PICTURE_COPY_SIZE, h: PICTURE_COPY_SIZE / 2 });
    const copy = pictureCopyAt(picture('p', { href: 'https://example.com', alt: 'A cat' }), { x: 500, y: 300 });
    assert.notEqual(copy.id, 'p');
    assert.equal(copy.href, undefined);
    assert.equal(copy.alt, 'A cat');
    assert.deepEqual({ x: copy.x + copy.w / 2, y: copy.y + copy.h / 2 }, { x: 500, y: 300 });
  });
});

describe('tools dragged off the tool bar', () => {
  it('knows the tools that can be dragged', () => {
    assert.equal(draggedToolOf('note'), 'note');
    assert.equal(draggedToolOf('container'), 'container');
    assert.equal(draggedToolOf('pen'), undefined);
    assert.equal(draggedToolOf(undefined), undefined);
  });
});
