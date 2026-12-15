import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compileSlide, nodeText, type SlideNode } from '@openartifactsai/slides-core';
import { applyAppearance, copyAppearance } from '../src/lib/copied-style.ts';
import { shiftedList } from '../src/lib/richtext.ts';

const element = (body: string) => compileSlide(`<section id="s">${body}</section>`, { id: 's', lints: false }).slide.children[0]!;
const paste = (from: SlideNode, to: SlideNode) => applyAppearance(to, copyAppearance(from), new Set());

describe('changing list levels', () => {
  it('carries a branch and rejects a change that would flatten a deeper item', () => {
    const levels = [0, 0, 1, 2, 1, 0];
    assert.deepEqual(shiftedList(levels, 1, 1, 1, true), [0, 1, 2, 3, 2, 0]);
    assert.equal(shiftedList(levels, 0, 0, 1, true), levels);
    assert.equal(shiftedList(levels, 1, 2, -1, true), levels);
    assert.deepEqual(shiftedList([0, 1, 7, 8, 0], 2, 2, 1, false), [0, 1, 7, 8, 0]);
    assert.deepEqual(shiftedList([0, 1, 2, 1], 1, 1, -1, false), [0, 0, 1, 1]);
  });
});

describe('copying style', () => {
  it('preserves the destination list, indents, numbering, links and placement', () => {
    const from = element('<h2 style="color:#5724a4;font-size:66px;letter-spacing:3px;margin:70px">Heading</h2>');
    const to = element('<ol reversed start="5" data-marker-color="#c02730" style="position:absolute;left:42px;top:10px;width:500px;list-style-type:upper-roman"><li><a href="https://example.org/"><u>Read</u></a></li><li>Next</li></ol>');
    const after = paste(from, to);
    assert.equal(after.kind, 'list');
    assert.equal(nodeText(after), nodeText(to));
    assert.deepEqual([after.start, after.reversed, after.markerColors?.[0]], [5, true, '#c02730']);
    assert.equal(after.style['font-size'], '66px');
    assert.equal(after.style.color, '#5724a4');
    assert.equal(after.style['list-style-type'], 'upper-roman');
    assert.equal(after.style.left, '42px');
    assert.equal(after.style.width, '500px');
    assert.equal(after.style.margin, undefined);
    assert.equal(after.items[0]?.runs[0]?.marks?.href, 'https://example.org/');
    assert.equal(after.items[0]?.runs[0]?.marks?.u, undefined);
  });

  it('moves the stroke between straight lines and connectors without changing geometry or arrows', () => {
    const line = element('<x-shape kind="line" style="width:140px;height:10px;border:5px dashed #283d4b"></x-shape>');
    const arrow = element('<x-connector x1="20" y1="80" x2="400" y2="80" head-end="filled"></x-connector>');
    const changed = paste(line, arrow);
    assert.equal(changed.kind, 'connector');
    assert.equal(arrow.kind, 'connector');
    assert.equal(changed.headEnd, arrow.headEnd);
    assert.deepEqual(changed.points, arrow.points);
    assert.equal(changed.style['border-width'], '5px');
    assert.equal(changed.style['border-style'], 'dashed');
    assert.equal(paste(changed, line).style.border, '5px dashed #283d4b');
  });

  it('leaves a picture in place and ignores the lettering and wrapping of a different kind of element', () => {
    const from = element('<h1 style="opacity:0.5;color:#442222">Hello</h1>');
    const to = element('<img src="/_blob/11111111111111111111111111111111" style="object-fit:contain;width:520px;height:300px" alt="Scene">');
    const changed = paste(from, to);
    assert.equal(changed.kind, 'image');
    assert.equal(changed.style['object-fit'], 'contain');
    assert.equal(changed.style['font-size'], undefined);
    assert.equal(changed.style.opacity, '0.5');
    assert.equal(changed.alt, 'Scene');
  });
});
