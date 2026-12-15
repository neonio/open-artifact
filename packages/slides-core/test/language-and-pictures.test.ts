import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  LIMITS,
  altIsFileName,
  canBeDecorative,
  compileSlide,
  createSourceDeck,
  forNewPicture,
  isDecorative,
  isUndescribed,
  patchSourceSlide,
  readSourceSlide,
  serializeSlide,
  setImageSource,
  setVideo,
  withDecorative,
  withMark,
  withTypedAlt,
  type ImageNode,
  type SvgNode,
  type ListNode,
  type TextNode,
} from '../src/index.ts';

const BLOB = '/_blob/0123456789abcdef0123456789abcdef';
const has = (found: string[], text: string): boolean => found.some((m) => m.includes(text));
const warnings = (html: string): string[] =>
  compileSlide(html, { id: 's1' })
    .diagnostics.filter((d) => d.level === 'warning')
    .map((d) => d.message);

describe('language and direction', () => {
  it('keeps a slide language in its canonical form and a right-to-left slide', () => {
    const { slide } = compileSlide('<section id="s1" lang="PT-br" dir="rtl"><p>Olá</p></section>', { id: 's1' });
    assert.equal(slide.lang, 'pt-BR');
    assert.equal(slide.dir, 'rtl');
    assert.match(serializeSlide(slide), /^<section id="s1" lang="pt-BR" dir="rtl"/);
  });

  it('drops a value that is not a language tag or a direction, with a warning', () => {
    const found = warnings('<section id="s1" lang="no such tag" dir="up"><p>x</p></section>');
    assert.ok(has(found, `lang="no such tag" isn't a language tag, such as "fr" or "pt-BR" — dropped`), found.join('\n'));
    assert.ok(has(found, 'dir="up" — rtl | ltr — dropped'), found.join('\n'));
  });

  it('stores a text block language only where it differs from the slide', () => {
    const { slide } = compileSlide(
      '<section id="s1" lang="ar" dir="rtl"><p lang="en" dir="ltr">Hello</p><p lang="ar" dir="rtl">مرحبا</p><ul lang="en"><li>One</li></ul></section>',
      { id: 's1' },
    );
    const [en, ar, list] = slide.children as [TextNode, TextNode, ListNode];
    assert.equal(en.lang, 'en');
    assert.equal(en.dir, 'ltr');
    assert.equal(ar.lang, undefined);
    assert.equal(ar.dir, undefined);
    assert.equal(list.lang, 'en');
  });

  it('passes a div language to the text inside it, and warns about lang on a phrase', () => {
    const { slide, diagnostics } = compileSlide('<section id="s1"><div lang="fr"><p>Bonjour <span lang="en">hi</span></p></div></section>', { id: 's1' });
    const out = serializeSlide(slide);
    assert.match(out, /<p lang="fr">Bonjour hi<\/p>/);
    assert.ok(has(diagnostics.map((d) => d.message), 'lang is kept only on a <section> or a whole text box'));
  });
});

