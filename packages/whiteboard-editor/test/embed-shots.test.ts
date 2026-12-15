/**
 * Web embeds in the board picture: which pages are drawn, within the pixel
 * budget, what the board says about the blank ones, and the picture an
 * embed sends back.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { BoardElement, HtmlElement } from '@openartifactsai/whiteboard-core';
import { readEmbedPortMessage } from '../src/elements/embed.ts';
import { boardPictureNotes, embedPageBox, pictureNotesTitle, planEmbedShots } from '../src/lib/embed-shots.ts';

const embed = (id: string, w = 402, h = 326, html = '<p>hi</p>'): HtmlElement => ({ type: 'html', id, x: 0, y: 0, w, h, html });

describe('embeds in the board picture', () => {
  it('draws the page inside the card, below its tab', () => {
    assert.deepEqual(embedPageBox({ x: 10, y: 20, w: 402, h: 326 }), { x: 11, y: 45, w: 400, h: 300 });
  });

  it('asks the running embeds with HTML for their pages, at the picture scale', () => {
    const elements: BoardElement[] = [embed('a'), embed('b'), embed('c', 402, 326, '  '), embed('d')];
    const { asks, embeds } = planEmbedShots(elements, 2, (id) => id !== 'b');
    assert.equal(embeds, 3);
    assert.deepEqual(asks, [
      { id: 'a', width: 800, height: 600 },
      { id: 'd', width: 800, height: 600 },
    ]);
  });

  it('asks for at most 8192 pixels a side', () => {
    assert.deepEqual(planEmbedShots([embed('wide', 9002, 326)], 1, () => true).asks, [{ id: 'wide', width: 8192, height: 300 }]);
  });

  it('stops asking once the pixels run out', () => {
    const { asks } = planEmbedShots([embed('a'), embed('b'), embed('c', 12, 36)], 1, () => true, 130_000);
    assert.deepEqual(
      asks.map((ask) => ask.id),
      ['a', 'c'],
    );
  });

  it('says what the picture leaves out', () => {
    assert.deepEqual(boardPictureNotes(0, false), []);
    assert.deepEqual(boardPictureNotes(0, true), ['The picture shows only this page.']);
    assert.deepEqual(boardPictureNotes(1, false), ['1 web embed is blank in the picture.']);
    assert.deepEqual(boardPictureNotes(2, true), ['The picture shows only this page, and 2 web embeds are blank in it.']);
    assert.equal(pictureNotesTitle([]), undefined);
    assert.equal(pictureNotesTitle(['The picture shows only this page.']), 'Export notes: The picture shows only this page.');
    assert.equal(pictureNotesTitle(['One.', 'Two.', 'Three.']), 'Export notes: One. (+2 more)');
  });

  it('takes back a picture of the size asked for, and nothing else', () => {
    const pixels = new ArrayBuffer(2 * 3 * 4);
    assert.deepEqual(readEmbedPortMessage({ kind: 'shot', shot: 1, width: 2, height: 3, pixels }), { kind: 'shot', shot: 1, width: 2, height: 3, pixels });
    assert.deepEqual(readEmbedPortMessage({ kind: 'shot', shot: 1, width: 2, height: 3, pixels: null }), { kind: 'shot', shot: 1, width: 2, height: 3, pixels: null });
    assert.equal(readEmbedPortMessage({ kind: 'shot', shot: 1, width: 2, height: 3, pixels: new ArrayBuffer(4) }), undefined);
    assert.equal(readEmbedPortMessage({ kind: 'shot', shot: 1, width: 0, height: 3, pixels: null }), undefined);
    assert.equal(readEmbedPortMessage({ kind: 'shot', shot: 1, width: 2.5, height: 3, pixels: null }), undefined);
  });
});
