import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  changeList, compileSlide, createSourceDeck, nodeText, patchNodeStyle, patchSourceSlide,
  readSourceSlide, serializeSlide, setPlainText, toggleNodeMark, updateNodeAt,
} from '../src/index.ts';

const wrap = (text: string, shape = 'ellipse') =>
  `<section id="s"><x-shape kind="${shape}" style="width:500px;height:300px;background:#002244">${text}</x-shape></section>`;
const read = (value: string) => compileSlide(value, { id: 's', lints: false });

describe('text inside a shape', () => {
  it('checks label ink against the shape fill and leaves automatic contrast to the renderer', () => {
    const contrast = (text: string) => compileSlide(wrap(text), { id: 's' })
      .diagnostics.filter(d => /contrast/.test(d.message)).length;
    assert.equal(contrast('<p style="color:#faf8ee">Quay</p>'), 0);
    assert.equal(contrast('<p>Quay</p>'), 0);
    assert.equal(contrast('<p style="color:#002244">Quay</p>'), 1);
    assert.equal(contrast('<p data-ink style="color:#002244">Quay</p>'), 0);
  });

  it('allows a single inline, rich, heading or list label', () => {
    for (const markup of ['<i>Hello</i>!', '<p lang="de">Gr\u00fc\u00dfe</p>', '<h3 style="color:#113355">Title</h3>',
      '<ol start="4"><li>A</li><li><a href="https://example.org/">B</a></li></ol>']) {
      const { slide, diagnostics } = read(wrap(markup));
      assert.deepEqual(diagnostics, [], markup);
      const file = serializeSlide(slide);
      assert.equal(serializeSlide(read(file).slide), file);
      assert.equal(file.includes('data-ink'), !markup.includes('color:'));
      assert.ok(nodeText(slide.children[0]!));
    }
  });

  it('keeps text color separate from the face and restores automatic ink on reset', () => {
    const { slide } = read(wrap('Label', 'diamond'));
    const colored = patchNodeStyle(slide, [0], { color: '#334466', 'font-size': '29px', background: '#ffffdd' });
    const bold = updateNodeAt(colored, [0], (n) => toggleNodeMark(n, 'b'));
    const file = serializeSlide(bold);
    assert.match(file, /<x-shape[^>]*background:#ffffdd/);
    assert.match(file, /<p[^>]*color:#334466[^>]*><b>Label<\/b>/);
    assert.doesNotMatch(file, /data-ink/);
    const listed = updateNodeAt(bold, [0], (n) => changeList(n, 'ul'));
    assert.match(serializeSlide(listed), /<ul[^>]*font-size:29px/);
    const reset = patchNodeStyle(listed, [0], { color: undefined });
    assert.match(serializeSlide(reset), /<ul[^>]*data-ink/);
    const blank = updateNodeAt(reset, [0], (n) => setPlainText(n, ''));
    assert.doesNotMatch(serializeSlide(blank), /<ul/);
  });

  it('leaves lines empty and diagnoses unsupported children', () => {
    for (const html of [wrap('words', 'line'), wrap('<p>X</p><p>Y</p>'), wrap('<table></table>')]) {
      const result = read(html);
      assert.equal(nodeText(result.slide.children[0]!), '');
      assert.ok(result.diagnostics.length);
    }
  });

  it('patches the label and the bend in a styled file without losing comments or unrelated classes', () => {
    const deck = createSourceDeck('.step{background:#004466;width:400px;height:200px}.words{font-weight:600}');
    const source = '<section id="s"><!-- carry --><x-shape id="a" class="step" kind="ellipse"><p class="words">One</p></x-shape><x-connector from="a right" x1="440" y1="90" x2="670" y2="90"></x-connector></section>';
    const options = { id: 's', index: 0, lints: false };
    const original = readSourceSlide(source, deck, options).slide;
    const next = updateNodeAt(updateNodeAt(original, [0], (n) => setPlainText(n, 'North')), [1],
      (n) => n.kind === 'connector' ? { ...n, bend: { along: 0.5, across: -0.17 } } : n);
    const result = patchSourceSlide(source, original, next, deck, options);
    assert.ok(result);
    for (const value of ['<!-- carry -->', 'class="step"', 'class="words"', 'North', 'from="a right"', 'bend="0.5 -0.17"']) {
      assert.ok(result.includes(value), result);
    }
    assert.equal(serializeSlide(readSourceSlide(result, deck, options).slide), serializeSlide(next));
  });
});
