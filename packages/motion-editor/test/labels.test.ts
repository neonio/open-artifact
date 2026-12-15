import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LOOK_CONTROLS, MOVEMENT_CONTROLS } from '@openartifactsai/motion-core';
import { ANNOTATE_WORDS } from '@openartifactsai/editor-kit';
import { builtInName, formatLabel, languageOf, uiText } from '../src/i18n/labels.ts';
import { packages } from '../src/i18n/packs.ts';

test('regional and script-specific editor languages follow the first supported preference', () => {
  for (const [value, tag] of Object.entries({
    'zh-HK': 'zh-Hant',
    zh_Hans_TW: 'zh-Hans',
    'zh-Hant-CN': 'zh-Hant',
    zh: 'zh-Hans',
    ES: 'es-ES',
    'es-ES-u-nu-latn': 'es-ES',
    'es-MX': 'es-419',
    'es-419': 'es-419',
    'no-NO': 'nb',
    'tl-PH': 'fil',
    'de-AT': 'de-DE',
    pt: 'pt-BR',
    'en-CA': 'en',
    hi: 'hi-IN',
    ja: 'ja-JP',
    'bho-IN': 'bho',
  }))
    assert.equal(languageOf([value, 'fr']), tag, value);
  assert.equal(languageOf(['zz-XX', 'uk-UA']), 'uk');
  assert.equal(languageOf([]), 'en');
  assert.equal(languageOf(['zz']), 'en');
});

test('interpolation preserves user text, dollar signs and unknown fields without recursive substitution', () => {
  assert.equal(formatLabel('{1} / {0} / {1} {2}', ['{1} $&', 3]), '3 / {1} $& / 3 {2}');
  assert.equal(uiText('Scene {0}', 17), 'Scene 17');
  assert.equal(builtInName('constructor'), 'constructor');
});

test('each editor language provides all labels and preserves every interpolation field', async () => {
  const keys = Object.keys((await packages['zh-Hans']()).default).sort();
  const placeholders = (value: string) => (value.match(/\{\d+\}/g) ?? []).sort();
  for (const field of [...LOOK_CONTROLS, ...MOVEMENT_CONTROLS]) {
    for (const label of [field.label, ...(field.stops ?? [])]) {
      assert.ok(keys.includes(label), field.id + ' ' + label);
    }
  }
  for (const [tag, load] of Object.entries(packages)) {
    const labels: Record<string, string> = (await load()).default;
    assert.deepEqual(Object.keys(labels).sort(), keys, tag);
    assert.equal(languageOf([tag]), tag);
    for (const [key, label] of Object.entries(labels)) {
      assert.ok(label.trim(), tag + ' ' + key);
      assert.deepEqual(placeholders(label), placeholders(key), tag + ' ' + key);
    }
  }
});

test('each editor language says the words of the annotation tools and the numbered pins', async () => {
  for (const [tag, load] of Object.entries(packages)) {
    const labels: Record<string, string> = (await load()).default;
    for (const word of Object.values(ANNOTATE_WORDS)) assert.ok(Object.hasOwn(labels, word), `${tag}: ${word}`);
  }
});
