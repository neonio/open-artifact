import assert from 'node:assert/strict';
import { it } from 'node:test';
import { formatLabel } from '@openartifactsai/ui/language';
import { dictionaryFor, formatLanguage, languages, matchLanguage } from '../src/i18n/locale.ts';

it('selects only matching built-in languages and scripts', () => {
  for (const tag of languages) assert.equal(matchLanguage(tag), tag);
  assert.equal(matchLanguage('fr-CA'), 'fr-FR');
  assert.equal(matchLanguage('de'), 'de-DE');
  assert.equal(matchLanguage('es'), 'es-419');
  assert.equal(matchLanguage('zh-TW'), 'zh-Hant');
  assert.equal(matchLanguage('zh-HK'), 'zh-Hant');
  assert.equal(matchLanguage('zh-CN'), 'zh-Hans');
  assert.equal(matchLanguage('zh-Latn'), undefined);
  assert.equal(matchLanguage('en'), undefined);
  assert.equal(matchLanguage('../../example'), undefined);
  assert.equal(formatLanguage('bho-IN'), 'hi');
  assert.equal(formatLanguage('pt-BR'), 'pt-BR');
});

it('uses host words before the query or frame and reads only the requested dictionary', async () => {
  const reads: string[] = [];
  const read = async (lang: string) => {
    reads.push(lang);
    return { Data: lang };
  };
  const frameName = '{"lang":"fi"}';
  const request = { frameName, search: '?lang=es-ES' };
  const messages = { Data: 'Numbers' };
  for (const host of [{ lang: 'en-CA', words: Promise.resolve(messages) }, { lang: 'en-CA', settled: messages }]) {
    assert.deepEqual(await dictionaryFor({ ...request, host }, read), { lang: 'en-CA', messages });
  }
  assert.deepEqual(reads, []);
  assert.equal((await dictionaryFor(request, read)).lang, 'es-ES');
  assert.equal((await dictionaryFor({ frameName, search: '' }, read)).lang, 'fi');
  assert.equal((await dictionaryFor({ frameName: 'ordinary', search: '' }, read)).lang, 'en');
  assert.equal((await dictionaryFor({ ...request, search: '?lang=../../example' }, read)).lang, 'en');
  assert.deepEqual(reads, ['es-ES', 'fi']);
});

it('opens in English if loading fails or times out and aborts an outstanding request', async () => {
  const options = { search: '?lang=fr' };
  for (const value of [null, [], {}, 'offline', { Data: 'Données', Save: null }, { Data: '' }]) {
    assert.equal((await dictionaryFor(options, async () => value)).lang, 'en');
  }
  assert.equal((await dictionaryFor(options, async () => { throw new Error('offline'); })).lang, 'en');
  let aborted = false;
  const result = await dictionaryFor(options, (_, signal) => new Promise(() => signal.addEventListener('abort', () => { aborted = true; })), 10);
  assert.equal(result.lang, 'en');
  assert.equal(aborted, true);
});

it('places names once, verbatim, even when a name looks like markup or a field', () => {
  const key = '{1} by {2}';
  const values = ['<input>{2}', '$&'];
  assert.equal(formatLabel({ [key]: '{2} • {1}' }, key, values), '$& • <input>{2}');
  for (const message of ['{2}', '{1}{2}{2}', '{3}', '{1} {3}']) {
    assert.equal(formatLabel({ [key]: message }, key, values), '<input>{2} by $&');
  }
  assert.equal(formatLabel({}, 'constructor', []), 'constructor');
});
