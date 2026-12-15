import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  cleanLaidLines,
  clearOfSpans,
  hasTakeWords,
  heardTakeAt,
  heardTakeLines,
  isLaidDesc,
  laidSaidFields,
  laidVideoLines,
  parseLaidItem,
  parseLaidRecord,
  placeFileLines,
  rowCaptionsKey,
  rowOfCaptionsKey,
  scriptOntoTakes,
  serializeLaidRecord,
  takeCaptionsKey,
  takeCaptionsOf,
  takeHushSpans,
  takeOfCaptionsKey,
  withTakeWords,
  withoutTakeWords,
  type LaidItem,
  type LaidPart,
  type LaidRecord,
} from '../src/index.ts';

const parts: LaidPart[] = [
  { key: 's1', start: 0, dur: 4, label: 'Opening' },
  { key: 's2', start: 4, dur: 6, label: 'Middle' },
];

const take = (id: string, scene: string, at: number, dur: number, extra: Partial<LaidItem> = {}): LaidItem => ({
  id,
  kind: 'sound',
  asset: 'voice-ab12cd.mp4',
  scene,
  at,
  dur,
  ...extra,
});

describe('a laid video’s own fields', () => {
  const video = { id: 'v1', kind: 'video', asset: 'clip.mp4', scene: 's1', at: 0, dur: 3 };

  test('keeps what it says, its language, where it came from and a round crop', () => {
    const item = parseLaidItem({ ...video, said: [{ at: 0.5, dur: 1, text: 'Hello' }], lang: 'fr-CA', was: 's2', next: 's3', circle: true, desc: 'A dog runs' });
    assert.deepEqual(item?.said, [{ at: 0.5, dur: 1, text: 'Hello' }]);
    assert.equal(item?.lang, 'fr-CA');
    assert.equal(item?.was, 's2');
    assert.equal(item?.next, 's3');
    assert.equal(item?.circle, true);
    assert.equal(item?.desc, 'A dog runs');
  });

  test('refuses them where they do not belong', () => {
    assert.equal(parseLaidItem({ ...video, said: [] }), null, 'said needs a line');
    assert.equal(parseLaidItem({ ...video, lang: 'fr' }), null, 'lang needs said');
    assert.equal(parseLaidItem({ ...video, said: [{ at: 0, dur: 1, text: 'x' }], lang: 'not a tag' }), null);
    assert.equal(parseLaidItem({ ...video, next: 's3' }), null, 'next needs was');
    assert.equal(parseLaidItem({ ...video, circle: false }), null);
    assert.equal(parseLaidItem({ ...video, kind: 'photo', said: [{ at: 0, dur: 1, text: 'x' }] }), null);
    assert.equal(parseLaidItem({ ...video, said: [{ at: 0, dur: 1, text: 'a\u200bb' }] }), null, 'hidden characters');
  });

  test('drops a description that does not show as one plain line', () => {
    assert.equal(isLaidDesc('Two  spaces'), false);
    assert.equal(isLaidDesc(' padded'), false);
    assert.equal(isLaidDesc('line\nbreak'), false);
    assert.equal(isLaidDesc('x'.repeat(1001)), false);
    assert.equal(parseLaidItem({ ...video, desc: 'bad\ttab' })?.desc, undefined);
    assert.equal(parseLaidItem({ ...video, kind: 'sound', desc: 'A sound' })?.desc, undefined);
  });

  test('writes them in order and reads them back', () => {
    const record: LaidRecord = { items: [{ ...video, kind: 'video', desc: 'Dog', circle: true, said: [{ at: 0, dur: 1, text: 'Hi' }], lang: 'en' } as LaidItem], mutes: [] };
    const text = serializeLaidRecord(record)!;
    assert.ok(text.indexOf('"said"') < text.indexOf('"circle"') && text.indexOf('"circle"') < text.indexOf('"desc"'));
    assert.deepEqual(parseLaidRecord(JSON.parse(text)).items[0], record.items[0]);
  });

  test('turns caption lines into said and lang, cleaned', () => {
    assert.deepEqual(laidSaidFields([{ at: 1, dur: 2, text: 'one\ttwo' }, { at: 2, dur: 1, text: '   ' }], 'de'), { said: [{ at: 1, dur: 2, text: 'one two' }], lang: 'de' });
    assert.deepEqual(laidSaidFields([{ at: -1, dur: 1, text: 'gone' }]), {});
    assert.deepEqual(laidSaidFields([{ at: 0, dur: 1, text: 'x' }], 'bad tag'), { said: [{ at: 0, dur: 1, text: 'x' }] });
  });

  test('keeps typed lines in reach and in order', () => {
    assert.deepEqual(cleanLaidLines([{ at: 3, dur: 1, text: 'b' }, { at: -2, dur: 0, text: 'a' }, { at: 1, dur: 1, text: ' ' }]), [
      { at: 0, dur: 0.001, text: 'a' },
      { at: 3, dur: 1, text: 'b' },
    ]);
  });
});

