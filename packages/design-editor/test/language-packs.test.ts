import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import * as ts from 'typescript';
import { formatLabel, languages } from '../src/i18n/locale.ts';
import { builtinTweaks } from '../src/lib/tweaks/builtins.ts';
import { ANNOTATE_WORDS } from '@openartifactsai/editor-kit';

/** Look for the actual English strings, including the numbered holes of a tagged template. */
function editorMessages(): Set<string> {
  const messages = new Set<string>();
  function visit(node: ts.Node): void {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'uiText') {
      const arg = node.arguments[0];
      if (arg && ts.isStringLiteralLike(arg)) messages.add(arg.text);
    }
    if (ts.isTaggedTemplateExpression(node) && ts.isIdentifier(node.tag) && node.tag.text === 'uiFormat') {
      const t = node.template;
      messages.add(ts.isTemplateExpression(t)
        ? t.templateSpans.reduce((s, span, index) => s + `{${index + 1}}` + span.literal.text, t.head.text)
        : t.text);
    }
    ts.forEachChild(node, visit);
  }
  // The editor's own words, and the shared comment views and annotation tools it shows in comment mode.
  for (const src of ['../src', '../../editor-kit/src/collab', '../../editor-kit/src/annotate'].map(folder => join(import.meta.dirname, folder))) {
    for (const name of readdirSync(src, { recursive: true })) {
      if (typeof name !== 'string' || !/\.tsx?$/.test(name)) continue;
      const source = readFileSync(join(src, name), 'utf8');
      if (/\bui(Text|Format)\b/.test(source)) visit(ts.createSourceFile(name, source, ts.ScriptTarget.Latest));
    }
  }
  for (const word of Object.values(ANNOTATE_WORDS)) messages.add(word);
  // A few menus use the property, state or current tool to choose a word.
  for (const word of ['Square', 'Count', 'Gutter', 'Offset', 'Margin', 'Size', 'Heavy', 'Rect', 'Oval', 'Path', 'Playing', 'Paused', 'Stopped']) messages.add(word);
  for (const kind of ['picture', 'text', 'chart', 'group', 'surface'] as const) {
    for (const recipe of builtinTweaks(kind)) {
      messages.add(recipe.name);
      if (recipe.why) messages.add(recipe.why);
      for (const field of recipe.controls) {
        messages.add(field.label);
        field.options?.forEach(text => messages.add(text));
      }
      recipe.presets.forEach(p => messages.add(p.name));
    }
  }
  return messages;
}

it('every shipped Design translation covers the controls and preserves fields, including repeated ones', () => {
  const folder = join(import.meta.dirname, '../public/locales');
  const fields = (text: string) => (text.match(/\{\w+\}/g) ?? []).sort();
  const messages = editorMessages();
  assert.deepEqual(readdirSync(folder).filter(name => name.endsWith('.json')).sort(), languages.map(l => `${l}.json`).sort());
  for (const lang of languages) {
    const words: Record<string, string> = JSON.parse(readFileSync(join(folder, `${lang}.json`), 'utf8'));
    for (const key of messages) {
      const label = words[key];
      const where = `${lang} \u2014 ${key}`;
      assert.ok(label?.trim() && !label.includes('\uFFFD'), where);
      assert.deepEqual(fields(label), fields(key), where);
      if (key.includes('{')) {
        const values = Object.fromEntries(fields(key).map(token => [token.slice(1, -1), `$1 ${token}`]));
        const result = formatLabel(words, key, values);
        assert.equal(result, label.replace(/\{\w+\}/g, token => `$1 ${token}`), where);
      }
    }
    for (const key of Object.keys(words)) assert.ok(messages.has(key), `unused label in ${lang}: ${key}`);
  }
});
