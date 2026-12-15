import { strict as assert } from 'node:assert';
import { it } from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { parseTemplate } from '../src/template.ts';
import { renderTemplate } from '../src/render.ts';
import { defaultProps, parseProps } from '../src/props.ts';
import { evaluateHole, parseHole } from '../src/holes.ts';

const draw = (html: string, inputs: Record<string, unknown>, streaming = false) =>
  renderToStaticMarkup(renderTemplate(parseTemplate(html), inputs, {
    stamp: false, streaming, importComponent: () => null, globalComponent: () => null, head: null,
  }));

it('applies defaults without requiring a visible control, including false and zero', () => {
  const props = parseProps('{"count":{"default":0},"active":{"editor":null,"default":false},"tags":{"default":[]}}');
  assert.ok(props.ok);
  assert.deepEqual(defaultProps(props.props), { count: 0, active: false, tags: [] });
});

it('looks up indexed values in conditions without executing template code', () => {
  const scope = [{ row: 1 }, { cells: [{}, { key: 4 }] }];
  const at = (expr: string) => evaluateHole(parseHole(expr), scope);
  assert.equal(at('cells[row].key'), 4);
  assert.equal(at('!(cells[row].key !== 4)'), true);
  assert.equal(at("cells[1].key == '4'"), true);
  assert.equal(at('cells[row].key === "4"'), false);
  assert.equal(at('cells[9].key'), undefined);
  for (const invalid of ['fn()', 'row + 1', 'cells[row', '!(row', 'row = 1', 'row >= 0', '!'.repeat(20000)]) {
    assert.equal(parseHole(invalid).kind, 'invalid');
  }
});

it('keeps repeated SVG labels inside text and maps attributes to their namespaces', () => {
  const html = draw(`<svg viewBox="0 0 80 24">
    <text xml:lang="en"><sc-if value="{{!off}}"><sc-for list="{{cells}}" as="cell">{{cell.name}}</sc-for></sc-if></text>
    <use xlink:href="#mark" xlink:title="Mark" stroke-width="2"></use></svg>`, { cells: [{ name: 'NE' }, { name: 'SW' }], off: false });
  assert.match(html, /<text xml:lang="en"><tspan>NE<\/tspan><tspan>SW<\/tspan><\/text>/);
  assert.match(html, /xlink:href="#mark" xlink:title="Mark" stroke-width="2"/);
});

it('uses hints only while a board is arriving and never substitutes for false, zero or an empty list', () => {
  const html = '<sc-if value="{{ready}}" hint-placeholder-val="{{true}}"><b>Header</b></sc-if><sc-for list="{{rows}}" hint-placeholder-count="2"><p>{{$index}}</p></sc-for>';
  assert.equal(draw(html, {}), '');
  assert.equal(draw(html, {}, true), '<b>Header</b><p>0</p><p>1</p>');
  assert.equal(draw(html, { ready: false, rows: [] }, true), '');
  assert.equal(draw(html, { ready: 0, rows: [] }, true), '');
});

it('keeps whole values typed, combines adjacent fields, and omits booleans from textarea text', () => {
  const html = draw('<textarea data-id="{{a}}{{b}}" data-label="{{a}} / {{b}}" aria-hidden="{{on}}">{{on}}{{a}}&#13;&#10;{{b}}</textarea>', { a: 0, b: 'Z', on: true });
  assert.match(html, /data-id="0Z" data-label="0 \/ Z" aria-hidden="true">0\nZ<\/textarea>/);
});
