import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readCalcDeclarations } from '../src/calc-declarations.ts';

const read = (script: string): Record<string, string[]> => Object.fromEntries(readCalcDeclarations(script));

describe('calc declarations', () => {
  it('reads only the inputs each declaration lists itself', () => {
    const script = `
      dash.calc('constant', {fn: () => 42});
      const chart = {inputs: ['display-only']};
      dash.calc("derived", {
        description: 'Sum',
        fn: (constant) => { const s = "} ]"; return [constant].map((x) => x / 2); },
        inputs: ['constant', \`missing\`],
      });`;
    assert.deepEqual(read(script), { constant: [], derived: ['constant', 'missing'] });
  });

  it('reads inputs that come after a long function', () => {
    const body = Array.from({ length: 80 }, (_, i) => `const v${i} = rows.length * ${i};`).join('\n');
    assert.deepEqual(read(`dash.calc('long', {fn: (rows) => { ${body} return v1; }, inputs: ['rows']});`), { long: ['rows'] });
  });

  it('passes over comments, regular expressions and templates', () => {
    const script = `
      // dash.calc('commented', {inputs: ['x']});
      /* dash.calc('blocked', {inputs: ['y']}) */
      const re = /dash\\.calc\\('fake'/g;
      const t = \`dash.calc('templated', {inputs: ['z']}) \${ {a: 1}.a }\`;
      dash['calc']('real', {inputs: ['a', "b"], fn: (a, b) => a / b});`;
    assert.deepEqual(read(script), { real: ['a', 'b'] });
  });

  it('gives no inputs where the page decides them as it runs', () => {
    const script = `
      dash.calc('spread', {inputs: ['a'], ...extra});
      dash.calc('computed', {inputs: ['a'], [key]: 1});
      dash.calc('named', {['inputs']: ['b']});
      dash.calc('built', {inputs: ids});
      dash.calc('mixed', {inputs: ['c', other, 'd']});
      dash.calc('spec', spec);
      dash.calc(name, {inputs: ['e']});
      other.dash.calc('nested', {inputs: ['f']});`;
    assert.deepEqual(read(script), { spread: [], computed: [], named: ['b'], built: [], mixed: ['c', 'd'], spec: [] });
  });
});
