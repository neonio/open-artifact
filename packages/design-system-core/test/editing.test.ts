import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  addEntry,
  buildApiCards,
  clearThemeOverride,
  contrastPairs,
  contrastRatio,
  emptySystemIndex,
  familyEntries,
  normalizeTokens,
  parseHex,
  componentProps,
  readProps,
  removeEntry,
  renameEntry,
  setThemedValue,
  stripUsageBlock,
  updateStyle,
  withUsageBlock,
  USAGE_START,
} from '../src/index.ts';

const RAW = {
  meta: { source: 'github' },
  color: {
    themes: [{ id: 'light', name: 'Light' }, { id: 'dark', name: 'Dark' }],
    tokens: [
      { name: 'bg', value: { light: '#ffffff', dark: '#111111' }, usage: 'Page.' },
      { name: 'text', value: '#222222', extra: 1 },
      { name: 'link', value: '{text}' },
    ],
  },
  type: { fonts: [], families: { sans: 'system-ui' }, groups: [{ name: 'Body', family: 'sans', styles: [{ name: 'body', fontSize: 16 }] }] },
};

describe('raw token edits', () => {
  it('inserts into ordered scales after ties without sorting the author\u2019s list', () => {
    const add = (family: string, values: unknown[], value: string) => {
      const tokens = values.map((value, i) => ({ name: 'step-' + i, value }));
      return familyEntries(addEntry({ [family]: { tokens } }, family, { name: 'new', value }), family).map((entry) => entry.name);
    };
    assert.deepEqual(add('spacing', [0, '50%', '0.5rem', '1em'], '8px'), ['step-0', 'step-1', 'step-2', 'new', 'step-3']);
    assert.deepEqual(add('radius', ['1rem', '4px', 0], '6px'), ['step-0', 'new', 'step-1', 'step-2']);
    assert.deepEqual(add('spacing', [1, 12, 3], '2px'), ['step-0', 'step-1', 'step-2', 'new']);
    assert.deepEqual(add('radius', ['4px', '20%', '60%'], '50%'), ['step-0', 'step-1', 'new', 'step-2']);
    assert.deepEqual(add('duration', ['10px', '20px'], '4px'), ['step-0', 'step-1', 'new']);
  });

  it('sets one theme of a single value and collapses an agreeing map', () => {
    const split = setThemedValue(RAW, 'color', 'text', '#eeeeee', 'dark');
    assert.deepEqual(familyEntries(split, 'color')[1]!.value, { light: '#222222', dark: '#eeeeee' });
    assert.equal(familyEntries(split, 'color')[1]!.extra, 1, 'unknown fields survive');
    const back = setThemedValue(split, 'color', 'text', '#222222', 'dark');
    assert.equal(familyEntries(back, 'color')[1]!.value, '#222222');
    assert.deepEqual((RAW.color.tokens[1] as { value: unknown }).value, '#222222', 'input not mutated');
  });

  it('edits and clears secondary overrides by theme ID while preserving unrelated authored keys', () => {
    const raw = { color: { themes: ['Light', 'Dark'], tokens: [{ name: 'line', value: { Light: '#aaa', DARK: '#111', Print: '#444' } }] } };
    const changed = setThemedValue(raw, 'color', 'line', '#fff', 'dark');
    assert.deepEqual(familyEntries(changed, 'color')[0]!.value, { Light: '#aaa', DARK: '#fff', Print: '#444' });
    const cleared = clearThemeOverride(changed, 'color', 'line', 'dark');
    assert.deepEqual(familyEntries(cleared, 'color')[0]!.value, { Light: '#aaa', Print: '#444' });
    assert.deepEqual(normalizeTokens(cleared).tokens.colors[0]!.resolved, { light: '#aaa', dark: '#aaa' });
    assert.equal(clearThemeOverride(cleared, 'color', 'line', 'dark'), cleared);
    const borrowed = { color: { themes: ['Day', 'Night'], tokens: [{ name: 'line', value: { Night: '#123' } }] } };
    assert.equal(familyEntries(clearThemeOverride(borrowed, 'color', 'line', 'night'), 'color')[0]!.value, '#123');
  });

  it('renames a token and its aliases', () => {
    const next = renameEntry(RAW, 'color', 'text', 'ink');
    assert.deepEqual(familyEntries(next, 'color').map((e) => [e.name, e.value]), [
      ['bg', { light: '#ffffff', dark: '#111111' }],
      ['ink', '#222222'],
      ['link', '{ink}'],
    ]);
    assert.deepEqual(next.meta, { source: 'github' });
  });

  it('adds, removes and edits styles', () => {
    const added = addEntry({}, 'spacing', { name: 'space-1', value: '4px' });
    assert.deepEqual(added, { spacing: { tokens: [{ name: 'space-1', value: '4px' }] } });
    assert.equal(familyEntries(removeEntry(added, 'spacing', 'space-1'), 'spacing').length, 0);
    const styled = updateStyle(RAW, 'body', { fontSize: '17px', usage: undefined });
    const { tokens } = normalizeTokens(styled);
    assert.equal(tokens.groups[0]!.styles[0]!.fontSize, '17px');
  });
});

describe('contrast', () => {
  it('computes WCAG ratios', () => {
    assert.equal(Math.round(contrastRatio(parseHex('#000')!, parseHex('#fff')!)), 21);
    assert.ok(Math.abs(contrastRatio(parseHex('#777777')!, parseHex('#ffffff')!) - 4.48) < 0.01);
  });

  it('pairs text and on- tokens with backgrounds', () => {
    const pairs = contrastPairs(['bg', 'surface-1', 'text', 'text-muted', 'primary', 'on-primary', 'border']);
    assert.deepEqual(pairs[0], { foreground: 'on-primary', background: 'primary', large: false });
    assert.ok(pairs.some((p) => p.foreground === 'text-muted' && p.background === 'surface-1'));
    assert.ok(!pairs.some((p) => p.foreground === 'border'));
  });
});

