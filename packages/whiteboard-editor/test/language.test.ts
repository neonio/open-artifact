
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { dictionaryFor, formatLabel, languageDirection, languages, matchLanguage, type Messages } from '../src/i18n/locale.ts';

describe('whiteboard interface languages', () => {
  it('matches region and script before falling back', () => {
    for (const lang of languages) assert.equal(matchLanguage(lang), lang);
    assert.equal(matchLanguage('zh-TW'), 'zh-Hant');
    assert.equal(matchLanguage('zh-CN'), 'zh-Hans');
    assert.equal(matchLanguage('fr-CA'), 'fr-FR');
    assert.equal(matchLanguage('es-MX'), 'es-419');
    assert.equal(matchLanguage('de-AT-u-co-phonebk'), 'de-DE');
    assert.equal(matchLanguage('en-GB'), undefined);
    assert.equal(matchLanguage('not a tag'), undefined);
    assert.equal(languageDirection('zh-Hant'), 'ltr');
    assert.equal(languageDirection('ar-EG'), 'rtl');
  });

  it('uses the host before the URL, then the name of the frame', async () => {
    const fallback = async () => ({ Undo: 'Annuler' });
    const host = { lang: 'zh-CN', settled: { Undo: '\u64a4\u9500' } };
    const request = { host, search: '?lang=ja', frameName: '{"lang":"fr"}' };
    assert.deepEqual(await dictionaryFor(request, () => assert.fail()), { lang: 'zh-CN', messages: host.settled });
    assert.equal((await dictionaryFor({ ...request, host: { lang: 'ar', words: Promise.resolve({ Undo: '\u062a\u0631\u0627\u062c\u0639' }) } }, () => assert.fail())).lang, 'ar');
    assert.equal((await dictionaryFor({ ...request, host: undefined }, async lang => ({ lang }))).lang, 'ja-JP');
    assert.equal((await dictionaryFor({ ...request, host: undefined, search: '' }, fallback)).lang, 'fr-FR');
    assert.equal((await dictionaryFor({ search: '', frameName: 'board' }, fallback)).lang, 'en');
  });

  it('keeps the editor available if the dictionary fails or takes too long', async () => {
    for (const value of [null, [], {}, { ok: '   ' }, { ok: 3 }]) {
      assert.equal((await dictionaryFor({ search: '?lang=sv' }, async () => value)).lang, 'en');
    }
    assert.equal((await dictionaryFor({ search: '?lang=sv' }, async () => { throw Error('Offline'); })).lang, 'en');
    let cancelled = false;
    const late = await dictionaryFor({ search: '?lang=sv' }, (_lang, signal) =>
      new Promise(() => { signal.addEventListener('abort', () => { cancelled = true; }); }), 10);
    assert.equal(late.lang, 'en');
    assert.equal(cancelled, true);
  });

  it('does not look up field values or treat them as templates', () => {
    assert.equal(formatLabel({ 'Item {1} of {2}': '{2} \u4e2a\u9879\u76ee\u4e2d\u7684\u7b2c {1} \u4e2a' }, 'Item {1} of {2}', ['{2} $&', 7]), '7 \u4e2a\u9879\u76ee\u4e2d\u7684\u7b2c {2} $& \u4e2a');
    assert.equal(formatLabel({}, 'constructor'), 'constructor');
    assert.equal(formatLabel({}, 'Page {1}', ['\u4fdd\u5b58']), 'Page \u4fdd\u5b58');
  });

  it('ships the same labels with the same substitutions in every language', () => {
    const folder = new URL('../public/locales/', import.meta.url);
    assert.deepEqual(readdirSync(folder).filter(name => name.endsWith('.json')).sort(), languages.map(tag => tag + '.json').sort());
    let keys: string[] | undefined;
    const slots = (text: string) => [...new Set(text.match(/\{\d+\}/g) ?? [])].sort();
    for (const lang of languages) {
      const catalog: Messages = JSON.parse(readFileSync(new URL(lang + '.json', folder), 'utf8'));
      const labels = Object.keys(catalog).sort();
      keys ??= labels;
      assert.deepEqual(labels, keys, lang);
      for (const [label, translation] of Object.entries(catalog)) {
        assert.ok(translation.trim(), label);
        assert.deepEqual(slots(translation), slots(label), `${lang}: ${label}`);
      }
      for (const key of ['Whiteboard', 'Board tools', 'Match case', 'Replace all', 'Undo', 'Layers']) assert.ok(catalog[key], `${lang}: ${key}`);
    }
  });
});
