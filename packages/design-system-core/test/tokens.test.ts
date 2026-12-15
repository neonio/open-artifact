import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  assetKey,
  buildApiCards,
  buildManifest,
  checkDesignSystem,
  compileTokensCss,
  emptySystemIndex,
  listComponents,
  normalizeTokens,
  parseCardMarker,
} from '../src/index.ts';

const TOKENS = {
  name: 'Acme',
  color: {
    themes: [{ id: 'Light', name: 'Light' }, { id: 'dark', name: 'Dark' }],
    tokens: [
      { name: 'surface-100', value: { light: '#FBF7F1', dark: '#1d1a17' }, usage: 'Page background.' },
      { name: 'ink', value: { light: '#2b2118', dark: 'oklch(0.9 0.02 80)' } },
      { name: 'accent', value: '{ink}' },
      { name: 'loop-a', value: '{loop-b}' },
      { name: 'loop-b', value: '{loop-a}' },
      { name: 'evil', value: 'red; } body { background: url(x)' },
      { name: 'late', value: { dark: '#000' } },
    ],
  },
  type: {
    fonts: [{ family: 'Acme Sans', file: 'AcmeSans.woff2', weight: '300 800' }],
    families: { Sans: '"Acme Sans", system-ui, sans-serif', bad: 'x; }' },
    groups: [{ name: 'Text', family: 'sans', styles: [{ name: 'body', fontSize: 15, lineHeight: 1.4, fontWeight: 'bold' }, { name: 'bad', fontSize: 'huge' }] }],
  },
  spacing: { tokens: [{ name: 'space-1.5', value: '6px' }, { name: 'ink', value: '4px' }] },
  radius: { tokens: [{ name: 'radius-md', value: 8 }] },
  shadow: { tokens: [{ name: 'shadow-sm', value: { light: '0 1px 2px rgba(0,0,0,0.1)', dark: '0 1px 2px #000' } }] },
  zIndex: { tokens: [{ name: 'z-modal', value: 100 }] },
  motion: { duration: '200ms' },
};