describe('the type people set on words', () => {
  const html = '<section id="s1"><p>Plain <span data-words style="font-family:Georgia;letter-spacing:4px;text-decoration-line:line-through">set</span> end</p></section>';

  it('reads and writes a data-words span', () => {
    const { slide } = compileSlide(html, { id: 's1' });
    const runs = (slide.children[0] as TextNode).runs;
    assert.deepEqual(runs[1]!.marks?.look, { 'font-family': 'Georgia', 'letter-spacing': '4px', 'text-decoration-line': 'line-through' });
    assert.match(serializeSlide(slide), /<span data-words style="font-family:Georgia;letter-spacing:4px;text-decoration-line:line-through">set<\/span>/);
  });

  it('drops the weight and slant a bold or italic mark takes over', () => {
    const marks = withMark({ look: { 'font-weight': '300', 'font-style': 'oblique', 'font-family': 'Georgia' } }, 'b', true);
    assert.deepEqual(marks?.look, { 'font-style': 'oblique', 'font-family': 'Georgia' });
    assert.deepEqual(withMark(marks, 'i', true)?.look, { 'font-family': 'Georgia' });
  });

  it('warns about a style a data-words span cannot keep', () => {
    const found = compileSlide('<section id="s1"><p><span data-words style="background:red;font-size:40px">x</span></p></section>', { id: 's1' }).diagnostics.map((d) => d.message);
    assert.ok(has(found, '<span data-words>'), found.join('\n'));
  });

  it('survives an edit in a deck written with classes', () => {
    const deck = createSourceDeck('.lead { font-size: 40px; }');
    const source = '<section id="s1" lang="he" dir="rtl"><p class="lead" lang="en" dir="ltr">One <span data-words style="font-family:Georgia">two</span></p><img class="pic" src="' + BLOB + '" alt="" data-alt="decorative"></section>';
    const read = readSourceSlide(source, deck, { id: 's1', lints: false });
    const edited = structuredClone(read.slide);
    const text = edited.children[0] as TextNode;
    text.runs = [{ text: 'Uno ' }, ...text.runs.slice(1)];
    const out = patchSourceSlide(source, read.slide, edited, deck, { id: 's1', index: 0 });
    assert.ok(out, 'the edit patches the source in place');
    assert.match(out, /<section id="s1" lang="he" dir="rtl">/);
    assert.match(out, /<p class="lead" lang="en" dir="ltr">Uno <span data-words style="font-family:Georgia">two<\/span><\/p>/);
    assert.match(out, /alt="" data-alt="decorative"/);
  });
});

