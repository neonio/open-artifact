import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseTemplate } from '../src/template.ts';
import { slotProp, splitSlots } from '../src/slots.ts';

const importOf = (source: string) => parseTemplate(source).elements[0]!;
const parts = (source: string) =>
  Object.fromEntries([...splitSlots(importOf(source))].map(([name, nodes]) => [name, nodes.map((node) => (node.type === 'element' ? `<${node.tag}>` : node.type === 'text' ? JSON.stringify(node.value) : '#'))]));

describe('named parts of an import (dc-slot)', () => {
  it('takes camelCase prop names and refuses the ones a slot can’t fill', () => {
    assert.equal(slotProp('footer-note'), 'footerNote');
    assert.equal(slotProp('icon'), 'icon');
    for (const name of ['children', 'key', 'style', 'class', 'on-click', 'onClick', 'constructor', '2nd', 'a b']) assert.equal(slotProp(name), '', name);
  });

  it('splits the children into content and parts, keeping a part’s inner spacing and trimming the content', () => {
    assert.deepEqual(parts('<x-import component-from-global-scope="Ui.Card"> <i dc-slot="icon">★</i> Title <b dc-slot="tags">a</b> <b dc-slot="tags">b</b> </x-import>'), {
      '': ['" Title "'],
      icon: ['<i>'],
      tags: ['<b>', '" "', '<b>'],
    });
  });

  it('lets a bare sc-if hold a part, and leaves imports without parts alone', () => {
    assert.deepEqual(Object.keys(parts('<x-import component-from-global-scope="Ui.Card"><sc-if value="{{ on }}"><i dc-slot="icon">★</i></sc-if>Hi</x-import>')), ['', 'icon']);
    assert.deepEqual(parts('<x-import component-from-global-scope="Ui.Card"> Hi <b>there</b> </x-import>'), { '': ['" Hi "', '<b>', '" "'] });
  });
});

describe('render: named parts', () => {
  it('hands each part to the component as a prop, without the dc-slot attribute', async () => {
    const { createElement } = await import('react');
    const { renderToStaticMarkup } = await import('react-dom/server');
    const { renderTemplate } = await import('../src/render.ts');
    const Card = (props: Record<string, unknown>) =>
      createElement('div', null, createElement('header', null, props.icon as never), createElement('p', null, props.children as never), createElement('footer', null, props.footerNote as never));
    const html = renderToStaticMarkup(
      renderTemplate(parseTemplate('<x-import component-from-global-scope="Ui.Card"><i dc-slot="icon">★</i> Pay {{ amount }} <small dc-slot="footer-note">Due {{ day }}</small><sc-if value="{{ no }}"><b dc-slot="badge">!</b></sc-if></x-import>'), { amount: '$5', day: 'Friday', no: false }, {
        importComponent: () => null,
        globalComponent: () => Card as never,
        head: null,
        stamp: false,
        streaming: false,
      }) as never,
    );
    assert.match(html, /<header><i>★<\/i><\/header><p> Pay \$5 <\/p><footer><small>Due Friday<\/small><\/footer>/);
    assert.doesNotMatch(html, /dc-slot|badge/);
  });
});
