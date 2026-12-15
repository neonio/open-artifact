import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseTemplate } from '../src/template.ts';

describe('render: code blocks and placed imports', () => {
  const draw = async (source: string, components: Record<string, unknown> = {}) => {
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { renderTemplate } = await import('../src/render.ts');
    return renderToStaticMarkup(
      renderTemplate(parseTemplate(source), {}, {
        importComponent: () => null,
        globalComponent: (path) => (components[path] as never) ?? null,
        head: null,
        stamp: false,
        streaming: false,
      }) as never,
    );
  };

  it('keeps the line breaks between inline elements of a code block, and its indents', async () => {
    const code = '<pre><b>const</b> a = 1;\n<b>const</b> b = 2;\n<i>log</i>(a)\n  <i>log</i>(b)</pre>';
    assert.equal(await draw(code), '<pre><b>const</b> a = 1;\n<b>const</b> b = 2;\n<i>log</i>(a)\n  <i>log</i>(b)</pre>');
  });

  it('drops a line break that only lays out a block whose elements sit on lines of their own', async () => {
    assert.equal(await draw('<pre><code>a</code>\n<code>b</code>\n<code>c</code></pre>'), '<pre><code>a</code><code>b</code><code>c</code></pre>');
    assert.equal(await draw('<pre><b>x</b>\n<i>y</i></pre>'), '<pre><b>x</b><i>y</i></pre>');
  });

  it('keeps a bare line break between inline elements of code, and spacing with spaces as written', async () => {
    assert.equal(await draw('<pre><b>a</b> x\n<b>b</b>\n<i>c</i> y</pre>'), '<pre><b>a</b> x\n<b>b</b>\n<i>c</i> y</pre>');
    assert.equal(await draw('<pre><b>a</b>\n  <i>b</i></pre>'), '<pre><b>a</b>\n  <i>b</i></pre>');
    assert.equal(await draw('<pre><b>a\n</b>\n<i>b</i> c</pre>'), '<pre><b>a\n</b><i>b</i> c</pre>');
    assert.equal(await draw('<pre><b>a<br></b>\n<i>b</i> c</pre>'), '<pre><b>a<br/></b><i>b</i> c</pre>');
  });

  it('ties a placed import’s inset and sides together so they are set again in written order', async () => {
    // React trims the values it sets, but compares them untrimmed: the tail only decides what is set again.
    const { importBoxStyle } = await import('../src/render.ts');
    const box = (style: string) => importBoxStyle(parseTemplate(`<x-import style="${style}"></x-import>`).elements[0]!, []);
    const first = box('inset: 0; top: 8px; width: 10px');
    assert.deepEqual(Object.keys(first), ['inset', 'top', 'width']);
    const tail = String(first.inset).slice(1);
    assert.match(tail, /^ [ \t]+$/);
    assert.equal(first.top, `8px${tail}`);
    assert.equal(first.width, '10px');
    assert.notEqual(String(box('inset: 4px; top: 8px').top), `8px${tail}`, 'another inset gives the sides another tail');
    assert.deepEqual(box('top: 8px; left: 2px'), { top: '8px', left: '2px' });
  });
});
