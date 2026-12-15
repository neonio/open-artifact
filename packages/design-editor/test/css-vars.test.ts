import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveVars, setFromVariable, shownStyle, varNames } from '../src/lib/css-vars.ts';

describe('values set from variables', () => {
  it('replaces each variable by what the element sees, or its fallback', () => {
    const vars = { '--brand': '#1f6feb', '--gap': ' 12px ', '--unset': '' };
    assert.equal(resolveVars('var(--brand)', vars), '#1f6feb');
    assert.equal(resolveVars('var(--size, 24px)', vars), '24px');
    assert.equal(resolveVars('var(--unset, var(--gap))', vars), '12px');
    assert.equal(resolveVars('calc(var(--gap) * 2) var(--brand)', vars), 'calc(12px * 2) #1f6feb');
    assert.equal(resolveVars('var(--size, rgb(0, 0, 0))', vars), 'rgb(0, 0, 0)');
    assert.equal(resolveVars('var(--missing)', vars), null);
    assert.deepEqual(varNames('var(--a, var(--b)) var(--a)'), ['--a', '--b']);
  });

  it('shows the resolved value and keeps the written one as its source', () => {
    const { shown, sources } = shownStyle({ color: 'var(--brand)', 'font-size': 'var(--size, 24px)', margin: '0', width: 'var(--missing)' }, { '--brand': '#1f6feb' });
    assert.deepEqual(shown, { color: '#1f6feb', 'font-size': '24px', margin: '0', width: 'var(--missing)' });
    assert.deepEqual(sources, { color: 'var(--brand)', 'font-size': 'var(--size, 24px)' });
    assert.equal(setFromVariable('var(--brand)'), 'Set from var(--brand). A fixed value you enter replaces it');
  });
});
