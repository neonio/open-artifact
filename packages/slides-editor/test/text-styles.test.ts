import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compileSlide, type Slide } from '@openartifactsai/slides-core';
import { deckTextStyles, restyleText, textStyleDetail, textStyleSummary, textStyleTitle, textStylesCount } from '../src/lib/text-styles.ts';

const slide = (id: string, body: string): Slide => compileSlide(`<section id="${id}" style="font-family:Inter, sans-serif">\n  ${body}\n</section>\n`, { id, lints: false }).slide;

const deck = [
  slide('a', '<h1>Title</h1>\n  <p>One</p>\n  <p style="line-height:1.6">Two</p>'),
  slide('b', '<h1>Again</h1>\n  <p>Three</p>'),
];

describe('text styles', () => {
  it('uses the actual size for em spacing and restyles a label without changing its shape', () => {
    const s = slide('a', '<x-shape kind="rounded" style="width:550px;height:200px;background:#df7733"><p style="font-size:60px;letter-spacing:0.1em">Phase</p></x-shape>');
    const styles = deckTextStyles([s]);
    assert.equal(styles[0]!.letterSpacing, 6);
    for (const letterSpacing of [-24, 0, 32]) {
      const result = restyleText(s, styles[0]!.key, { letterSpacing });
      assert.equal(deckTextStyles([result])[0]!.letterSpacing, letterSpacing);
      assert.equal(result.children[0]!.style.background, '#df7733');
      assert.equal(result.children[0]!.style['letter-spacing'], undefined);
    }
  });

  it('groups text by how it looks, headings first, and names further styles of a role', () => {
    const styles = deckTextStyles(deck);
    assert.deepEqual(
      styles.map((s) => [s.id, s.count]),
      [
        ['h1', 2],
        ['body', 2],
        ['body-2', 1],
      ],
    );
    assert.equal(textStylesCount(styles.length), '3 styles');
  });

  it('tells alike styles apart by the fewest details', () => {
    const styles = deckTextStyles(deck);
    const second = styles.find((s) => s.id === 'body-2')!;
    const detail = textStyleDetail(second, styles, (family) => family);
    assert.deepEqual(detail, ['Line height 1.6']);
    assert.equal(textStyleTitle(second, detail), 'Body (2), Regular, 32 px, Line height 1.6');
    assert.equal(textStyleSummary(second, detail), 'Line height 1.6 · 32 px');
    const heading = styles[0]!;
    assert.equal(textStyleSummary(heading, textStyleDetail(heading, styles, (f) => f)), 'Semibold · 96 px');
  });

  it('changes every element wearing a style, and only those', () => {
    const body = deckTextStyles(deck).find((s) => s.id === 'body')!;
    const next = restyleText(deck[0]!, body.key, { fontSize: 36 });
    const sizes = next.children.map((node) => node.style['font-size']);
    assert.deepEqual(sizes, [undefined, '36px', undefined]);
    assert.equal(restyleText(deck[0]!, 'no such style', { fontSize: 36 }), deck[0]);
  });
});
