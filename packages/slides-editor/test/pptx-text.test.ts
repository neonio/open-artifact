import assert from 'node:assert/strict';
import { it } from 'node:test';
import { listMarker } from '../src/services/export/pptx-lists.ts';
import { proofingLanguage } from '../src/services/export/text-language.ts';

it('keeps the proofing language independent of the editor locale', () => {
  for (const [text, stated, inherited, tag] of [
    ['Hello', undefined, undefined, 'en-US'],
    ['Hello', undefined, 'en-GB', 'en-GB'],
    ['\u00c0 bient\u00f4t', 'fr', 'de', 'fr-FR'],
    ['\u0645\u0631\u062d\u0628\u0627 2026', undefined, 'en', 'ar-EG'],
    ['\u0627\u0632 \u062a\u0647\u0631\u0627\u0646', 'fa', 'ar', 'fa-IR'],
    ['Hello', 'not a language', 'pt-br', 'pt-BR'],
    ['\u041c\u0430\u0440\u0448\u0440\u0443\u0442', undefined, 'uk', 'uk-UA'],
    ['\u4e2d\u6587\u5907\u6ce8', undefined, 'es', 'zh-CN'],
    ['\u5099\u8a3b', undefined, 'zh-Hant', 'zh-TW'],
    ['\u5408\u8a08', undefined, 'ja', 'ja-JP'],
    ['\u7d9a\u304d\u306f\u3053\u3061\u3089', undefined, 'zh', 'ja-JP'],
    ['\uc548\ub155\ud558\uc138\uc694', undefined, 'zh', 'ko-KR'],
    ['123', undefined, 'fr-CA', 'fr-CA'],
    ['\u03c0 = 3.14', undefined, 'de', 'de-DE'],
  ] as const) assert.equal(proofingLanguage(text, stated, inherited), tag, text);
});

it('restarts native numbering once and renders other counters without clipping or reversing them', () => {
  assert.deepEqual(listMarker('upper-alpha', false, 27, false, 0).bullet, { type: 'number', scheme: 'alphaUcPeriod', start: 27 });
  assert.deepEqual(listMarker('upper-alpha', false, 27, false, 1).bullet, { type: 'number', scheme: 'alphaUcPeriod', start: 1 });
  assert.equal(listMarker('lower-alpha', false, 27, true, 0).prefix, 'aa.\t');
  assert.equal(listMarker('lower-alpha', false, 27, true, 1).prefix, 'z.\t');
  assert.equal(listMarker('lower-roman', false, 0, false, 1).prefix, 'i.\t');
  assert.equal(listMarker('upper-roman', false, 1945, true, 1).prefix, 'MCMXLIV.\t');
  assert.equal(listMarker('upper-roman', true, 4000, false, 0).prefix, '4000. ');
  assert.equal(listMarker('decimal', false, 50000, false, 0).prefix, '50000.\t');
  assert.equal(listMarker('decimal', true, -2, false, 0).prefix, '-2. ');
  assert.equal(listMarker('disc', true, 1, false, 0).prefix, '\u2022\u2003');
  assert.equal(listMarker('"\u2192 "', false, 1, false, 0).bullet?.type, 'char');
  assert.equal(listMarker('"\ud83e\udded "', false, 1, false, 0).prefix, '\ud83e\udded ');
  assert.equal(listMarker('"\u2192\u2192 "', false, 1, false, 0).prefix, '\u2192\u2192 ');
  assert.deepEqual(listMarker('none', false, 1, false, 0), {});
});
