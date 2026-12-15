import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import * as ts from 'typescript';
import { ANNOTATE_WORDS } from '@openartifactsai/editor-kit';
import { languages, formatLabel } from '../src/i18n/locale.ts';

function messages(): Set<string> {
  // Selected by paragraph style, intake method, font section, category or change type.
  const keys = new Set([
    'That comment is too long.', 'That\u2019s too long to send.',
    'Body', 'Title', 'Text style', 'Sync from GitHub', 'Build from connectors',
    'On this computer', 'Design system', 'All fonts', 'Google Fonts', 'All', 'Sans serif', 'Serif',
    'Display', 'Handwriting', 'Monospace', 'edited', 'added', 'deleted', 'Wait for the current change to finish.',
  ]);
  // The annotation tools' words are looked up by key, not written as `uiText('…')`.
  for (const word of Object.values(ANNOTATE_WORDS)) keys.add(word);
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'uiText') {
      const first = node.arguments[0];
      if (first && ts.isStringLiteralLike(first)) keys.add(first.text);
    }
    if (ts.isTaggedTemplateExpression(node) && ts.isIdentifier(node.tag) && node.tag.text === 'uiFormat') {
      const value = node.template;
      keys.add(ts.isTemplateExpression(value)
        ? value.templateSpans.reduce((text, part, i) => text + `{${i + 1}}` + part.literal.text, value.head.text)
        : value.text);
    }
    ts.forEachChild(node, visit);
  };
  for (const root of ['../src', '../../ui/src', '../../editor-kit/src']) {
    const folder = join(import.meta.dirname, root);
    for (const path of readdirSync(folder, { recursive: true, encoding: 'utf8' })) {
      if (!/\.tsx?$/.test(path)) continue;
      const source = readFileSync(join(folder, path), 'utf8');
      if (/\bui(Text|Format)\b/.test(source)) visit(ts.createSourceFile(path, source, ts.ScriptTarget.Latest));
    }
  }
  return keys;
}

it('ships one complete, field-compatible dictionary per design system locale', () => {
  const keys = messages();
  const folder = join(import.meta.dirname, '../public/locales');
  const fields = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  assert.deepEqual(readdirSync(folder).filter((file) => file.endsWith('.json')).sort(), languages.map((lang) => `${lang}.json`));
  for (const language of languages) {
    const words: Record<string, string> = JSON.parse(readFileSync(join(folder, `${language}.json`), 'utf8'));
    assert.deepEqual(new Set(Object.keys(words)), keys, language);
    for (const key of keys) {
      const label = words[key];
      assert.ok(label?.trim(), `${language} ${key}`);
      assert.deepEqual(fields(label!), fields(key), `${language} ${key}`);
      const values = Object.fromEntries(fields(key).map((name) => [name.slice(1, -1), '$1 {1}']));
      assert.equal(formatLabel(words, key, values), label!.replace(/\{\w+\}/g, () => '$1 {1}'));
    }
  }
});
