import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildViewContext, compileSlide, contextId, highlightedWords, lookAlikeNote, positionedElements, validateViewContext, type ViewContextInput } from '../src/index.ts';

const base: ViewContextInput = { mode: 'edit', slideId: 's1', slideIndex: 1, slideCount: 1, dirty: false, selected: [] };
const pinned = (inner: string, left: number): string => `<div style="position:absolute;left:${left}px;top:0;width:100px;height:100px">${inner}</div>`;

describe('view context', () => {
  it('publishes highlighted words, the notes and picked table lines while editing', () => {
    const record = buildViewContext({ ...base, inNotes: true, words: { text: '  the   quick\u200d fox ', at: 4 }, lines: { axis: 'row', indexes: [0, 2] } });
    assert.equal(record.inNotes, true);
    assert.equal(record.words, 'the quick fox');
    assert.equal(record.wordsAt, 4);
    assert.deepEqual(record.rows, ['0', '2']);
    assert.equal(record.cols, undefined);
    assert.ok(validateViewContext(JSON.parse(JSON.stringify(record))));
    const grid = buildViewContext({ ...base, mode: 'grid', inNotes: true, words: { text: 'x', at: 0 } });
    assert.equal(grid.inNotes, undefined);
    assert.equal(grid.words, undefined);
  });

  it('shows a long highlight as its start and end', () => {
    const words = highlightedWords('a'.repeat(40) + ' middle ' + 'z'.repeat(40));
    assert.ok(words.startsWith('a'.repeat(28)));
    assert.ok(words.endsWith('z'.repeat(28)));
    assert.ok(words.includes(' … '));
  });

  it('marks a first slide the viewer typed', () => {
    assert.equal(buildViewContext({ ...base, typedFirst: true }).typedFirst, true);
    assert.equal(buildViewContext(base).typedFirst, undefined);
    assert.equal(validateViewContext({ ...buildViewContext(base), typedFirst: false }), null);
  });

  it('says how many elements were selected when the list is cut', () => {
    const selected = Array.from({ length: 25 }, (_, i) => ({ id: `box${i}`, kind: 'text' as const }));
    const record = buildViewContext({ ...base, selected });
    assert.equal(record.selected.length, 20);
    assert.equal(record.selectedCount, 25);
    assert.equal(buildViewContext({ ...base, selected: selected.slice(0, 3) }).selectedCount, undefined);
  });

  it('rejects malformed new fields', () => {
    const record = buildViewContext(base);
    assert.equal(validateViewContext({ ...record, rows: ['a'] }), null);
    assert.equal(validateViewContext({ ...record, wordsAt: -1 }), null);
    assert.equal(validateViewContext({ ...record, words: 'x'.repeat(200) }), null);
  });
});

describe('look-alike labels', () => {
  it('names the box that sets an element apart', () => {
    const { slide } = compileSlide(`<section id="s1">${pinned('<h2>Revenue</h2><p>Up</p>', 0)}${pinned('<h2>Costs</h2><p>Up</p>', 200)}</section>`, { id: 's1' });
    assert.equal(lookAlikeNote(slide, [0, 1]), 'in "Revenue"');
    assert.equal(lookAlikeNote(slide, [1, 1]), 'in "Costs"');
    assert.equal(lookAlikeNote(slide, [0, 0]), '');
  });

  it('counts in file order when no box sets it apart', () => {
    const { slide } = compileSlide('<section id="s1"><p>Same</p><p>Same</p><p>Same</p></section>', { id: 's1' });
    assert.equal(lookAlikeNote(slide, [1]), '2 of 3');
  });
});

describe('minted ids', () => {
  it('gives an element whose id is taken the lowest free number', () => {
    const { slide } = compileSlide(`<section id="s1"><p>flow</p>${pinned('', 0)}${pinned('', 200)}</section>`, { id: 's1' });
    const [, first] = positionedElements(slide).map((p) => p.name);
    // Another element carries the first pinned box's minted name.
    const named = compileSlide(`<section id="s1"><p>flow</p>${pinned('', 0)}<div id="${first}" style="position:absolute;left:200px;top:0;width:100px;height:100px"></div></section>`, { id: 's1' }).slide;
    const names = positionedElements(named).map((p) => p.name);
    assert.equal(names[2], first);
    assert.equal(names[1], first!.replace(/^e1-/, 'e2-'));
    assert.equal(contextId(named, [2]), first);
  });
});
