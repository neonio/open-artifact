import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { holderOf, itemTarget, overlapShare, pageOfSpace, sameSystemSpace, spaceOfPage } from '../src/lib/annotate-space.ts';
import { anchorLabel, parseAnchor, serializeAnchor } from '../src/lib/comment-anchors.ts';

describe('the spaces of comment marks', () => {
  it('names the page and, in Files, the file open there', () => {
    assert.deepEqual(spaceOfPage({ section: 'colors' }, 812.4), { kind: 'system', unit: 'px', width: 812, at: { section: 'colors' } });
    const file = spaceOfPage({ section: 'files', file: 'components/Button/README.md' }, 700);
    assert.deepEqual(file.at, { section: 'files', file: 'components/Button/README.md' });
    assert.deepEqual(pageOfSpace(file), { section: 'files', file: 'components/Button/README.md' });
    assert.equal(pageOfSpace({ kind: 'slide', unit: 'px', at: { section: 'colors' } }), null);
  });

  it('keeps marks on their page and file at any width', () => {
    const colors = spaceOfPage({ section: 'colors' }, 800);
    assert.ok(sameSystemSpace(colors, spaceOfPage({ section: 'colors' }, 420)));
    assert.ok(!sameSystemSpace(colors, spaceOfPage({ section: 'typography' }, 800)));
    const readme = spaceOfPage({ section: 'files', file: 'README.md' }, 700);
    assert.ok(sameSystemSpace(readme, spaceOfPage({ section: 'files', file: 'README.md' }, 500)));
    assert.ok(!sameSystemSpace(readme, spaceOfPage({ section: 'files', file: 'tokens.json' }, 700)));
    assert.ok(!sameSystemSpace(readme, spaceOfPage({ section: 'files' }, 700)));
  });
});

describe('the item marks hang on', () => {
  const row = { name: 'row', box: { x: 0, y: 100, w: 800, h: 40 } };
  const swatch = { name: 'card', box: { x: 300, y: 100, w: 120, h: 40 } };
  const section = { name: 'section', box: { x: 0, y: 0, w: 800, h: 600 } };
  const items = [section, row, swatch];

  it('takes the smallest item holding the marks', () => {
    assert.equal(holderOf(items, { x: 310, y: 105, w: 50, h: 20 })?.name, 'card');
    assert.equal(holderOf(items, { x: 20, y: 105, w: 100, h: 20 })?.name, 'row');
  });

  it('takes an item the marks are drawn round, a little outside it', () => {
    assert.equal(holderOf(items, { x: 290, y: 92, w: 140, h: 56 })?.name, 'card');
    assert.ok(overlapShare({ x: 290, y: 92, w: 140, h: 56 }, swatch.box) >= 0.4);
  });

  it('else the item their centre is in, else none', () => {
    assert.equal(holderOf([row], { x: 700, y: 60, w: 200, h: 120 })?.name, 'row');
    assert.equal(holderOf([row], { x: 0, y: 300, w: 50, h: 50 }), null);
  });
});

describe('what the agent reads about an item', () => {
  it('names tokens, styles, components and files as the files do, with the value shown', () => {
    assert.deepEqual(itemTarget({ kind: 'token', family: 'color', name: 'ink' }, { value: '#2b2118' }), { id: 'color.ink', kind: 'color token', label: 'color.ink #2b2118' });
    assert.deepEqual(itemTarget({ kind: 'token', family: 'spacing', name: 'space-4' }, { value: '16px' }), { id: 'spacing.space-4', kind: 'spacing token', label: 'spacing.space-4 16px' });
    assert.equal(itemTarget({ kind: 'token', family: 'type', name: 'serif' }).id, 'type.families.serif');
    assert.deepEqual(itemTarget({ kind: 'style', name: 'body' }, { style: '16px / 24px · 400' }), { id: 'type.styles.body', kind: 'text style', label: 'type.styles.body 16px / 24px · 400' });
    assert.deepEqual(itemTarget({ kind: 'component', name: 'Button' }, { title: 'Actions' }), { id: 'Button', kind: 'component', label: 'Button · Actions' });
    assert.equal(itemTarget({ kind: 'section', name: 'assets/Logos' }).kind, 'asset group');
    assert.deepEqual(itemTarget({ kind: 'page', name: 'colors' }, { title: 'Colors' }), { id: 'colors', kind: 'page', label: 'Colors' });
    assert.ok(itemTarget({ kind: 'file', name: 'x'.repeat(200) }).label.length <= 80);
  });

  it('reads and writes a comment on a page of the system', () => {
    const anchor = parseAnchor('{"kind":"page","name":"colors"}');
    assert.deepEqual(anchor, { kind: 'page', name: 'colors' });
    assert.equal(serializeAnchor(anchor), '{"kind":"page","name":"colors"}');
    assert.equal(anchorLabel(anchor), 'Colors page');
    assert.equal(anchorLabel({ kind: 'page', name: 'family:elevation' }), 'elevation page');
  });
});
