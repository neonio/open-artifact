import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MIN_CAPTION_SECONDS,
  SAID_LINE_COLUMNS,
  captionStartBounds,
  cleanSaidText,
  clipSceneCaptions,
  clipSceneForm,
  clipTimedCaptions,
  decodeCaptionFile,
  insertCaptionLine,
  isAddedVideoModule,
  moveCaptionLine,
  nextCaptionStart,
  parseCaptionFile,
  parseSaidJson,
  readSaidLine,
  replaceCaptionText,
  captionAddedOff,
  captionSplitOff,
  saidLineCode,
  saidLinesFit,
  saidWidth,
  sharedCaptionChanges,
  spliceClipCaptions,
  splitSaidText,
  timeSaidLines,
  videoSceneModule,
  visibleCaptionIndices,
  withClipFrom,
  withoutClipCaptions,
  type SaidLine,
} from '../src/index.ts';

const mime = (name: string): string | undefined => (name.endsWith('.mp4') ? 'video/mp4' : undefined);

describe('typed words as captions', () => {
  it('counts wide characters as two columns', () => {
    assert.equal(saidWidth('ab'), 2);
    assert.equal(saidWidth('你好'), 4);
  });

  it('drops invisible characters, keeps joiners that shape a script, and runs spaces together', () => {
    assert.equal(cleanSaidText('  hi​  there\u0007now '), 'hi there now');
    assert.equal(cleanSaidText('a‍b'), 'ab');
    assert.equal(cleanSaidText('👩‍💻'), '👩‍💻');
  });

  it('makes a caption of each sentence, Chinese ones too', () => {
    assert.deepEqual(splitSaidText('Hello there. How are you? Fine!'), ['Hello there.', 'How are you?', 'Fine!']);
    assert.deepEqual(splitSaidText('你好。今天很好！'), ['你好。', '今天很好！']);
  });

  it('breaks a long sentence by its words to even widths, never past the line', () => {
    const lines = splitSaidText(`${'word '.repeat(40).trim()}.`);
    assert.ok(lines.length >= 4);
    for (const line of lines) assert.ok(saidWidth(line) <= SAID_LINE_COLUMNS);
    assert.equal(lines.join(' '), `${'word '.repeat(40).trim()}.`);
  });

  it('cuts a long run of Chinese every 28 characters', () => {
    const lines = splitSaidText('字'.repeat(60));
    assert.deepEqual(
      lines.map((line) => line.length),
      [28, 28, 4],
    );
  });

  it('says whether words fit', () => {
    assert.equal(saidLinesFit('One. Two.'), true);
    assert.equal(saidLinesFit('Go. '.repeat(130)), false);
    assert.equal(saidLinesFit('x'.repeat(3001)), false);
  });

  it('spreads captions over a stretch by the characters each says', () => {
    const lines = timeSaidLines(['ab', 'abcd'], 1, 4);
    assert.deepEqual(lines, [
      { at: 1, dur: 1, text: 'ab' },
      { at: 2, dur: 2, text: 'abcd' },
    ]);
  });

  it('writes a SAID line that reads back, escaping what could end a script', () => {
    const lines: SaidLine[] = [{ at: 0, dur: 1, text: '</script> a\u2028b' }];
    const code = saidLineCode(lines);
    assert.ok(!code.includes('<'));
    assert.ok(!code.includes('\u2028'));
    assert.deepEqual(readSaidLine(`${code}rest`)?.lines, lines);
  });

  it('refuses SAID values that are not plain captions', () => {
    assert.equal(parseSaidJson('[{"at":-1,"dur":1,"text":"a"}]'), null);
    assert.equal(parseSaidJson('[{"at":0,"dur":0,"text":"a"}]'), null);
    assert.equal(parseSaidJson('[{"at":0,"dur":1,"text":" "}]'), null);
    assert.equal(parseSaidJson('{}'), null);
    assert.deepEqual(parseSaidJson('[]'), []);
  });
});

const SAID: SaidLine[] = [
  { at: 0.5, dur: 1, text: 'One' },
  { at: 2, dur: 1, text: 'Two' },
];

