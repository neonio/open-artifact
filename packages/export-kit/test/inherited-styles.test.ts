/**
 * Which inherited values a standalone copy of a page must say: a value equal to the parent's is left out only where
 * the copy, drawn without the page's stylesheets, would inherit it — not where the browser's own stylesheet sets it on
 * the tag.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { INHERITED, makeTagRules, PROBE_VALUES, probeCss, saysInherited, setByTag, type ProbeResult } from '../src/inherited-styles.ts';

/**
 * A stand-in for the browser: its own stylesheet as declarations per tag (values computed against the parent where
 * they are relative), applied over the probe parent's values as a browser would.
 */
const SHEET: Record<string, Record<string, (parent: string) => string>> = {
  h2: { 'font-size': (p) => `${parseFloat(p) * 1.5}px`, 'font-weight': () => '700' },
  th: { 'font-weight': () => '700', 'text-align': () => '-internal-center' },
  a: { color: () => 'rgb(0, 0, 238)' },
  strong: { 'font-weight': (p) => (Number(p) < 600 ? '700' : '900') },
  code: { 'font-family': () => 'monospace' },
  pre: { 'font-family': () => 'monospace', 'white-space-collapse': () => 'preserve', 'text-wrap-mode': () => 'nowrap' },
  // A control: values that may equal a parent's default (black, `normal`) are still the browser's own.
  button: { color: () => 'rgb(0, 0, 0)', 'letter-spacing': () => 'normal', 'font-size': () => '13.3333px', 'text-align': () => 'center', 'text-wrap-mode': () => 'wrap' },
};

/** The computed values of the probe parent styled with `css`, and of a `tag` in it. */
function fakeProbe(parentTag: string, tag: string, css: string): ProbeResult {
  const parent = new Map<string, string>();
  for (const decl of css.split('; ')) {
    const at = decl.indexOf(': ');
    parent.set(decl.slice(0, at), decl.slice(at + 2));
  }
  const child = new Map(parent);
  for (const [name, value] of Object.entries(SHEET[tag] ?? {})) child.set(name, value(parent.get(name) ?? ''));
  // `ul ul`: a nested list's own marker.
  if (parentTag === 'ul' && tag === 'ul') child.set('list-style-type', 'circle');
  return { parent, child };
}

describe('inherited values a page copy must say', () => {
  it('has two different probe values for every inherited longhand it checks', () => {
    for (const [name, [a, b]] of Object.entries(PROBE_VALUES)) assert.notEqual(a, b, name);
    const unprobed = [...INHERITED].filter((name) => !(name in PROBE_VALUES));
    assert.deepEqual(unprobed.sort(), ['font-variant', 'list-style-image', 'text-wrap', 'white-space'], 'shorthands and a property the browser never sets');
    assert.match(probeCss(0), /font-weight: 300/);
    assert.match(probeCss(1), /font-weight: 500/);
  });

  const rules = makeTagRules(fakeProbe);

  it('finds what the browser sets on h2, th, a, strong, code and button, and nothing on a div', () => {
    assert.deepEqual([...rules('div', 'h2')].sort(), ['font-size', 'font-weight']);
    assert.deepEqual([...rules('div', 'th')].sort(), ['font-weight', 'text-align']);
    assert.deepEqual([...rules('div', 'a')], ['color']);
    assert.deepEqual([...rules('div', 'strong')], ['font-weight']);
    assert.deepEqual([...rules('div', 'code')], ['font-family']);
    assert.deepEqual([...rules('div', 'button')].sort(), ['color', 'font-size', 'letter-spacing', 'text-align', 'text-wrap-mode'], 'a value with two choices is caught by one of the two probes');
    assert.deepEqual([...rules('div', 'div')], []);
    assert.deepEqual([...rules('div', 'span')], []);
  });

  it('asks again in the parent the tag has in the copy', () => {
    assert.ok(!rules('div', 'ul').has('list-style-type'));
    assert.ok(rules('ul', 'ul').has('list-style-type'));
  });

  it('says a value equal to the parent’s only where the tag would not inherit it', () => {
    const cases: [tag: string, name: string, value: string, parent: string, says: boolean][] = [
      ['h2', 'font-weight', '400', '400', true],
      ['h2', 'font-weight', '700', '400', true],
      ['h2', 'font-size', '16px', '16px', true],
      ['h2', 'color', 'rgb(0, 0, 0)', 'rgb(0, 0, 0)', false],
      ['th', 'font-weight', '400', '400', true],
      ['th', 'text-align', 'start', 'start', true],
      ['th', 'color', 'rgb(1, 1, 1)', 'rgb(2, 2, 2)', true],
      ['a', 'color', 'rgb(20, 20, 20)', 'rgb(20, 20, 20)', true],
      ['a', 'font-weight', '400', '400', false],
      ['strong', 'font-weight', '400', '400', true],
      ['strong', 'font-style', 'normal', 'normal', false],
      ['code', 'font-family', 'Inter', 'Inter', true],
      ['code', 'font-size', '14px', '14px', false],
      ['button', 'color', 'rgb(0, 0, 0)', 'rgb(0, 0, 0)', true],
      ['button', 'letter-spacing', '2px', '2px', true],
      ['button', 'font-family', 'Inter', 'Inter', false],
      ['span', 'font-weight', '400', '400', false],
      ['span', 'font-weight', '700', '400', true],
    ];
    for (const [tag, name, value, parent, says] of cases) {
      assert.equal(saysInherited(name, value, parent, rules('div', tag)), says, `${tag} ${name}: ${value} under ${parent}`);
    }
  });

  it('only probes a pair once', () => {
    let asked = 0;
    const counted = makeTagRules((p, t, css) => {
      asked++;
      return fakeProbe(p, t, css);
    });
    counted('div', 'h2');
    counted('div', 'h2');
    assert.equal(asked, 2, 'two probes, the first time only');
  });

  it('reads a property missing from a probe as unset on both sides', () => {
    const empty = new Map<string, string>();
    assert.deepEqual([...setByTag([{ parent: empty, child: empty }])], []);
  });
});