describe('tokens', () => {
  const { tokens, notes } = normalizeTokens(TOKENS);

  it('validates, lowercases and resolves', () => {
    assert.deepEqual(tokens.themes.map((t) => t.id), ['light', 'dark']);
    assert.deepEqual(tokens.colors.map((t) => t.name), ['surface-100', 'ink', 'accent', 'late']);
    assert.equal(tokens.colors[0]!.resolved.light, '#fbf7f1');
    assert.equal(tokens.colors[2]!.resolved.dark, 'oklch(0.9 0.02 80)');
    assert.equal(tokens.colors[3]!.resolved.light, '#000', 'a later-theme-only value is borrowed for the first');
    assert.deepEqual(tokens.spacing.map((t) => t.name), ['space-1.5'], 'duplicate --ink dropped');
    assert.equal(tokens.radius[0]!.value, '8px');
    assert.deepEqual(Object.keys(tokens.families), ['sans']);
    assert.equal(tokens.groups[0]!.styles.length, 1);
    assert.equal(tokens.groups[0]!.styles[0]!.fontWeight, '700');
    assert.equal(tokens.fonts[0]!.file, 'fonts/AcmeSans.woff2');
    assert.equal(tokens.extras[0]!.title, 'Z index');
    assert.ok(notes.some((n) => n.message.includes('loop-a')));
    assert.ok(notes.some((n) => n.message.includes('evil')));
    assert.ok(notes.some((n) => n.message.includes('"motion"')));
  });

  it('inherits a group font for an empty style family and respects explicit font choices', () => {
    const families = { book: 'Georgia, serif', label: 'Arial, sans-serif' };
    const { tokens: normalized } = normalizeTokens({ type: { families, groups: [
      { name: 'Headings', family: 'book', styles: [
        { name: 'title', fontSize: 36, family: '', textTransform: 'uppercase' },
        { name: 'subtitle', fontSize: 24, family: '  ' },
        { name: 'tag', fontSize: 12, family: 'label' },
      ] },
      { name: 'Captions', family: 'Verdana, sans-serif', styles: [
        { name: 'caption', fontSize: 16, family: '' },
        { name: 'credit', fontSize: 12, family: 'system-ui' },
      ] },
    ] } });
    const css = compileTokensCss(normalized);
    for (const name of ['title', 'subtitle']) assert.ok(css.includes(`.${name} {\n  font-family: var(--font-book);`));
    assert.match(css, /\.tag \{\s+font-family: var\(--font-label\);/);
    assert.match(css, /\.caption \{\s+font-family: Verdana, sans-serif;/);
    assert.match(css, /\.credit \{\s+font-family: system-ui;/);
    const card = buildApiCards({ index: emptySystemIndex('Field notes'), tokens: normalized, files: new Map() })['api/tokens.md']!;
    assert.match(card, /`\.title` \| var\(--font-book\) \| 36px \| .*?uppercase/);
    assert.match(card, /`\.caption` \| Verdana, sans-serif/);
  });

  it('compiles tokens.css', () => {
    const css = compileTokensCss(tokens, { title: 'Acme' });
    assert.match(css, /^\/\* Acme — generated from tokens\.json \*\//);
    assert.match(css, /:root, \[data-theme="light"\] \{\n  --surface-100: #fbf7f1;/);
    assert.match(css, /--accent: var\(--ink\);/);
    assert.match(css, /\[data-theme="dark"\] \{\n  --surface-100: #1d1a17;\n  --ink: oklch\(0\.9 0\.02 80\);\n  --accent: var\(--ink\);/);
    assert.match(css, /--space-1\\\.5: 6px;/);
    assert.match(css, /--font-sans: "Acme Sans", system-ui, sans-serif;/);
    assert.match(css, /--text-body: 700 15px\/1\.4 var\(--font-sans\);/);
    assert.match(css, /\.body \{\s+font-family: var\(--font-sans\);\s+font-size: 15px;\s+line-height: 1\.4;\s+font-weight: 700;\s+letter-spacing: 0;/);
    assert.match(css, /@font-face \{ font-family: "Acme Sans"; src: url\("fonts\/AcmeSans\.woff2"\) format\("woff2"\); font-weight: 300 800;/);
    assert.doesNotMatch(css, /url\(x\)|body \{ background/);
  });

  it('keeps valid font features and ranges, and drops only a bad one', () => {
    const { tokens: read, notes: said } = normalizeTokens({
      type: {
        fonts: [
          { family: 'Acme Sans', file: 'AcmeSans.woff2', features: '"ss01" 1,"liga"  0, "tnum"', unicodeRange: 'u+0-7f, U+20ac, U+4??' },
          { family: 'Acme Mono', file: 'AcmeMono.woff2', features: 'ss01 1', unicodeRange: 'U+110000' },
          { family: 'Acme Icons', file: 'AcmeIcons.woff2', features: '"ss01" 1; } body {', unicodeRange: 'U+FF-10' },
        ],
      },
    });
    assert.deepEqual(read.fonts.map((font) => font.family), ['Acme Sans', 'Acme Mono', 'Acme Icons'], 'every face stays');
    assert.equal(read.fonts[0]!.features, '"ss01" 1, "liga" 0, "tnum"');
    assert.equal(read.fonts[0]!.unicodeRange, 'U+0-7F, U+20AC, U+4??');
    for (const font of read.fonts.slice(1)) {
      assert.equal(font.features, undefined);
      assert.equal(font.unicodeRange, undefined);
    }
    assert.equal(said.filter((n) => n.message.includes('features')).length, 2);
    assert.equal(said.filter((n) => n.message.includes('unicodeRange')).length, 2);

    const css = compileTokensCss(read);
    assert.match(css, /font-family: "Acme Sans";[^}]*font-feature-settings: "ss01" 1, "liga" 0, "tnum"; unicode-range: U\+0-7F, U\+20AC, U\+4\?\?; font-display: swap; \}/);
    assert.match(css, /font-family: "Acme Mono";[^}]*font-style: normal; font-display: swap; \}/);
    assert.doesNotMatch(css, /body \{/);
  });

  it('reports a bad font descriptor in check', () => {
    const files = new Map<string, string>([
      ['design-system.json', JSON.stringify(emptySystemIndex('Acme UI', new Date('2026-01-01T00:00:00Z')))],
      ['tokens.json', JSON.stringify({ type: { fonts: [{ family: 'Acme Sans', file: 'AcmeSans.woff2', unicodeRange: 'latin' }] } })],
      ['fonts/AcmeSans.woff2', ''],
    ]);
    const findings = checkDesignSystem(files).filter((finding) => finding.file === 'tokens.json');
    assert.ok(findings.some((finding) => finding.message.includes('unicodeRange')), JSON.stringify(findings));
    assert.ok(!findings.some((finding) => finding.message.includes('missing')), 'the face and its file are kept');
  });
});

describe('system', () => {
  const files = new Map<string, string>([
    ['design-system.json', JSON.stringify(emptySystemIndex('Acme UI', new Date('2026-01-01T00:00:00Z')))],
    ['tokens.json', JSON.stringify(TOKENS)],
    ['README.md', '# Acme\n\nHello.'],
    ['components/bundle.js', '/* @ds-bundle: {"format":4,"namespace":"AcmeUI","components":[{"name":"Button"}]} */\nwindow.AcmeUI = {};'],
    ['components/Button/preview.html', '<!-- @dsCard group="Actions" height=88 subtitle="Primary" -->\n<div id="root"></div>'],
    ['components/Button/README.md', '# Button\n\nTriggers an action. Use one per view.'],
    ['components/Badge/preview.html', '<div></div>'],
  ]);

  it('parses markers and lists components', () => {
    assert.deepEqual(parseCardMarker('<!-- @dsCard group="Actions" height=88 subtitle="Primary" -->'), { group: 'Actions', height: 88, subtitle: 'Primary' });
    const components = listComponents(files);
    assert.deepEqual(components.map((c) => c.name), ['Button', 'Badge']);
    assert.equal(components[0]!.summary, 'Triggers an action.');
  });

  it('keeps what code spans hold when a summary drops emphasis', async () => {
    const { firstSentence } = await import('../src/index.ts');
    assert.equal(firstSentence('# Grid\n\nSet `cols * 2` with **bold** and *soft* words.'), 'Set cols * 2 with bold and soft words.');
    assert.equal(firstSentence('Pass `snake_case` names, ***never*** __shout__.'), 'Pass snake_case names, never shout.');
    assert.equal(firstSentence('> Quoted ~~old~~ and 3 * 4 stays.'), 'Quoted old and 3 * 4 stays.');
    assert.equal(firstSentence('Escaped \\*marks\\* lose the backslash, \\<tags\\> and \\$5 keep it.'), 'Escaped *marks* lose the backslash, \\<tags> and \\$5 keep it.');
  });

  it('builds the manifest', () => {
    const manifest = buildManifest(JSON.parse(files.get('design-system.json')!), files);
    assert.equal(manifest.manifestVersion, 3);
    assert.equal(manifest.namespace, 'AcmeUI');
    assert.deepEqual(manifest.files, ['components/Button/README.md', 'components/bundle.js', 'tokens.css']);
    assert.deepEqual(manifest.components[0], { name: 'Button', group: 'Actions', summary: 'Triggers an action.' });
  });

  it('encodes asset keys', () => {
    assert.equal(assetKey('acme mark é.svg'), 'acme~20mark~20~c3~a9.svg');
  });

  it('checks the project', () => {
    const findings = checkDesignSystem(files);
    assert.ok(findings.some((f) => f.level === 'error' && f.message.includes('loop-a')));
    assert.ok(findings.filter((f) => f.level === 'error').every((f) => f.file === 'tokens.json'));
    assert.ok(findings.some((f) => f.file === 'components/Badge/preview.html' && f.message.includes('marker')));
  });
});

describe('generateSystemFiles', () => {
  it('writes every generated file and drops cards of removed components', async () => {
    const { emptySystemIndex, generateSystemFiles, USAGE_START } = await import('../src/index.ts');
    const files = new Map<string, string>([
      ['design-system.json', JSON.stringify({ ...emptySystemIndex('Acme UI'), namespace: 'Acme' })],
      ['tokens.json', JSON.stringify({ color: { themes: [{ id: 'light', name: 'Light' }], tokens: [{ name: 'accent', value: '#c2410c' }] } })],
      ['README.md', '# Acme UI\n\nRules.\n'],
      ['components/bundle.js', '/* @ds-bundle: {"format":1,"namespace":"Acme","components":[{"name":"Button"}]} */\nwindow.Acme = {};\n'],
      ['components/Button/preview.html', '<!-- @dsCard height=120 group="Actions" -->\n<div></div>\n'],
      ['api/components/Gone.md', 'stale'],
    ]);
    const out = generateSystemFiles({ files });
    assert.match(out['tokens.css'] ?? '', /--accent: #c2410c;/);
    assert.equal(JSON.parse(out['manifest.json'] ?? '{}').namespace, 'Acme');
    assert.equal(out['api/components/Gone.md'], null);
    assert.ok(Object.keys(out).some((path) => path.startsWith('api/components/Button')));
    assert.ok((out['README.md'] ?? '').startsWith('# Acme UI\n\nRules.'));
    assert.ok((out['README.md'] ?? '').includes(USAGE_START));
  });

  it('refreshes token values without changing the file headers or authored paragraphs', async () => {
    const { emptySystemIndex, generateSystemFiles } = await import('../src/index.ts');
    const lines = { 'tokens.css': '/* Ocean UI \u2014 generated from tokens.json */', 'api/tokens.md': '<!-- @generated by Ocean UI -->' };
    const files = new Map([
      ['design-system.json', JSON.stringify(emptySystemIndex('Ocean'))],
      ['tokens.json', JSON.stringify({ spacing: { tokens: [{ name: 'gutter', value: '12px' }] } })],
      ['README.md', 'Keep the margin on the binding side.\n'],
      ...Object.entries(lines).map(([name, line]): [string, string] => [name, line + '\r\nold\n']),
    ]);
    const changed = generateSystemFiles({ files });
    for (const [name, line] of Object.entries(lines)) {
      assert.ok(changed[name]?.startsWith(line + '\r\n'));
      assert.match(changed[name]!, /--gutter.*12px/);
      files.set(name, changed[name]!);
    }
    assert.ok(changed['README.md']?.startsWith(files.get('README.md')!));
    assert.deepEqual(generateSystemFiles({ files }), changed);
    const legacy = '# Tokens\n\nEvery token is a CSS custom property defined by `tokens.css`.\n\nold\n';
    files.set('api/tokens.md', legacy);
    assert.match(generateSystemFiles({ files })['api/tokens.md']!, /^# Tokens\n[\s\S]*--gutter.*12px/);
  });

  it('leaves authored files at token output paths in place and reports why', async () => {
    const { emptySystemIndex, generateSystemFiles, checkDesignSystem } = await import('../src/index.ts');
    const authored = { 'tokens.css': '/* Manual */\n/* generated from tokens.json */\nbody { color: red }\n', 'api/tokens.md': '# Usage\n<!-- @generated -->\nNotes.\n' };
    const files = new Map([['design-system.json', JSON.stringify(emptySystemIndex('Sea'))], ['tokens.json', '{}'], ...Object.entries(authored)]);
    const out = generateSystemFiles({ files });
    const findings = checkDesignSystem(files);
    for (const [file, value] of Object.entries(authored)) {
      assert.equal(out[file] ?? files.get(file), value);
      assert.ok(findings.some((finding) => finding.file === file && finding.level === 'warning'));
    }
  });

  it('lists the brand book’s further pages in the Index, before the components', async () => {
    const { emptySystemIndex, generateSystemFiles } = await import('../src/index.ts');
    const files = new Map<string, string>([
      ['design-system.json', JSON.stringify({ ...emptySystemIndex('Acme UI'), namespace: 'Acme' })],
      ['README.md', '# Acme UI\n'],
      ['docs/voice.md', '# Voice\n'],
      ['docs/motion.md', '# Motion\n'],
      ['components/bundle.js', '/* @ds-bundle: {"format":1,"namespace":"Acme","components":[{"name":"Button"}]} */\nwindow.Acme = {};\n'],
      ['components/Button/preview.html', '<!-- @dsCard height=120 -->\n<div></div>\n'],
    ]);
    const readme = generateSystemFiles({ files })['README.md'] ?? '';
    const line = readme.split('\n').find((text) => text.startsWith('- Guidelines'));
    assert.ok(line);
    assert.ok(line.includes('`docs/motion.md` · `docs/voice.md`'));
    assert.ok(readme.indexOf('- Guidelines') < readme.indexOf('api/components/Button.md'));
    assert.ok(readme.indexOf('api/tokens.md') < readme.indexOf('- Guidelines'));
  });

  it('names what fits of the guidelines and counts the rest', async () => {
    const { guidelinesLine, GUIDELINES_LINE_ROOM } = await import('../src/index.ts');
    const paths = Array.from({ length: 60 }, (_, n) => `docs/page-${String(n).padStart(2, '0')}.md`);
    const line = guidelinesLine(paths);
    assert.match(line, / · \d+ more not named here$/);
    assert.ok(line.length < GUIDELINES_LINE_ROOM + 40);
    assert.equal(guidelinesLine([`docs/${'x'.repeat(700)}.md`]), '1 page not named here');
  });

  it('names the stylesheets bundle.css imports and the files they load', async () => {
    const { importedStylesheets } = await import('../src/index.ts');
    const files = new Map<string, string>([
      ['components/bundle.css', '/* @import "skipped.css"; */\n@import "./base.css";\n@import url("https://cdn.example/x.css");\n.a{}'],
      ['components/base.css', '@import "../theme/colors.css";\n@font-face{src:url(../fonts/Inter.woff2)}'],
      ['theme/colors.css', '.b{background:url("../assets/Brand/bg.png")}'],
      ['fonts/Inter.woff2', ''],
      ['assets/Brand/bg.png', ''],
      ['components/skipped.css', ''],
    ]);
    assert.deepEqual(importedStylesheets(files), {
      sheets: ['components/base.css', 'theme/colors.css'],
      named: ['fonts/Inter.woff2', 'assets/Brand/bg.png'],
    });
    assert.deepEqual(importedStylesheets(new Map([['components/bundle.css', '.a{}']])), { sheets: [], named: [] });
  });

  it('generates nothing without a readable index', async () => {
    const { generateSystemFiles } = await import('../src/index.ts');
    assert.deepEqual(generateSystemFiles({ files: new Map([['design-system.json', '{']]) }), {});
  });
});

describe('published design systems', () => {
  it('edits a legacy palette without losing its other tokens or theme overrides', async () => {
    const { setThemedValue, renameEntry } = await import('../src/index.ts');
    const raw = {
      color: { themes: ['Light', 'dark'], groups: [{ tokens: [{ name: 'ink', value: '#111' }, { name: 'text', value: '{--ink}' }] }] },
      radius: { tokens: [{ name: 'pill', value: 'full' }] },
      motion: { tokens: [{ name: 'fast', value: 125 }] },
    };
    const edited = renameEntry(setThemedValue(raw, 'color', 'ink', '#fff', 'dark'), 'color', 'ink', 'fg');
    const { tokens } = normalizeTokens(edited);
    assert.deepEqual(tokens.colors.map((c) => c.name), ['fg', 'text']);
    assert.deepEqual(tokens.colors[1]?.resolved, { light: '#111', dark: '#fff' });
    assert.equal(tokens.radius[0]?.value, '9999px');
    assert.equal(tokens.extras[0]?.tokens[0]?.value, '125ms');
  });

  it('combines encoded groups, physical files and uploads into one catalogue', async () => {
    const { normalizeSystemIndex, listAssets, generateSystemFiles } = await import('../src/index.ts');
    const name = '品牌 Logos';
    const key = assetKey(name);
    const record = (name: string) => ({ name, blob: '0123456789abcdef0123456789abcdef', size: 8, type: 'image/svg+xml' });
    const index = normalizeSystemIndex({ ...emptySystemIndex('Acme'), groups: [key], assetGroups: {
      [key]: { order: ['logo.svg', 'alt.svg'], files: { 'logo.svg': record('logo.svg'), 'alt.svg': record('alt.svg') } },
    } });
    const files = new Map([['design-system.json', JSON.stringify(index)], [`assets/${name}/logo.svg`, '<svg/>'], ['components/index.d.ts', 'export type IconName = "close" | "menu";']]);
    const groups = listAssets(index, files.keys());
    assert.equal(groups.length, 1);
    assert.equal(groups[0]?.name, name);
    assert.deepEqual(groups[0]?.items.map((item) => item.path ?? item.blob), [`assets/${name}/logo.svg`, record('').blob]);
    const generated = generateSystemFiles({ files });
    assert.match(generated['api/assets/Logos.md']!, /logo\.svg/);
    assert.match(generated['api/icons.md']!, /menu/);
    assert.deepEqual(JSON.parse(generated['manifest.json']!).assetGroups[0].files, [{ path: `assets/${name}/alt.svg`, id: record('').blob }]);
  });

  it('rejects unreadable token maps even when the document is valid JSON', () => {
    const files = new Map([['design-system.json', JSON.stringify(emptySystemIndex('Acme'))], ['tokens.json', '{"color":{"accent":{"$value":"#123"}}}']]);
    assert.ok(checkDesignSystem(files).some((f) => f.file === 'tokens.json' && f.level === 'error'));
  });
});
