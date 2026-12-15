import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { dictionaryFor, formatLabel, languageOf, matchLanguage } from '../src/i18n/locale.ts';

describe('Design language', () => {
  it('resolves a region and script before opening a local file', () => {
    assert.equal(matchLanguage('es-ES'), 'es-ES');
    assert.equal(matchLanguage('es-MX'), 'es-419');
    assert.equal(matchLanguage('zh-CN'), 'zh-Hans');
    assert.equal(matchLanguage('zh-HK-u-nu-hanidec'), 'zh-Hant');
    assert.equal(matchLanguage('zh-Hant-CN'), 'zh-Hant');
    assert.equal(matchLanguage('de-AT'), 'de-DE');
    assert.equal(matchLanguage('pt'), 'pt-BR');
    assert.equal(matchLanguage('fr-Latn-CA'), 'fr-FR');
    for (const tag of ['en', 'fr-Cyrl', 'ja/../project', '', '??']) assert.equal(matchLanguage(tag), undefined);
  });

  it('honors the host, query, then a named frame, and ignores ordinary frame names', () => {
    const query = { search: '?lang=th', frameName: '{"lang":"nb"}' };
    assert.equal(languageOf({ ...query, host: { lang: 'id' } }), 'id');
    assert.equal(languageOf(query), 'th');
    assert.equal(languageOf({ ...query, search: '?lang=' }), '');
    assert.equal(languageOf({ ...query, search: '' }), 'nb');
    for (const frameName of ['preview', 'null', '{}', '{"lang":null}']) assert.equal(languageOf({ search: '', frameName }), undefined);
  });

  it('can start with a preloaded or promised set of strings and no local catalog', async () => {
    const messages = { Text: 'Texto' };
    for (const supplied of [{ settled: messages }, { words: Promise.resolve(messages) }]) {
      const dict = await dictionaryFor({ host: { lang: 'es-PE', ...supplied }, search: '?lang=it' }, () => assert.fail('unexpected request'));
      assert.deepEqual(dict, { lang: 'es-PE', messages });
    }
    const fetched = await dictionaryFor({ host: { lang: 'fr-CA' }, search: '' }, async language => ({ Text: language }));
    assert.equal(fetched.messages.Text, 'fr-FR');
  });

  it('opens in English on unavailable, malformed or stalled requests', async () => {
    for (const value of [null, [], {}, { Note: 123 }, { Label: ' ' }]) {
      assert.equal((await dictionaryFor({ search: '?lang=ko' }, async () => value)).lang, 'en');
    }
    const pending = new Promise<null>(() => {});
    const problem = async () => { throw new Error('unavailable'); };
    assert.equal((await dictionaryFor({ search: '?lang=vi' }, problem)).lang, 'en');
    assert.equal((await dictionaryFor({ search: '', host: { lang: 'es', words: pending } }, problem, 5)).lang, 'en');
    let aborted = false;
    const reply = await dictionaryFor({ search: '?lang=sv' }, (_name, signal) => {
      signal.addEventListener('abort', () => { aborted = true; });
      return pending;
    }, 5);
    assert.equal(reply.lang, 'en');
    assert.ok(aborted);
  });

  it('formats known labels without interpreting user values as messages or template syntax', () => {
    const key = 'Playing {name}';
    const fields = { name: '{text} $1', text: 'Test' };
    assert.equal(formatLabel({ [key]: '{name} abspielen' }, key, fields), '{text} $1 abspielen');
    assert.equal(formatLabel({ [key]: '???' }, key, fields), 'Playing {text} $1');
    assert.equal(formatLabel({}, 'constructor'), 'constructor');
    assert.equal(formatLabel({ 'Use {1} for {2}': '{2} = {1}' }, 'Use {1} for {2}', { 1: 0, 2: '$1 {1}' }), '$1 {1} = 0');
  });
});
