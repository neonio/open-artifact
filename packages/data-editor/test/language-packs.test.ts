import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { it } from 'node:test';
import ts from 'typescript';
import { DASHBOARD_FORMS } from '@openartifactsai/data-core';
import { ANNOTATE_WORDS } from '@openartifactsai/editor-kit';
import { LIVE_MESSAGES } from '@openartifactsai/live-store';
import { setUiLanguage } from '@openartifactsai/ui/language';
import { languages } from '../src/i18n/locale.ts';
import { CHART_PALETTES } from '../src/page/look.ts';

function editorLabels(): Set<string> {
  const labels = new Set([...DASHBOARD_FORMS.map((form) => form.name), ...Object.keys(CHART_PALETTES)]);
  for (const message of Object.values(LIVE_MESSAGES)) if (typeof message === 'string') labels.add(message);
  // The annotation tools' words are looked up by key, not written as `uiText('…')`.
  for (const word of Object.values(ANNOTATE_WORDS)) labels.add(word);
  const collect = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'uiText') {
      const label = node.arguments[0];
      if (label && ts.isStringLiteralLike(label)) labels.add(label.text);
    }
    if (ts.isTaggedTemplateExpression(node) && ts.isIdentifier(node.tag) && node.tag.text === 'uiFormat') {
      const t = node.template;
      labels.add(ts.isTemplateExpression(t) ? t.templateSpans.reduce((result, span, index) => `${result}{${index + 1}}${span.literal.text}`, t.head.text) : t.text);
    }
    ts.forEachChild(node, collect);
  };
  for (const name of ['data-editor', 'editor-kit', 'ui']) {
    const src = join(import.meta.dirname, '../../', name, 'src');
    for (const file of readdirSync(src, { recursive: true }).sort()) {
      if (typeof file !== 'string' || !/\.tsx?$/.test(file)) continue;
      const source = readFileSync(join(src, file), 'utf8');
      if (!/\bui(?:Text|Format)\b/.test(source)) continue;
      // Include the shared comment and field controls used by Data, even when their
      // translation callbacks come from context instead of an editor module.
      if (name === 'ui' && !['fields.tsx', 'layout.tsx', 'link-card-view.tsx', 'number-entry.ts', 'overlays.tsx'].includes(file)) continue;
      collect(ts.createSourceFile(file, source, ts.ScriptTarget.Latest));
    }
  }
  return labels;
}

it('provides every Data label and exactly the same argument slots in each language', () => {
  const keys = [...editorLabels()].sort();
  const directory = join(import.meta.dirname, '../public/locales');
  assert.deepEqual(readdirSync(directory).filter((file) => file.endsWith('.json')).sort(), languages.map((lang) => `${lang}.json`).sort());
  const slots = (label: string): string[] => [...label.matchAll(/\{\d+\}/g)].map((match) => match[0]).sort();
  for (const tag of languages) {
    const pack: Record<string, string> = JSON.parse(readFileSync(join(directory, `${tag}.json`), 'utf8'));
    assert.deepEqual(Object.keys(pack).sort(), keys, tag);
    // The first two palette options inherit colors or force the standard palette.
    assert.notEqual(pack.Default, pack.Standard, `${tag} palette choices`);
    for (const key of keys) {
      const text = pack[key];
      assert.ok(typeof text === 'string' && text.trim().length > 0, `${tag} ${key}`);
      assert.deepEqual(slots(text), slots(key), `${tag} ${key}`);
    }
  }
});

it('distinguishes relative times, dates and names in source updates', async () => {
  const messages: Record<string, string> = JSON.parse(readFileSync(join(import.meta.dirname, '../public/locales/mr.json'), 'utf8'));
  setUiLanguage({ lang: 'mr', messages });
  const { formatTimeAgo, formatUpdatedAgo, getFileDatasetStatus } = await import('../src/data/status.ts');
  const { editedNote } = await import('../src/sources/words.ts');
  const now = 5 * 86_400_000;
  const source = { kind: 'file', url: 'a.csv', name: 'a.csv', format: 'csv' } as const;
  const file = { id: 'a', title: 'A', description: '', source, schedule: '', staleAfterHours: 0 };
  const status = (at: number, by: string) => getFileDatasetStatus({ ...file, updated: { at, by } }, now);
  assert.equal(formatUpdatedAgo(0, now), `${formatTimeAgo(0, now, true)} \u0905\u092a\u0921\u0947\u091f \u0915\u0947\u0932\u0947`);
  assert.equal(status(0, '').heard, `${formatTimeAgo(0, now, true)} \u0915\u094b\u0923\u0940\u0924\u0930\u0940 \u091c\u094b\u0921\u0932\u0947, \u091c\u0941\u0928\u093e \u0921\u0947\u091f\u093e`);
  assert.equal(status(now - 1000, '').status, '\u0915\u094b\u0923\u0940\u0924\u0930\u0940 \u0906\u0924\u094d\u0924\u093e \u091c\u094b\u0921\u0932\u0947, \u091c\u0941\u0928\u093e \u0921\u0947\u091f\u093e');
  assert.equal(status(0, 'MiXeD').status, `MiXeD \u092f\u093e\u0902\u0928\u0940 ${formatTimeAgo(0, now)} \u091c\u094b\u0921\u0932\u0947, \u091c\u0941\u0928\u093e \u0921\u0947\u091f\u093e`);
  assert.equal(editedNote('\u0967\u0966 \u0938\u092a\u094d\u091f\u0947\u0902.', ''), '\u0967\u0966 \u0938\u092a\u094d\u091f\u0947\u0902. \u0930\u094b\u091c\u0940 \u0938\u0902\u092a\u093e\u0926\u093f\u0924 \u0915\u0947\u0932\u0947');
});