describe('caption keys', () => {
  test('name a take or a laid video', () => {
    assert.equal(takeOfCaptionsKey(takeCaptionsKey('ab')), 'ab');
    assert.equal(rowOfCaptionsKey(rowCaptionsKey('cd')), 'cd');
    assert.equal(takeOfCaptionsKey('s1'), null);
    assert.equal(rowOfCaptionsKey(takeCaptionsKey('ab')), null);
  });
});

describe('lines of a file on played time', () => {
  test('start where the stretch does, and a line it cuts into shows only when it can be read', () => {
    const lines = [
      { at: 0, dur: 1.5, text: 'cut short' },
      { at: 0, dur: 1.05, text: 'a sliver' },
      { at: 2, dur: 1, text: 'whole' },
      { at: 9, dur: 1, text: 'past the end' },
    ];
    assert.deepEqual(placeFileLines(lines, { start: 10, end: 13, from: 1 }), [
      { at: 10, dur: 0.5, text: 'cut short' },
      { at: 11, dur: 1, text: 'whole' },
    ]);
  });
});

describe('a take’s words as captions', () => {
  const words = [
    { at: 0.5, dur: 1, text: 'First' },
    { at: 2, dur: 1, text: 'Second' },
  ];
  const record: LaidRecord = { items: [take('t1', 's1', 1, 3, { words }), take('t2', 's2', 1, 2)], mutes: [] };

  test('show where the take is heard, until the next take', () => {
    assert.deepEqual(heardTakeLines(record, parts), [
      { at: 1.5, dur: 1, text: 'First', take: true },
      { at: 3, dur: 1, text: 'Second', take: true },
    ]);
    assert.deepEqual(heardTakeLines({ ...record, voices: { own: 'off' } }, parts), []);
  });

  test('find the take heard at a moment, and its list', () => {
    assert.equal(heardTakeAt(record, parts, 2)?.item.id, 't1');
    assert.equal(heardTakeAt(record, parts, 5.5)?.item.id, 't2');
    assert.equal(heardTakeAt(record, parts, 0.5), null);
    const list = takeCaptionsOf(record, parts, takeCaptionsKey('t1'));
    assert.deepEqual(list?.span, { from: 0, to: 3 });
    assert.equal(list?.start, 1);
    assert.equal(list?.lines.length, 2);
    assert.equal(takeCaptionsOf(record, parts, takeCaptionsKey('nope')), null);
  });

  test('are set, cleared and taken from the agent’s script', () => {
    const set = withTakeWords(record, 't2', [{ at: 0.2, dur: 0.5, text: 'Hi' }]);
    assert.deepEqual(set?.items[1]?.words, [{ at: 0.2, dur: 0.5, text: 'Hi' }]);
    assert.equal(withTakeWords(record, 'nope', []), null);
    assert.equal(hasTakeWords(record), true);
    assert.equal(hasTakeWords(withoutTakeWords(record)), false);
    const script = [
      { at: 4.5, dur: 1, text: 'Over the second' },
      { at: 2, dur: 1, text: 'Over the first, which has words' },
    ];
    const onto = scriptOntoTakes(record, parts, script);
    assert.deepEqual(onto?.items[1]?.words, [{ at: 0, dur: 0.5, text: 'Over the second' }]);
    assert.deepEqual(onto?.items[0]?.words, words);
    assert.equal(scriptOntoTakes(record, parts, [{ at: 0, dur: 0.5, text: 'before any take' }]), null);
  });

  test('hush the agent’s lines under heard takes only while its voice is off', () => {
    assert.deepEqual(takeHushSpans(record, parts), []);
    const off: LaidRecord = { ...record, voices: { agent: 'off' } };
    assert.deepEqual(takeHushSpans(off, parts), [
      { at: 1, dur: 3 },
      { at: 5, dur: 2 },
    ]);
    assert.deepEqual(clearOfSpans([{ at: 0, dur: 1 }, { at: 2, dur: 1 }], takeHushSpans(off, parts)), [{ at: 0, dur: 1 }]);
  });
});

describe('what laid videos say', () => {
  test('shows on played time in their language', () => {
    const item = { id: 'v1', kind: 'video', asset: 'clip.mp4', scene: 's1', at: 0, dur: 3, from: 2, said: [{ at: 2.5, dur: 1, text: 'Bonjour' }], lang: 'fr' } as LaidItem;
    assert.deepEqual(laidVideoLines([{ item, start: 1, end: 4 }]), [{ at: 1.5, dur: 1, text: 'Bonjour', laid: true, lang: 'fr' }]);
    assert.deepEqual(laidVideoLines([{ item: { ...item, kind: 'photo' }, start: 1, end: 4 }]), []);
  });
});
