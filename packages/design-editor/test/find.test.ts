import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseTemplate, type TemplateModel } from '@openartifactsai/dc';
import { emptyCanvas, type Canvas } from '@openartifactsai/design-core';
import { applyOp } from '../src/lib/ops.ts';
import { changeLabels, changeWords, findMatches, firstMatchFrom } from '../src/lib/find.ts';

const canvas = (): Canvas => {
  const c = emptyCanvas();
  c.pages = [
    { id: 'p1', name: 'One' },
    { id: 'p2', name: 'Two' },
  ];
  c.boards = { 'A.dc.html': { x: 0, y: 0, w: 100, h: 100 }, 'B.dc.html': { x: 200, y: 0, w: 100, h: 100, page: 'p2' } } as Canvas['boards'];
  c.order = ['A.dc.html', 'B.dc.html'];
  c.notes = {
    n2: { x: 0, y: 500, text: 'Price later' },
    n1: { x: 0, y: 200, text: 'price, PRICE' },
  };
  return c;
};

const templates: Record<string, TemplateModel> = {
  'A.dc.html': parseTemplate('<section><h1>Price list</h1><p>The price is <b>low price</b></p><style>.price{}</style></section>'),
  'B.dc.html': parseTemplate('<div><p>Price</p></div>'),
};

describe('find', () => {
  it('matches a phrase in reading order through inline markup', () => {
    const model = parseTemplate('<p>One <b>two</b>  three</p>');
    assert.equal(findMatches(canvas(), () => model, 'One three').length, 0);
    assert.equal(findMatches(canvas(), () => model, 'One two three').length, 2);
  });

  it('matches elements and notes page by page, skipping code', () => {
    const matches = findMatches(canvas(), (path) => templates[path] ?? null, 'price');
    assert.deepEqual(
      matches.map((m) => (m.kind === 'element' ? `${m.page}:${m.board}:${m.tid}:${m.occurrence}` : m.kind === 'name' ? m.board : `${m.page}:${m.note}:${m.occurrence}`)),
      // Page 1: h1 "Price list", p "The price is", b "low price"; notes top to bottom; then page 2.
      ['p1:A.dc.html:1:0', 'p1:A.dc.html:2:0', 'p1:A.dc.html:3:0', 'p1:n1:0', 'p1:n1:1', 'p1:n2:0', 'p2:B.dc.html:1:0'],
    );
    const first = matches[0]!;
    assert.equal(first.kind, 'element');
    if (first.kind === 'element') assert.deepEqual(first.path, [0, 0]);
  });

  it('finds nothing for a blank query', () => {
    assert.deepEqual(findMatches(canvas(), (path) => templates[path] ?? null, '   '), []);
  });

  it('starts at the current page', () => {
    const matches = findMatches(canvas(), (path) => templates[path] ?? null, 'price');
    const all = { x: 0, y: 0, w: 600, h: 900 };
    assert.equal(firstMatchFrom(matches, canvas(), 'p2', all), 6);
    assert.equal(firstMatchFrom(matches, canvas(), 'p1', all), 0);
    assert.equal(firstMatchFrom([], canvas(), 'p1', all), -1);
    assert.equal(firstMatchFrom(matches, canvas(), 'p1', all, 'B.dc.html'), 6);
    assert.equal(firstMatchFrom(matches, canvas(), 'p1', { ...all, y: 180, h: 60 }), 3);
    assert.equal(firstMatchFrom(matches, canvas(), 'p1', { ...all, x: -760, y: 490 }), 5);
  });
});

