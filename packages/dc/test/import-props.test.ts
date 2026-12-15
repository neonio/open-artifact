import assert from 'node:assert/strict';
import { it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { checkDcFile } from '../src/check.ts';
import { renderTemplate, type RenderHost } from '../src/render.ts';
import { createLogicBase } from '../src/runtime/logic.ts';
import { parseTemplate } from '../src/template.ts';

type Props = Record<string, unknown>;
const emptyHost: RenderHost = {
  head: null, stamp: false, streaming: false, importComponent: () => null, globalComponent: () => null,
};

for (const tag of ['dc-import', 'x-import']) {
  const target = tag === 'dc-import' ? 'name="Detail"' : 'component-from-global-scope="Kit.Detail"';
  const mount = (attrs: string) => `<${tag} ${target} ${attrs} hint-size="390px,844px"></${tag}>`;

  function receive(attrs: string, values: Props): Props {
    let received: Props | undefined;
    const Base = createLogicBase(() => () => null);
    class Detail extends Base {
      override renderVals() {
        received = this.props;
        return {};
      }
    }
    renderToStaticMarkup(renderTemplate(parseTemplate(mount(attrs)), values, {
      ...emptyHost, importComponent: () => Detail, globalComponent: () => Detail,
    }));
    assert.ok(received);
    return received;
  }

  it(`${tag} spreads dc-props without converting objects or callbacks to strings`, () => {
    const item = { title: 'After Rain' };
    const onSave = (print: typeof item) => print.title;
    const props = receive('dc-props="{{ more }}"', { more: { item, onSave } });
    assert.equal(props.item, item);
    assert.equal(props.onSave, onSave);
    assert.equal(props.onSave(item), 'After Rain');
    assert.equal(Object.hasOwn(props, 'dcProps'), false);
  });

  it(`${tag} ignores non-object dc-props and only spreads own properties`, () => {
    for (const more of ['words', null, undefined, true, 1, () => false]) {
      assert.deepEqual(receive('dc-props="{{ more }}"', { more }), {});
    }
    const more = Object.assign(Object.create({ inherited: 1 }), JSON.parse('{"__proto__":{"other":true},"size":0}'));
    assert.deepEqual(receive('dc-props="{{ more }}"', { more }), { size: 0 });
  });

  it(`${tag} applies explicit attributes and dc-props in source order`, () => {
    const a = { id: 1 };
    const b = { id: 2 };
    const values = { a, more: { item: b, inStock: false } };
    const attrs = 'item="{{ a }}" in-stock="{{ true }}"';
    const spread = 'dc-props="{{ more }}"';
    assert.deepEqual(receive(`${attrs} ${spread}`, values), { item: b, inStock: false });
    assert.deepEqual(receive(`${spread} ${attrs}`, values), { item: a, inStock: true });
  });

  it(`check accepts dc-props on ${tag}`, () => {
    const file = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Prints</title>
<script src="./support.js"></script></head><body><x-dc>${mount('dc-props="{{ more }}"')}</x-dc>
<script type="text/x-dc" data-dc-script data-props='{"$preview":{"width":390,"height":844}}'>
class Component extends DCLogic { renderVals() { return { more: { item: { id: 1 } } }; } }
</script></body></html>`;
    assert.deepEqual(checkDcFile('Main.dc.html', file, { files: new Set(['Main.dc.html', 'Detail.dc.html']) }), []);
  });
}

it('dc-import renders content in the parent scope and exposes it to the child as children', () => {
  const child = parseTemplate('<section>{{ children }}</section>');
  const Base = createLogicBase(() => values => renderTemplate(child, values, emptyHost));
  const draw = (body: string, replace = false) => {
    class Panel extends Base {
      override renderVals() {
        if (body.trim()) assert.ok(Array.isArray(this.props.children));
        return replace ? { children: 'Local' } : { title: 'Panel' };
      }
    }
    const parent = parseTemplate(`<dc-import name="Panel" dc-props="{{ more }}">${body}</dc-import>`);
    return renderToStaticMarkup(renderTemplate(parent, { title: 'Prints', more: { children: 'Default' } }, {
      ...emptyHost, stamp: true, importComponent: () => Panel,
    }));
  };
  assert.match(draw(' <b>{{ title }}</b> on sale '), /<section><b>Prints<\/b> on sale <\/section>/);
  assert.match(draw('   '), /<section>Default<\/section>/);
  assert.match(draw('Passed', true), /<section>Local<\/section>/);
});