describe('props', () => {
  it('reads a props interface with docs and defaults', () => {
    const dts = `import type { ReactNode } from 'react';
export interface ButtonProps {
  /** Visual weight. @default 'primary' */
  variant?:
    | 'primary'
    | 'secondary';
  /**
   * Label.
   */
  children: ReactNode;
  onClick?: (event: { x: number; y: number }) => void;
}
export declare function Button(props: ButtonProps): JSX.Element;`;
    const props = readProps(dts, 'Button');
    assert.deepEqual(props?.map((p) => [p.name, p.optional, p.doc ?? null]), [
      ['variant', true, 'Visual weight.'],
      ['children', false, 'Label.'],
      ['onClick', true, null],
    ]);
    assert.equal(props?.[0]!.defaultValue, "'primary'");
    assert.equal(props?.[2]!.type, '(event: { x: number; y: number }) => void');
  });

  it('falls back to the shared index.d.ts, matching only the named props', () => {
    const files = new Map([
      ['components/index.d.ts', 'export interface CardProps { title: string }\nexport interface ButtonProps { label: string; size?: "s" | "m" }'],
    ]);
    const read = (path: string): string | undefined => files.get(path);
    assert.deepEqual(componentProps(read, 'Button')?.props?.map((p) => p.name), ['label', 'size']);
    assert.equal(componentProps(read, 'Button')?.path, 'components/index.d.ts');
    assert.equal(componentProps(read, 'Badge'), null);
    files.set('components/Button/Button.d.ts', 'export interface ButtonProps { own: boolean }');
    assert.deepEqual(componentProps(read, 'Button')?.props?.map((p) => p.name), ['own']);
  });
});

describe('generated files', () => {
  it('keeps one usage block at the end of the README', () => {
    const once = withUsageBlock('# Acme\n\nRules.\n', 'Block one');
    const twice = withUsageBlock(once, 'Block two');
    assert.equal(twice.split(USAGE_START).length, 2);
    assert.ok(twice.includes('Block two') && !twice.includes('Block one'));
    assert.equal(stripUsageBlock(twice), '# Acme\n\nRules.\n');
  });

  it('finds the usage block a README generated before the rename has, and writes it between the new markers', () => {
    const older = '# Acme\n\nRules.\n\n<!-- open-artifact:usage (generated, do not edit) -->\nOld block\n<!-- /open-artifact:usage -->\n\nAfter.\n';
    assert.equal(stripUsageBlock(older), '# Acme\n\nRules.\n\nAfter.\n');
    const next = withUsageBlock(older, 'New block');
    assert.ok(!next.includes('Old block') && !next.includes('open-artifact:usage'));
    assert.equal(next.split(USAGE_START).length, 2);
    assert.ok(next.includes('New block'));
  });

  it('keeps author notes when both generated sections are present or a marker is unfinished', () => {
    const prose = '# Acme\n\n## Index\n\nThe author keeps this.\n';
    const section = '## Consuming this system (generated \u2014 do not edit)\n';
    const mixed = withUsageBlock(prose, section + '\nObsolete.') + '\n---\n\n' + section + '\nStale.\n';
    const changed = withUsageBlock(mixed.replace(/\n/g, '\r\n'), section + '\nFresh.');
    assert.equal(changed.split(section).length, 2);
    assert.ok(!changed.includes('Stale.') && !changed.includes('Obsolete.'));
    assert.equal(stripUsageBlock(changed).replace(/\r\n/g, '\n'), prose);
    const incomplete = prose + '\n' + USAGE_START + '\nKeep the rest.\n';
    assert.equal(stripUsageBlock(incomplete), incomplete);
    assert.equal(stripUsageBlock(withUsageBlock(incomplete, 'New.')), incomplete);
    const example = prose + '\n~~~markdown\n' + mixed + '~~~\n';
    assert.equal(stripUsageBlock(withUsageBlock(example, 'New.')), example);
    const typing = prose + '\n~~~js\nconst x = 3;\n';
    const built = withUsageBlock(typing, section + '\n~~~html\n<p>hello</p>\n~~~');
    assert.equal(stripUsageBlock(built), typing);
    assert.equal(withUsageBlock(built, 'Next.'), withUsageBlock(typing, 'Next.'));
  });

  it('writes token and component cards', () => {
    const files = new Map([
      ['components/bundle.js', '/* @ds-bundle: {"format":1,"namespace":"Acme","components":[{"name":"Button"}]} */\nwindow.Acme={};'],
      ['components/Button/README.md', '# Button\n\nThe main action.'],
      ['components/Button/Button.d.ts', 'export interface ButtonProps { /** Size. */ size?: "s" | "m"; }'],
    ]);
    const cards = buildApiCards({ index: emptySystemIndex('Acme'), tokens: normalizeTokens(RAW).tokens, files });
    assert.deepEqual(Object.keys(cards).sort(), ['api/README.md', 'api/components/Button.md', 'api/tokens.md']);
    assert.match(cards['api/components/Button.md']!, /window\.Acme/);
    assert.match(cards['api/components/Button.md']!, /\| `size\?` \| `"s" \\\| "m"` \|  \| Size\. \|/);
    assert.match(cards['api/tokens.md']!, /`--link`/);
  });
});
