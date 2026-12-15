import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compileSlide, isSafeHref, isTextPicture, patchNodeStyle, serializeSlide } from '../src/index.ts';

const blob = '/_blob/' + 'a'.repeat(32);
const read = (body: string) => compileSlide(`<section id="sample">${body}</section>`, { id: 'sample', lints: false });

describe('pictures in letters', () => {
  it('tracks local assets and keeps the plain color for a fallback', () => {
    for (const src of [blob, 'project/ds/art/cover@2x.png']) {
      const result = read(`<h1 style="color:#402698;background:url(${src}) center / cover;background-clip:text">April</h1>`);
      assert.deepEqual(result.assets, [src]);
      const style = result.slide.children[0]!.style;
      assert.equal(style['-webkit-text-fill-color'], 'transparent');
      assert.equal(style.color, '#402698');
      assert.match(serializeSlide(result.slide), /background-clip:text/);
    }
  });

  it('drops a rejected source without making letters invisible', () => {
    for (const src of ['https://example.org/a.png', 'project/ds/brand/../cover.png', 'data:image/png;base64,??', 'file:///a.jpg']) {
      assert.equal(isTextPicture(src), false);
      const result = read(`<p style="background:url(${src});background-clip:text;-webkit-text-fill-color:transparent">Plan</p>`);
      assert.equal(result.slide.children[0]!.style['-webkit-text-fill-color'], undefined);
    }
    assert.equal(isTextPicture('data:image/png;base64,AQID'), true);
    assert.equal(isTextPicture('data:image/svg+xml;base64,' + 'a'.repeat(54000)), false);
  });

  it('keeps the color of the shape behind a filled label', () => {
    const original = read('<x-shape kind="rounded" style="position:absolute;left:30px;top:40px;width:200px;height:100px;background:#28649c"><p>Spring</p></x-shape>').slide;
    const changed = patchNodeStyle(original, [0], { background: `url(${blob}) center / contain`, 'background-clip': 'text', '-webkit-text-fill-color': 'transparent' });
    const result = compileSlide(serializeSlide(changed), { id: 'sample', lints: false });
    const shape = result.slide.children[0]!;
    assert.equal(shape.kind, 'shape');
    assert.equal(shape.style.background, '#28649c');
    assert.equal(shape.label?.style.background, `url(${blob}) center / contain`);
  });

  it('checks the whole target of a web link before committing it', () => {
    assert.equal(isSafeHref('http://example.org/x'), true);
    assert.equal(isSafeHref('https://example.org/ab\u0001cd'), false);
    assert.equal(isSafeHref('https://example.org/' + 'x'.repeat(2048)), false);
  });
});
