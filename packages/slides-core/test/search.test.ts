import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compileSlide, LIMITS, replaceOnSlide, searchOffsets, searchSlide, serializeSlide } from '../src/index.ts';

function read(content: string) {
  return compileSlide(`<section id="test">${content}</section>`, { id: 'test', lints: false }).slide;
}

describe('searching a slide', () => {
  it('keeps UTF-16 offsets while matching punctuation, scripts, case and widths', () => {
    assert.deepEqual(searchOffsets("l'ecole")("\ud83d\ude00L\u2019\u00e9cole, L'ECOLE"), [2, 11]);
    assert.deepEqual(searchOffsets('\u304b')('\u304b\u30ab\uff76\u30ac\uff76\uff9e'), [0, 1, 2]);
    assert.deepEqual(searchOffsets('\u03bf\u03c3')('\u039f\u03a3 \u03bf\u03c2'), [0, 3]);
    assert.deepEqual(searchOffsets('a b')('A\u2007B \uff41\u00a0\uff42 a\u202fb'), [0, 4, 8]);
    assert.deepEqual(searchOffsets('i')('\u0130I'), [0, 1]);
    assert.deepEqual(searchOffsets('i', { replacing: true })('\u0130I'), [1]);
    assert.deepEqual(searchOffsets('\u304c')('\u304b\u304c\u30ac\uff76\uff9e'), [1, 2]);
    assert.deepEqual(searchOffsets('aa')('aaaaa'), [0, 2]);
    assert.deepEqual(searchOffsets('')('anything'), []);
  });

  it('narrows the matches in replace mode and in match-case mode', () => {
    const words = 'Cours c\u00f3urs \uff43ours cours';
    assert.deepEqual(searchOffsets('cours')(words), [0, 6, 12, 18]);
    assert.deepEqual(searchOffsets('cours', { replacing: true })(words), [0, 18]);
    assert.deepEqual(searchOffsets('cours', { matchCase: true })(words), [18]);
    assert.deepEqual(searchOffsets('A B', { matchCase: true })('a b A\u00a0B'), [4]);
    assert.deepEqual(searchOffsets('\u304b', { replacing: true })('\u304b\u30ab\uff76'), [0]);
    assert.deepEqual(searchOffsets('\u201cGo\u201d', { replacing: true })('"go"'), [0]);
  });

  it('matches through inline markup and keeps the marks of the first letter', () => {
    const slide = read('<p>pre <b>A</b><i>BC def</i> ABC!</p>');
    const second = searchSlide(slide, 'abc')[1]!;
    assert.equal(second.occurrence, 1);
    const one = replaceOnSlide(slide, 'abc', 'x', {}, second);
    assert.match(serializeSlide(one.slide), /<i>BC def<\/i> x!/);
    const all = replaceOnSlide(slide, 'abc', 'x', {});
    assert.equal(all.changed, 2);
    assert.match(serializeSlide(all.slide), /pre <b>x<\/b><i> def<\/i> x!/);
    assert.equal(replaceOnSlide(all.slide, 'abc', 'z', {}, second).slide, all.slide);
    assert.match(serializeSlide(slide), /<b>A<\/b>/);
  });

  it('separates paragraphs, item boundaries, lines, cells and notes', () => {
    const slide = read('<div><p>a<br>b</p><ul><li>a</li><li>b</li></ul></div><table><tr><td>a</td><td>b</td></tr></table><aside>ab\nab</aside>');
    assert.equal(searchSlide(slide, 'ab').length, 0);
    assert.equal(searchSlide(slide, 'a\nb').length, 0);
    const opts = { notes: true };
    assert.equal(searchSlide(slide, 'ab', opts).length, 2);
    const result = replaceOnSlide(slide, 'a', 'Z', opts);
    assert.equal(result.changed, 5);
    assert.equal(result.slide.notes, 'Zb\nZb');
    assert.equal(searchSlide(result.slide, 'Z').length, 3);
  });

  it('leaves locked descendants and overlong edits untouched', () => {
    const slide = read('<div data-locked><p>ok</p></div><p>ok</p><aside>ok!</aside>');
    const opts = { notes: true };
    const result = replaceOnSlide(slide, 'ok', 'y'.repeat(LIMITS.notes), opts);
    assert.equal(result.locked, 1);
    assert.equal(result.tooLong, 1);
    assert.equal(result.changed, 1);
    assert.equal(result.slide.notes, 'ok!');
    const many = read(`<p>${'a'.repeat(200)}</p>`);
    const excess = replaceOnSlide(many, 'a', 'b'.repeat(LIMITS.textChars), {});
    assert.equal(excess.slide, many);
    assert.equal(excess.tooLong, 200);
  });
});