describe('a clip scene’s captions', () => {
  it('adds a SAID line to a clip with sound, and its video shows it', () => {
    const plain = videoSceneModule('video-abc123');
    const spot = clipSceneCaptions(plain);
    assert.ok(spot);
    assert.deepEqual(spot.lines, []);
    const next = spot.put(SAID);
    assert.match(next, /^const FROM = 0;\nconst SAID = \[/);
    assert.match(next, /from: FROM, captions: SAID/);
    const form = clipSceneForm(next, 'video-abc123', mime);
    assert.ok(form);
    assert.equal(form.bare, true);
    assert.deepEqual(form.said, SAID);
  });

  it('changes only the SAID line once there is one, and taking all away leaves the module as it was', () => {
    const plain = videoSceneModule('video-abc123');
    const once = clipSceneCaptions(plain)!.put(SAID);
    const spot = clipSceneCaptions(once);
    assert.ok(spot);
    assert.deepEqual(spot.lines, SAID);
    const changed = spot.put([{ at: 0.5, dur: 1, text: 'Uno' }]);
    assert.equal(changed.replace(/const SAID = [^\n]*\n/, ''), once.replace(/const SAID = [^\n]*\n/, ''));
    assert.equal(spot.put([]), plain);
    assert.equal(withoutClipCaptions(once), plain);
  });

  it('keeps the SAID line through a trim, and an added video with captions can still be taken out', () => {
    const module = videoSceneModule('video-abc123', { said: SAID, lang: 'en' });
    assert.match(module, /captions: SAID, lang: "en"/);
    const trimmed = withClipFrom(module, 1.5);
    assert.deepEqual(clipSceneForm(trimmed, 'video-abc123', mime)?.said, SAID);
    assert.equal(isAddedVideoModule('video-abc123', trimmed), true);
  });

  it('leaves alone a clip that is silent, already names captions, or uses SAID elsewhere', () => {
    assert.equal(clipSceneCaptions(videoSceneModule('video-abc123').replace('sound: true', 'sound: false')), null);
    assert.equal(clipSceneCaptions(videoSceneModule('video-abc123').replace('from: FROM', 'from: FROM, captions: []')), null);
    const used = clipSceneCaptions(videoSceneModule('video-abc123'))!.put(SAID).replace('render() {}', 'render() { SAID.length; }');
    assert.equal(clipSceneCaptions(used), null);
  });

  it('writes the captions every split part of the same video shares', () => {
    const one = clipSceneCaptions(videoSceneModule('video-abc123'))!.put(SAID);
    const two = withClipFrom(one.replace('"video-abc123", {', '"video-abc123-2", {'), 3);
    const other = videoSceneModule('video-zzz999');
    const next: SaidLine[] = [{ at: 0.5, dur: 1, text: 'Changed' }];
    const changes = sharedCaptionChanges({ name: 'a.js', text: one, asset: 'video-abc123.mp4' }, [
      { name: 'b.js', text: two, asset: 'video-abc123.mp4' },
      { name: 'c.js', text: other, asset: 'video-zzz999.mp4' },
    ], next);
    assert.deepEqual([...changes!.keys()], ['a.js', 'b.js']);
    assert.deepEqual(clipSceneCaptions(changes!.get('b.js')!)?.lines, next);
  });
});

describe('editing captions', () => {
  const span = { from: 0, to: 4 };

  it('finds the captions said within a scene’s stretch', () => {
    assert.deepEqual(visibleCaptionIndices(SAID, { from: 1.6, to: 4 }), [1]);
    assert.deepEqual(visibleCaptionIndices(SAID, { from: 1, to: 2.5 }), [0, 1]);
  });

  it('changes words, and empty words take a caption out', () => {
    assert.equal(replaceCaptionText(SAID, 1, '  Deux  ')[1]!.text, 'Deux');
    assert.deepEqual(replaceCaptionText(SAID, 0, ' '), [SAID[1]]);
    const split = replaceCaptionText(SAID, 0, 'First one. Second one.');
    assert.deepEqual(split.map((line) => line.text), ['First one.', 'Second one.', SAID[1]!.text]);
    assert.equal(split[0]!.at, SAID[0]!.at);
    assert.equal(Math.round((split[1]!.at + split[1]!.dur) * 1000) / 1000, Math.round((SAID[0]!.at + SAID[0]!.dur) * 1000) / 1000);
    assert.equal(captionSplitOff(SAID, split, 0), split[1]);
    assert.equal(captionSplitOff(SAID, replaceCaptionText(SAID, 1, 'Deux'), 1), null);
  });

  it('moves a start within its neighbours', () => {
    assert.deepEqual(captionStartBounds(SAID, 1, span), { min: 0.5 + MIN_CAPTION_SECONDS, max: 4 - MIN_CAPTION_SECONDS });
    const moved = moveCaptionLine(SAID, 0, 5, span)!;
    assert.equal(moved[0]!.at, 2 - MIN_CAPTION_SECONDS);
    assert.ok(moved[0]!.at + moved[0]!.dur <= 2);
  });

  it('adds a caption at the playhead where there is room, after one already showing', () => {
    assert.equal(nextCaptionStart(SAID, 1, span), 1.5);
    const made = insertCaptionLine([], 0, 'One here. Two here.', span)!;
    assert.deepEqual(made.map((line) => line.text), ['One here.', 'Two here.']);
    assert.equal(captionAddedOff([], made), made[1]);
    const added = insertCaptionLine(SAID, 1, 'Hi', span)!;
    assert.deepEqual(added[1], { at: 1.5, dur: 0.5, text: 'Hi' });
    assert.equal(insertCaptionLine([{ at: 0, dur: 1.9, text: 'a' }, { at: 2, dur: 1, text: 'b' }], 1, 'c', span), null);
    assert.equal(insertCaptionLine(SAID, 3.5, 'end', span)![2]!.dur, 0.5);
  });

  it('puts a scene’s captions in place, keeping those outside its stretch', () => {
    const lines = spliceClipCaptions(SAID, { from: 1.6, to: 4 }, [{ at: 3, dur: 1, text: 'New' }]);
    assert.deepEqual(lines.map((line) => line.text), ['One', 'New']);
  });
});

describe('caption files', () => {
  it('reads a WebVTT file, its speakers and entities', () => {
    const vtt = 'WEBVTT\n\nNOTE hi\n\n00:00.500 --> 00:01.500\n<v Ana>Tom &amp; Jerry</v>\n\n00:00:02.000 --> 00:00:03.000\n<v Ana>Again &#x4e2d;</v>\n';
    const cues = parseCaptionFile(vtt);
    assert.deepEqual(cues, [
      { from: 0.5, to: 1.5, text: 'Ana: Tom & Jerry' },
      { from: 2, to: 3, text: 'Again 中' },
    ]);
  });

  it('reads a UTF-16 SRT with markup, and cuts the last cue at the end of the stretch', () => {
    const srt = '﻿1\r\n00:00:00,000 --> 00:00:01,000\r\n<i>你好</i>\r\n\r\n2\r\n00:00:01,500 --> 00:00:04,000\r\n{\\an8}世界\r\n';
    const bytes = new Uint8Array([0xff, 0xfe, ...new Uint8Array(new Uint16Array([...srt.slice(1)].map((c) => c.charCodeAt(0))).buffer)]);
    const text = decodeCaptionFile(bytes);
    const { lines } = clipTimedCaptions(parseCaptionFile(text), 0, 2);
    assert.deepEqual(lines, [
      { at: 0, dur: 1, text: '你好' },
      { at: 1.5, dur: 0.5, text: '世界' },
    ]);
  });

  it('finds nothing in a file with no cues', () => {
    assert.deepEqual(parseCaptionFile('hello\nworld'), []);
  });

  it('reads Windows-1252 when the bytes are not UTF-8', () => {
    assert.equal(decodeCaptionFile(new Uint8Array([0x63, 0x61, 0x66, 0xe9])), 'café');
  });
});
