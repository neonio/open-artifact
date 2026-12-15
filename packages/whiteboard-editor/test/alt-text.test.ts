import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { svgToBase64DataUrl, type Board, type BoardElement, type ImageElement } from '@openartifactsai/whiteboard-core';
import { viewContextItem } from '../src/collab/view-context.ts';
import { describeArrowEnd, describeElement } from '../src/elements/describe.ts';
import { setImageAlt } from '../src/services/actions.ts';
import { setBoardSnapshot, useBoard } from '../src/state/board.ts';
import { useAltTextField } from '../src/state/alt-text.ts';

const photo: ImageElement = { id: 'p1', type: 'image', x: 0, y: 0, w: 200, h: 120, src: 'data:image/png;base64,iVBORw0KGgo=' };
const drawing: ImageElement = {
  id: 'd1',
  type: 'image',
  x: 0,
  y: 200,
  w: 200,
  h: 120,
  src: svgToBase64DataUrl('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" aria-label="A small red house"><rect width="10" height="10"/></svg>'),
  style: 'draft',
};

function load(...elements: BoardElement[]): void {
  const board: Board = { title: 'Board', content: { elements } };
  setBoardSnapshot(board, { status: 'ready', pending: 0 });
}

function image(id: string): ImageElement {
  const element = useBoard.getState().byId.get(id);
  assert.equal(element?.type, 'image');
  return element as ImageElement;
}

describe('alt text in descriptions', () => {
  it('speaks a picture by its alt text', () => {
    const byId = new Map<string, BoardElement>();
    assert.equal(describeElement({ ...photo, alt: 'Two cats on a sofa' }, byId), 'Image, “Two cats on a sofa”');
    assert.equal(describeElement(photo, byId), 'Image');
  });

  it('speaks a drawing by what it says of itself', () => {
    assert.equal(describeElement(drawing, new Map()), 'Image, “A small red house”');
  });

  it('names an arrow end by the picture’s alt text', () => {
    const byId = new Map<string, BoardElement>([[photo.id, { ...photo, alt: 'Team photo' }]]);
    assert.equal(describeArrowEnd(photo.id, byId), '“Team photo”');
  });

  it('labels a selected picture for the agent by its own alt text only', () => {
    assert.equal(viewContextItem({ ...photo, alt: 'Floor plan' }).label, 'Floor plan');
    assert.equal(viewContextItem(drawing).label, '');
  });
});

describe('setting alt text', () => {
  it('sets, changes and removes a picture’s alt text', () => {
    load(photo);
    assert.equal(setImageAlt('p1', '  Two cats\non a sofa '), true);
    assert.equal(image('p1').alt, 'Two cats on a sofa');
    assert.equal(setImageAlt('p1', 'Two cats on a sofa'), false, 'the same words change nothing');
    assert.equal(setImageAlt('p1', ''), true);
    assert.equal('alt' in image('p1'), false);
  });

  it('keeps an empty alt on a drawing, so it is no longer described', () => {
    load(drawing);
    assert.equal(setImageAlt('d1', ''), true);
    assert.equal(image('d1').alt, '');
    assert.equal(describeElement(image('d1'), new Map()), 'Image');
  });

  it('refuses a locked picture', () => {
    load({ ...photo, locked: true });
    assert.equal(setImageAlt('p1', 'A cat'), false);
    assert.equal(image('p1').alt, undefined);
  });
});

describe('the alt text field', () => {
  it('opens only for the picture whose button is shown', () => {
    const field = useAltTextField.getState();
    field.open('p1');
    assert.equal(useAltTextField.getState().id, null);
    const gone = field.show('p1');
    field.open('p1');
    assert.equal(useAltTextField.getState().id, 'p1');
    gone();
    assert.equal(useAltTextField.getState().id, null);
    assert.equal(useAltTextField.getState().shown, null);
  });
});