describe('replace in the design', () => {
  it('keeps case, escaped text, embedded markup and template expressions separate', () => {
    const html = '<div>City CITY <b>City</b> {{City}} &amp; City</div>';
    const doc = parseTemplate(html);
    const get = (path: string) => path === 'A.dc.html' ? doc : null;
    const hits = findMatches(canvas(), get, 'City', true);
    const { edits, count } = changeWords(doc, hits, 'City', true, 'A & <B>');
    assert.equal(count, 3);
    const source = `<x-dc>${html}</x-dc>`;
    const op = { kind: 'words', edits } as const;
    assert.equal(applyOp(source, op)?.source, '<x-dc><div>A &amp; &lt;B&gt; CITY <b>A &amp; &lt;B&gt;</b> {{City}} &amp; A &amp; &lt;B&gt;</div></x-dc>');
    assert.equal(applyOp(source.replace('City', 'Park'), op), null);
    assert.equal(changeWords(doc, hits, 'City', true, '{{total}}').count, 0);
  });

  it('replaces only the requested occurrence, with literal dollar signs and collapsed spaces', () => {
    const model = parseTemplate('<p>Fast  car, fast\ncar.</p>');
    const hits = findMatches(canvas(), path => path === 'A.dc.html' ? model : null, 'fast car');
    const { edits, count } = changeWords(model, [hits[1]!], 'fast car', false, '$&');
    assert.equal(count, 1);
    assert.equal(edits[0]!.after, 'Fast  car, $&.');
    assert.equal(changeWords(model, hits, 'fast car', false, '$1').edits[0]!.after, '$1, $1.');
  });
});