describe('describing pictures', () => {
  const picture = (attrs: string): string => `<section id="s1"><img src="${BLOB}" ${attrs} style="width:400px;height:300px"></section>`;

  it('warns about a picture nobody described, but not about decoration or an empty frame', () => {
    assert.ok(has(warnings(picture('')), '<img> without alt — add a short description (alt="")'));
    assert.deepEqual(warnings(picture('alt="" data-alt="decorative"')), []);
    assert.deepEqual(warnings(picture('alt="A cat"')), []);
  });

  it('keeps decoration only with an empty alt and never on a clip', () => {
    const decorative = compileSlide(picture('alt="" data-alt="decorative"'), { id: 's1' }).slide.children[0] as ImageNode;
    assert.equal(decorative.decorative, true);
    assert.ok(isDecorative(decorative));
    const named = compileSlide(picture('alt="A cat" data-alt="decorative"'), { id: 's1' }).slide.children[0] as ImageNode;
    assert.equal(named.decorative, undefined);
    const clip = setVideo(decorative, { src: BLOB });
    assert.equal(clip.decorative, undefined);
    assert.equal(canBeDecorative(clip), false);
  });

  it('tells a file name from a description', () => {
    for (const name of ['IMG_2041.JPG', 'photo.png', 'Screenshot 2026-12-09 at 10.14.03.png', 'WhatsApp Image 2026-01-02 at 09.00.00.jpeg', 'clip.mov']) {
      assert.ok(altIsFileName(name), name);
    }
    for (const words of ['A cat on a mat', 'Team offsite.png in Lisbon', 'Revenue by quarter']) assert.equal(altIsFileName(words), false, words);
    assert.ok(isUndescribed({ kind: 'image', style: {}, src: BLOB }));
    assert.ok(isUndescribed({ kind: 'image', style: {}, src: BLOB, alt: 'DSC0042.jpg' }));
  });

  it('marks, unmarks and types alt text the way the panel does', () => {
    const image: ImageNode = { kind: 'image', style: {}, src: BLOB, alt: 'A cat' };
    const decorative = withDecorative(image, true);
    assert.deepEqual([decorative.alt, decorative.decorative], ['', true]);
    assert.deepEqual(withDecorative(decorative, false, 'A cat'), image);
    assert.equal(withTypedAlt(decorative, '   ').alt, undefined);
    assert.equal(withTypedAlt(image, 'x'.repeat(LIMITS.alt + 5)).alt?.length, LIMITS.alt);
  });

  it('keeps the description on disk when hiding a picture or drawing from readers', () => {
    const parse = (html: string) => compileSlide(html, { id: 's1' }).slide;
    for (const html of [picture('alt="Hill &amp; sea"'), '<section id="s1"><svg viewBox="0 0 8 8" aria-label="Hill &amp; sea"><path d="M0 0h8"/></svg></section>']) {
      const slide = parse(html);
      const node = slide.children[0] as ImageNode | SvgNode;
      assert.equal(node.alt, 'Hill & sea');
      const marked = withDecorative(node, true);
      assert.ok(isDecorative(marked));
      const saved = serializeSlide({ ...slide, children: [marked] });
      assert.match(saved, /data-alt="decorative" data-alt-kept="Hill &amp; sea"/);
      assert.doesNotMatch(saved, /aria-label/);
      const restored = withDecorative(parse(saved).children[0] as ImageNode | SvgNode, false);
      assert.equal(restored.alt, 'Hill & sea');
      const updated = serializeSlide({ ...slide, children: [withTypedAlt(restored, '"Bay" & hill')] });
      assert.doesNotMatch(updated, /data-alt/);
      assert.equal((parse(updated).children[0] as ImageNode | SvgNode).alt, '"Bay" & hill');
    }
  });

  it('removes stale decoration on replacement but keeps the description of a clip when replacing its cover', () => {
    const named: ImageNode = { kind: 'image', style: {}, src: BLOB, alt: 'Road', crop: { x: 10, y: 90, zoom: 2 } };
    const fresh = setImageSource(withDecorative(named, true), BLOB + '1');
    assert.deepEqual(fresh, { kind: 'image', style: {}, src: BLOB + '1' });
    const cover = setImageSource(setVideo(named, { src: BLOB, still: 'clip' }), BLOB + '2');
    assert.equal(cover.alt, 'Road');
    assert.equal(cover.video?.still, undefined);
    assert.equal(cover.crop, undefined);
    const blank = withDecorative({ ...named, alt: '' }, true);
    assert.equal(blank.altKept, '');
    assert.equal(withDecorative(blank, false).alt, undefined);
  });

  it('remembers a missing SVG description until one is entered', () => {
    const { slide, diagnostics } = compileSlide('<section id="s1"><svg data-alt="none" viewBox="0 0 8 8"><circle r="3"/></svg></section>', { id: 's1' });
    assert.ok(diagnostics.some(d => /aria-label/.test(d.message)));
    assert.match(serializeSlide(slide), /data-alt="none"/);
    const node = slide.children[0] as SvgNode;
    const updated = serializeSlide({ ...slide, children: [withTypedAlt(node, 'Disk')] });
    assert.match(updated, /aria-label="Disk"/);
    assert.doesNotMatch(updated, /data-alt=/);
    assert.match(serializeSlide({ ...slide, children: [withTypedAlt(node, '')] }), /data-alt="none"/);
  });

  it('forgets an empty or file-name alt and the decoration when the picture changes', () => {
    assert.deepEqual(forNewPicture({ kind: 'image', style: {}, src: BLOB, alt: '', decorative: true }), { kind: 'image', style: {}, src: BLOB });
    assert.equal(forNewPicture({ kind: 'image', style: {}, src: BLOB, alt: 'IMG_1.png' }).alt, undefined);
    assert.equal(forNewPicture({ kind: 'image', style: {}, src: BLOB, alt: 'The harbour' }).alt, 'The harbour');
  });
});

describe('tables', () => {
  it('holds 64 columns and lets a cell keep one line', () => {
    const cells = (tag: string, n: number): string => Array.from({ length: n }, (_, i) => `<${tag}>${i}</${tag}>`).join('');
    const { slide, diagnostics } = compileSlide(`<section id="s1"><table><tr>${cells('th', 64)}</tr><tr><td style="white-space:nowrap">a b c</td>${cells('td', 63)}</tr></table></section>`, { id: 's1' });
    assert.deepEqual(diagnostics.filter((d) => d.level === 'error'), []);
    assert.equal(LIMITS.tableColumns, 64);
    assert.match(serializeSlide(slide), /<td style="white-space:nowrap">a b c<\/td>/);
  });
});
