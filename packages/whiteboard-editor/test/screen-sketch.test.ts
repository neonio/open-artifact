/**
 * Screen sketches on the board: what people are told when one is not
 * drawn, how its words are inked, and where the board leaves sketches out
 * (the Style menu) or takes their words in (find, descriptions).
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BOARD_THEME_COLORS, DRAWING_LOOK_TONES, SCREEN_SKETCH_REASONS, parseBoardContent, type ImageElement } from '@openartifactsai/whiteboard-core';
import { describeElement, describeElementKind } from '../src/elements/describe.ts';
import { elementWords } from '../src/find/page-words.ts';
import { styleMenuDrawings } from '../src/lib/style-menu.ts';
import { sketchAskText, sketchNotDrawnName, sketchNotDrawnText, sketchWordClip, sketchWordInk, wordHaloShadow } from '../src/lib/screen-sketch.ts';

const MARKUP = '<main title="Plans"><h2>Pricing</h2><div class="bg-yellow-300 p-4"><p>Pro</p></div><button>Choose</button></main>';

function sketch(fields: Record<string, unknown> = {}): ImageElement {
  return parseBoardContent({ elements: [{ id: 's1', type: 'image', x: 0, y: 0, w: 320, sketch: MARKUP, ...fields }] }).elements[0] as ImageElement;
}

describe('a sketch that is not drawn', () => {
  it('says why, and what to ask the agent', () => {
    assert.equal(sketchNotDrawnText(SCREEN_SKETCH_REASONS.boardFull), 'Couldn’t draw this screen sketch: too many screens on this board.');
    assert.equal(sketchAskText(SCREEN_SKETCH_REASONS.boardFull), 'Ask the agent to remove some screens.');
    assert.equal(sketchNotDrawnText(SCREEN_SKETCH_REASONS.noWidth), 'Couldn’t draw this screen sketch.');
    assert.equal(sketchAskText(SCREEN_SKETCH_REASONS.noWidth), 'Ask the agent to draw it again.');
    assert.match(sketchNotDrawnName(SCREEN_SKETCH_REASONS.noWidth), /screen sketch/i);
  });

  it('is described as a screen sketch', () => {
    const grey = sketch({ w: undefined });
    assert.equal(describeElementKind(grey), 'screen sketch');
    assert.match(describeElement(grey, new Map([[grey.id, grey]])), /Couldn’t draw this screen sketch/);
    const drawn = sketch();
    assert.match(describeElement(drawn, new Map([[drawn.id, drawn]])), /^Screen sketch, .*Pricing/);
  });
});

describe('sketch words', () => {
  const plain = { paper: undefined };
  const onYellow = { paper: '#F9E56F' };

  it('take the board ink, or dark ink on a colored box', () => {
    assert.deepEqual(sketchWordInk(plain, undefined, 'light'), {});
    assert.deepEqual(sketchWordInk(onYellow, undefined, 'light'), { color: BOARD_THEME_COLORS.light.ink });
  });

  it('are haloed in the box color on a dark board', () => {
    assert.deepEqual(sketchWordInk(onYellow, 'draft', 'dark'), { color: BOARD_THEME_COLORS.light.ink, halo: '#F9E56F' });
    assert.match(wordHaloShadow('#F9E56F'), /^0\.070em 0\.000em \.03em #F9E56F,/);
  });

  it('read on a blueprint', () => {
    assert.deepEqual(sketchWordInk(plain, 'blueprint', 'light'), {});
    assert.equal(sketchWordInk({ paper: '#1A1A1A' }, 'blueprint', 'light').color, BOARD_THEME_COLORS.dark.ink);
    assert.deepEqual(sketchWordInk(onYellow, 'blueprint', 'light'), { color: BOARD_THEME_COLORS.light.ink });
    assert.deepEqual(sketchWordInk(onYellow, 'blueprint', 'dark'), { color: BOARD_THEME_COLORS.dark.ink });
  });

  it('are cut where a moved part lies over them', () => {
    assert.equal(sketchWordClip({ x: 10, y: 10 }), undefined);
    assert.match(sketchWordClip({ x: 10, y: 10, under: [[20, 20, 40, 30]] }) ?? '', /^path\(evenodd, "M-9999 -9999H9999V9999H-9999ZM10 10H30V20H10Z"\)$/);
  });

  it('are found by find', () => {
    assert.ok(elementWords(sketch()).some((words) => words.includes('Pricing')));
  });
});

describe('the Style menu', () => {
  it('leaves screen sketches out: they keep the style the agent gave them', () => {
    const styled = sketch({ style: 'marker' });
    assert.equal(styled.style, 'marker');
    assert.deepEqual(styleMenuDrawings([styled], [styled], () => false), []);
  });
});