describe('visible words and their sources', () => {
  const single = (model: TemplateModel) => (path: string) => path === 'A.dc.html' ? model : null;
  const props = { place: { editor: 'text', default: 'Ocean' }, total: { editor: 'int', default: 72 } } as const;
  const fields = { props };
  const search = (model: TemplateModel, query: string) => findMatches(canvas(), single(model), query, false, { boardWords: () => fields });

  it('uses the visible label even while a frame loads and clears a redundant title without renaming a file', () => {
    const c = canvas();
    c.boards['A.dc.html']!.title = 'Entry';
    c.boards['B.dc.html']!.frameless = true;
    const get = () => null;
    const titles = findMatches(c, get, 'Entry');
    const after = changeLabels(c, titles, 'Entry', true, ' A ');
    assert.equal(after.count, 1);
    assert.ok(!Object.hasOwn(after.canvas.boards['A.dc.html']!, 'title'));
    assert.equal(findMatches(after.canvas, get, 'A', true).filter(m => m.kind === 'name').length, 1);
    assert.equal(findMatches(after.canvas, get, 'B', true).length, 0);
    assert.equal(c.boards['A.dc.html']!.title, 'Entry');
    assert.deepEqual(after.canvas.order, c.order);
    for (const text of ['', ' \n', 'B'.repeat(121)]) assert.equal(changeLabels(c, titles, 'Entry', true, text).canvas, c);
    c.boards['A.dc.html']!.locked = true;
    assert.equal(changeLabels(c, titles, 'Entry', true, 'End').count, 0);
  });

  it('reads labels, notes and artboards in rows, starts on the active page, and restricts a screen search', () => {
    const c = canvas();
    c.boards['A.dc.html']!.title = 'Price';
    c.notes.n2!.y = -500;
    const get = (path: string) => templates[path]!;
    const hits = findMatches(c, get, 'price', false, { firstPage: 'p2', limit: 3 });
    assert.deepEqual(hits.map(m => [m.kind, m.page]), [['element', 'p2'], ['note', 'p1'], ['name', 'p1']]);
    assert.equal(findMatches(c, get, 'price', false, { screens: true }).length, 4);
    c.boards['A.dc.html']!.frameless = true;
    assert.equal(findMatches(c, get, 'price', false, { screens: true }).length, 1);
    assert.equal(findMatches(c, get, 'price', false, { page: 'p2' }).length, 1);
  });

  it('edits a link label or emphasized word without changing punctuation, URLs, or a locked sticky', () => {
    const c = canvas();
    const original = '## **Pier**\n- [Pier](https://example.org/Pier)\n2. Pier';
    c.notes = { a: { x: 0, y: 0, text: original }, b: { x: 640, y: 0, text: 'Pier', locked: true } };
    const hits = findMatches(c, () => null, 'Pier');
    assert.equal(hits.length, 4);
    const update = changeLabels(c, hits, 'Pier', true, 'Dock');
    assert.equal(update.count, 3);
    assert.equal(update.canvas.notes.a!.text, '## **Dock**\n- [Dock](https://example.org/Pier)\n2. Dock');
    assert.strictEqual(update.canvas.notes.b, c.notes.b);
    assert.equal(changeLabels(c, [hits[1]!], 'Pier', true, '').count, 0);
    assert.equal(changeLabels(c, hits, 'Pier', true, 'x'.repeat(1700)).count, 0);
    assert.equal(findMatches(c, () => null, 'example.org').length, 0);
  });

  it('replaces a phrase over several inline runs, including whitespace, but keeps blocks and hidden text separate', () => {
    const html = '<p>\u{1f689} First  <b>pier</b> and <i>jetty</i>!</p><p>First</p><p>pier</p><span hidden>First pier</span><div style="display:none">First pier</div>';
    const model = parseTemplate(html);
    assert.equal(search(model, 'First pier').length, 1);
    const needle = 'First pier and jetty';
    const update = changeWords(model, search(model, needle), needle, false, 'A & B');
    assert.equal(update.count, 1);
    const op = { kind: 'words', edits: update.edits } as const;
    const source = `<x-dc>${html}</x-dc>`;
    assert.equal(applyOp(source, op)?.source, source.replace('First  <b>pier</b> and <i>jetty</i>', 'A &amp; B <b></b><i></i>'));
    assert.equal(applyOp(source.replace('<b>', '<b data-locked>'), op), null);
  });

  it('searches literal spacing and line breaks where the layout preserves them', () => {
    const html = '<pre>Oak   Bay\nRoad</pre><div style="white-space:pre-wrap"><span>Oak   Bay</span></div>'
      + '<div style="white-space: pre-line">Oak\nBay</div><p>Oak   Bay</p>';
    const model = parseTemplate(html);
    const one = search(model, 'Oak Bay');
    assert.equal(one.length, 1);
    assert.equal(search(model, 'Bay Road').length, 0);
    const update = changeWords(model, one, 'Oak Bay', false, 'Pier');
    assert.equal(applyOp(`<x-dc>${html}</x-dc>`, { kind: 'words', edits: update.edits })?.source,
      `<x-dc>${html.replace('<p>Oak   Bay', '<p>Pier')}</x-dc>`);
    const three = search(model, 'Oak   Bay');
    assert.equal(three.length, 3, 'the same query collapses in regular prose but stays literal in preformatted text');
    const replace = changeWords(model, three, 'Oak   Bay', false, 'Port');
    assert.equal(replace.count, 3);
    assert.equal(applyOp(`<x-dc>${html}</x-dc>`, { kind: 'words', edits: replace.edits })?.source,
      `<x-dc>${html.replaceAll('Oak   Bay', 'Port')}</x-dc>`);
  });

  it('keeps trailing indentation on both sides of an inline boundary', () => {
    const html = '<p>Oak  <em>  Bay</em>front</p>';
    const model = parseTemplate(html);
    const update = changeWords(model, search(model, 'Oak Bay'), 'Oak Bay', false, 'Sea');
    assert.equal(applyOp(`<x-dc>${html}</x-dc>`, { kind: 'words', edits: update.edits })?.source,
      '<x-dc><p>Sea <em>  </em>front</p></x-dc>');
  });

  it('counts each use of a text field, writes it only once, and refuses a stale or newly locked replay', () => {
    const html = '<p>{{place}} / {{total}}</p><b>{{ place }}</b>';
    const model = parseTemplate(html);
    const update = changeWords(model, search(model, 'Ocean'), 'Ocean', true, 'Harbor', fields);
    assert.equal(update.count, 2);
    assert.deepEqual(update.edits, []);
    assert.deepEqual(update.defaults, [{ field: 'place', before: 'Ocean', after: 'Harbor' }]);
    const op = { kind: 'words', edits: update.edits, defaults: update.defaults } as const;
    const source = `<x-dc>${html}</x-dc><script type="text/x-dc" data-dc-script data-props='${JSON.stringify(props)}'></script>`;
    assert.ok(applyOp(source, op)?.source.includes('"Harbor"'));
    assert.equal(applyOp(source.replace('Ocean', 'River'), op), null);
    assert.equal(applyOp(source.replace('<p>', '<p data-locked="true">'), op), null);
    assert.equal(search(model, 'place').length, 0);
    for (const needle of ['72', 'Ocean /']) {
      const hits = search(model, needle);
      assert.equal(hits.length, 1);
      assert.equal(changeWords(model, hits, needle, true, 'Delta', fields).count, 0);
    }
  });

  it('protects descendant literals and fields referenced by locked attributes without blocking a separate edit', () => {
    const model = parseTemplate('<div data-locked><i>Ocean</i><span title="{{place}}"></span></div><p>{{place}}</p><p>Ocean</p>');
    const hits = search(model, 'Ocean');
    assert.equal(hits.length, 3);
    const result = changeWords(model, hits, 'Ocean', true, 'Sea', fields);
    assert.equal(result.count, 1);
    assert.equal(result.edits[0]?.target.tid, 4);
    assert.deepEqual(result.defaults, []);
  });

  it('does not change a default used by a locked attribute, condition or nested lookup', () => {
    for (const key of ['place', 'place.length', 'place !== null']) {
      const model = parseTemplate(`<div data-locked aria-label="{{ ${key} }}"></div><p>{{place}}</p>`);
      const hits = search(model, 'Ocean');
      assert.equal(hits.length, 1);
      assert.equal(changeWords(model, hits, 'Ocean', true, 'Sea', fields).count, 0);
    }
  });

  it('keeps computed and overridden words searchable without confusing them with a text default', () => {
    const model = parseTemplate('<div>West {{place}}</div>');
    const shown = { ...fields, rendered: [[{ tid: 0, ordinal: 0, instance: 0, value: 'West Shore' }]] };
    const hits = findMatches(canvas(), single(model), 'Shore', false, { boardWords: () => shown });
    assert.equal(hits.length, 1);
    assert.equal(changeWords(model, hits, 'Shore', true, 'Bay', shown).count, 0);
    const override = { ...fields, overrides: { place: 'Bay' } };
    const other = findMatches(canvas(), single(model), 'Bay', false, { boardWords: () => override });
    assert.equal(other.length, 1);
    assert.equal(changeWords(model, other, 'Bay', true, 'Shore', override).count, 0);
    assert.equal(changeWords(model, search(model, 'West'), 'West', false, 'East', shown).edits[0]?.after, 'East {{place}}');
  });

  it('locates related spellings while keeping replacement offsets exact', () => {
    const model = parseTemplate('<p>\u{1fab4} Caf\u00e9, \uff37\uff49\uff44\uff45, \u30ab\u30d5\u30a7, \u03ba\u03cc\u03c3\u03bc\u03bf\u03c2, \u201cDon\u2019t\u201d</p>');
    for (const needle of ['cafe', 'wide', '\u304b\u3075\u3047', '\u03ba\u03bf\u03c3\u03bc\u03bf\u03c3']) {
      const hits = findMatches(canvas(), single(model), needle, false, { relaxed: true });
      assert.equal(hits.length, 1, needle);
      assert.equal(search(model, needle).length, 0);
      assert.equal(changeWords(model, hits, needle, false, 'X').count, 0);
    }
    assert.equal(changeWords(model, search(model, "Don't"), "Don't", false, 'Do').edits[0]!.after, '\u{1fab4} Caf\u00e9, \uff37\uff49\uff44\uff45, \u30ab\u30d5\u30a7, \u03ba\u03cc\u03c3\u03bc\u03bf\u03c2, \u201cDo\u201d');
  });
});
