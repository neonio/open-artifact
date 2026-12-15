import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { normalizeTokens, setThemedValue } from '@openartifactsai/design-system-core';
import { checkTokenChanges, planTokenChanges, referenceFile } from '../src/lib/token-edits.ts';

const book = {
  color: {
    themes: [{ id: 'light' }, { id: 'dark' }],
    tokens: [
      { name: 'brand', value: { light: '#fed', dark: '#210' } },
      { name: 'link', value: ' {--brand} ', usage: 'Anchors' },
      { name: 'tip', value: { light: '{brand}', dark: '#fff', print: '{brand}' }, source: 'custom' },
    ],
  },
  radius: { tokens: [{ name: 'r.1', value: '7px' }] },
  type: { groups: [{ name: 'Copy', styles: [{ name: 'body', fontSize: '18px' }] }] },
};

describe('dependent token edits', () => {
  it('checks the final length of a token or type style, including every renamed group member', () => {
    const edge = 'a'.repeat(64);
    for (const [family, name] of [['color', 'brand'], ['type', 'body']] as const) {
      const problem = (rename: string) => checkTokenChanges(book, family, [{ name, rename }]);
      assert.equal(problem(edge), null);
      assert.match(problem(edge + '1')!, /up to 64 characters/);
      assert.match(problem('')!, /needs a name/);
      assert.match(problem('name!')!, /letters, digits/);
    }
    assert.match(checkTokenChanges(book, 'color', [
      { name: 'brand', rename: 'a'.repeat(61) + '-50' },
      { name: 'link', rename: 'a'.repeat(61) + '-100' },
    ])!, /up to 64 characters/);
  });

  it('changes authored uses and definitions, preserves string and CSS escaping, and ignores prose', () => {
    const css = 'components/bundle.css';
    const ts = 'components/src/tile.ts';
    const files = new Map([
      [css, '@property --r\\.1 { syntax: "<length>" } .a { --r\\.1: 9px; width: var( --r.1 , 0); }'],
      [ts, 'const name = "--r.1", fallback = "var(--r\\\\.1)";'],
      ['README.md', 'r.1 `r.1` `--r.1` and `r.10`'],
      ['components/Row/preview.html', '<p class="rounded-[var(--r.1)]" style="width:var(--r.10)">Row</p>'],
      ['components/lib/kit.js', 'var(--r.1)'],
      ['components/Row/README.md', 'var(--r.1)'],
    ]);
    const plan = planTokenChanges(book, files, 'radius', [{ name: 'r.1', rename: 'rad.md' }]);
    assert.deepEqual(Object.keys(plan.files).sort(), [css, ts, 'README.md', 'tokens.json'].sort());
    assert.equal(plan.files[css], '@property --rad\\.md { syntax: "<length>" } .a { --rad\\.md: 9px; width: var( --rad\\.md , 0); }');
    assert.equal(plan.files[ts], 'const name = "--rad.md", fallback = "var(--rad\\\\.md)";');
    assert.equal(plan.files['README.md'], 'r.1 `rad.md` `--rad.md` and `r.10`');
    assert.equal(referenceFile('components/src/button.tsx'), true);
    assert.equal(referenceFile('components/Button/props.d.ts'), false);
    assert.equal(referenceFile('api/Button.md'), false);
  });

  it('keeps aliases readable across themes when deleting the original, and reports ambiguous references', () => {
    const files = new Map([['components/bundle.js', 'el.style.color = "var(--brand)";']]);
    const plan = planTokenChanges(book, files, 'color', [{ name: 'brand' }]);
    assert.deepEqual([...plan.stillUsed], ['brand']);
    assert.equal(plan.files['components/bundle.js'], undefined);
    const saved = JSON.parse(plan.files['tokens.json']!);
    assert.deepEqual(saved.color.tokens[0].value, { light: '#fed', dark: '#210' });
    assert.deepEqual(saved.color.tokens[1].value, { light: '#fed', dark: '#fff', print: '#fed' });
    assert.equal(saved.color.tokens[1].source, 'custom');
    assert.equal(book.color.tokens.length, 3);
  });

  it('follows inherited references when an author capitalized theme keys', () => {
    const palette = {
      color: { themes: ['Day', 'Night'], tokens: [
        { name: 'ink', value: { Day: '#120', Night: '#fed' } },
        { name: 'label', value: { Day: '{ink}' } },
      ] },
    };
    const result = planTokenChanges(palette, new Map(), 'color', [{ name: 'ink' }]);
    assert.deepEqual(JSON.parse(result.files['tokens.json']!).color.tokens[0].value, { Day: '#120', night: '#fed' });
  });

  it('inlines only an unambiguous value and leaves local overrides and fallbacks alone', () => {
    const file = 'components/Card/preview.html';
    const refs = new Map([[file, 'var(--r\\.1)solid var(--r.1, 0) var(--r.11)']]);
    const remove = () => planTokenChanges(book, refs, 'radius', [{ name: 'r.1' }]);
    assert.equal(remove().files[file], '7px solid var(--r.1, 0) var(--r.11)');
    refs.set('components/src/a.css', 'a{--r.1:2px}');
    assert.equal(remove().files[file], undefined);
    assert.deepEqual([...remove().stillUsed], ['r.1']);
  });

  it('refuses cross-family and within-batch collisions and changes a style shorthand', () => {
    assert.ok(checkTokenChanges(book, 'radius', [{ name: 'r.1', rename: 'brand' }]));
    assert.ok(checkTokenChanges(book, 'color', [{ name: 'brand', rename: 'a' }, { name: 'link', rename: 'a' }]));
    assert.ok(checkTokenChanges(book, 'color', [{ name: 'missing' }]));
    const css = 'components/bundle.css';
    const plan = planTokenChanges(book, new Map([[css, 'p { font: var(--text-body) }']]), 'type', [{ name: 'body', rename: 'copy' }]);
    assert.equal(plan.files[css], 'p { font: var(--text-copy) }');
    assert.equal(normalizeTokens(JSON.parse(plan.files['tokens.json']!)).tokens.groups[0]!.styles[0]!.name, 'copy');
  });

  it('keeps an unrecognized theme in a single-theme system', () => {
    const raw = { color: { themes: [{ id: 'day' }], tokens: [{ name: 'a', value: { day: '#123', print: '#abc' } }] } };
    assert.deepEqual(setThemedValue(raw, 'color', 'a', '#456', 'day'), {
      color: { themes: [{ id: 'day' }], tokens: [{ name: 'a', value: { day: '#456', print: '#abc' } }] },
    });
  });
});
