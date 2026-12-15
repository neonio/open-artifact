import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import * as ts from 'typescript';
import { dictionaryFor, formatLabel, languages, matchLanguage } from '@openartifactsai/ui/language';
import { SHRINK_WORDS } from '@openartifactsai/editor-kit/video-shrink';
import { ANNOTATE_WORDS } from '@openartifactsai/editor-kit';
import { LAYOUT_NAMES, SHAPE_LABELS, TEXT_STYLE_NAMES } from '@openartifactsai/slides-core';

const here = join(import.meta.dirname, '..');

/** Collect the messages that the editor and the shared controls it uses can show. */
export function interfaceLabels(): Set<string> {
  const labels = new Set<string>([
    ...Object.values(LAYOUT_NAMES), ...Object.values(TEXT_STYLE_NAMES), ...Object.values(SHAPE_LABELS),
  ]);
  for (const word of Object.values(SHRINK_WORDS)) if (typeof word === 'string') labels.add(word);
  // The annotation tools and the numbered pins in comment mode.
  for (const word of Object.values(ANNOTATE_WORDS)) labels.add(word);
  const addLabel = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'uiText') {
      const first = node.arguments[0];
      if (first && ts.isStringLiteralLike(first)) labels.add(first.text);
    }
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) &&
        ['LINK_BLOCKED_MESSAGE', 'LINK_OPENS_NEW_TAB'].includes(node.name.text) &&
        node.initializer && ts.isStringLiteral(node.initializer)) labels.add(node.initializer.text);
    if (ts.isTaggedTemplateExpression(node) && ts.isIdentifier(node.tag) && node.tag.text === 'uiFormat') {
      const pattern = node.template;
      labels.add(ts.isTemplateExpression(pattern)
        ? pattern.templateSpans.reduce((value, span, i) => value + `{${i + 1}}` + span.literal.text, pattern.head.text)
        : pattern.text);
    }
    ts.forEachChild(node, addLabel);
  };
  const sources = (folder: string) => readdirSync(folder, { recursive: true })
    .filter((name): name is string => typeof name === 'string' && /\.tsx?$/.test(name))
    .map(name => join(folder, name));
  const files = [
    ...sources(join(here, 'src')),
    ...sources(join(here, '../editor-kit/src/collab')),
    ...sources(join(here, '../editor-kit/src/annotate')),
    ...['WheelZoomItem.tsx', 'VideoShrinkNotice.tsx', 'video-shrink/plan.ts'].map(name => join(here, '../editor-kit/src', name)),
    join(here, '../ui/src/number-entry.ts'),
    ...['layout', 'overlays', 'link-card-view', 'history'].map(name => join(here, '../ui/src', name + '.tsx')),
  ];
  for (const path of files) {
    const source = readFileSync(path, 'utf8');
    if (/\bui(Text|Format)\b/.test(source)) addLabel(ts.createSourceFile(path, source, ts.ScriptTarget.Latest));
  }
  return labels;
}

it('ships each interface label and every numbered field in all supported languages', () => {
  const expected = [...interfaceLabels()].sort();
  const folder = join(here, 'public/locales');
  assert.deepEqual(readdirSync(folder).sort(), languages.map(lang => lang + '.json').sort());
  const fields = (s: string) => (s.match(/\{(?:\d+|agent)\}/g) ?? []).sort();
  for (const lang of languages) {
    const labels: Record<string, string> = JSON.parse(readFileSync(join(folder, lang + '.json'), 'utf8'));
    assert.deepEqual(Object.keys(labels).sort(), expected, lang);
    for (const key of expected) {
      const translated = labels[key]!;
      assert.ok(translated.trim() && !/[\uFFFD\u0000-\u001F]/.test(translated), lang + ' ' + key);
      assert.deepEqual(fields(translated), fields(key), lang + ' ' + key);
    }
  }
});

it('keeps user text literal in localized labels and falls back for missing messages', () => {
  const key = 'Slide {1} of {2}';
  assert.equal(formatLabel({ [key]: '{2}/{1}' }, key, ['$1 {2}', 12]), '12/$1 {2}');
  assert.equal(formatLabel({}, key, ['a', 'b']), 'Slide a of b');
  assert.equal(formatLabel({}, 'toString'), 'toString');
});

it('loads local slides dictionaries by script, never by arbitrary path', () => {
  for (const [requested, local] of [
    ['zh-CN', 'zh-Hans'], ['zh-HK', 'zh-Hant'], ['zh-TW', 'zh-Hant'], ['fr-CA', 'fr-FR'],
    ['pt', 'pt-BR'], ['es-MX', 'es-419'], ['es-ES', 'es-ES'], ['ko', 'ko-KR'],
    ['en-US', undefined], ['zh-Latn', undefined], ['../fr-FR', undefined],
  ] as const) assert.equal(matchLanguage(requested), local, requested);
});

it('chooses the host, query, or frame in order and recovers from a stalled host', async () => {
  const request = { search: '?lang=fr-CA', frameName: '{"lang":"zh-TW"}' };
  const read = async (lang: string) => ({ Slides: lang });
  const host = { lang: 'de-AT', words: Promise.resolve({ Slides: 'Folien' }) };
  assert.equal((await dictionaryFor({ ...request, host }, read)).messages['Slides'], 'Folien');
  assert.equal((await dictionaryFor({ ...request, host: { ...host, settled: { Slides: 'Seiten' } } }, read)).messages['Slides'], 'Seiten');
  assert.equal((await dictionaryFor(request, read)).lang, 'fr-FR');
  assert.equal((await dictionaryFor({ ...request, search: '' }, read)).lang, 'zh-Hant');
  assert.equal((await dictionaryFor({ ...request, search: '?lang=en' }, read)).lang, 'en');
  assert.equal((await dictionaryFor({ ...request, host: { lang: 'it', words: new Promise(() => {}) } }, read, 10)).lang, 'en');
  assert.equal((await dictionaryFor(request, async () => { throw Error('Disconnected'); })).lang, 'en');
});
