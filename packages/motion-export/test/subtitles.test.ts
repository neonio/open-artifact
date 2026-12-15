import { test } from 'node:test';
import assert from 'node:assert/strict';
import { subtitleSamples, subtitlesText } from '../src/subtitle-timing.ts';
import { subtitleLanguage, withSubtitles } from '../src/subtitle-track.ts';
import { FlashSequence } from '../src/flash.ts';
import { chooseVideoBitrate, fitExportDimensions, resolveVideoSettings } from '../src/plan.ts';
import { playSeconds } from '@openartifactsai/motion-core';

test('a scene starts inside one caption, briefly shows another, then returns to the first at file speed', () => {
  const samples = subtitleSamples(
    [
      { from: 0, to: 8, text: '<first>', lang: 'en-US' },
      { from: 5, to: 6, text: '  \u7b2c\u4e8c \u884c ', lang: 'zh' },
      { from: 6, to: 6.0001, text: 'dust' },
    ],
    4,
    10,
    2,
  );
  assert.deepEqual(
    samples.map((s) => [s.start, s.end, s.text]),
    [
      [0, 500, '<first>'],
      [500, 1000, '\u7b2c\u4e8c \u884c'],
      [1000, 2000, '<first>'],
      [2000, 3000, ''],
    ],
  );
  assert.equal(subtitleLanguage(samples), 'und');
  assert.equal(subtitleLanguage(samples.slice(0, 1)), 'eng');
  assert.equal(subtitleLanguage(samples.slice(1, 2)), 'zho');
  assert.equal(
    subtitlesText(samples),
    '1\n00:00:00,000 --> 00:00:00,500\n\u2039first\u203a\n\n2\n00:00:00,500 --> 00:00:01,000\n\u7b2c\u4e8c \u884c\n\n3\n00:00:01,000 --> 00:00:02,000\n\u2039first\u203a\n',
  );
});
test('timed text preserves media offsets whether the directory precedes or follows the data', async () => {
  const box = (name: string, body: Buffer) => {
    const h = Buffer.alloc(8);
    h.writeUInt32BE(body.length + 8);
    h.write(name, 4);
    return Buffer.concat([h, body]);
  };
  const mvhd = Buffer.alloc(100);
  mvhd.writeUInt32BE(1000, 12);
  mvhd.writeUInt32BE(3, 96);
  const index = box('moov', box('mvhd', mvhd));
  const media = box('mdat', Buffer.from('movie data'));
  for (const bytes of [Buffer.concat([index, media]), Buffer.concat([media, index])]) {
    const movie = new Blob([bytes], { type: 'video/mp4' });
    const samples = subtitleSamples([{ from: 0.25, to: 0.5, text: '\u540d\u8a00', lang: 'zh-CN' }], 0, 2);
    const file = await withSubtitles(movie, samples);
    const out = Buffer.from(await file.arrayBuffer());
    assert.equal(out.indexOf('movie data'), bytes.indexOf('movie data'));
    assert.equal(out.readUInt32BE(out.indexOf('mvhd') + 100), 4);
    assert.ok(out.includes('tx3g'));
    assert.ok(out.includes('sbtl'));
    const offset = out.readUInt32BE(out.indexOf('stco') + 12);
    assert.equal(out.readUInt16BE(offset), 0);
    assert.equal(out.readUInt16BE(offset + 2), 6);
    assert.equal(out.subarray(offset + 4, offset + 10).toString(), '\u540d\u8a00');
    assert.equal(await withSubtitles(movie, []), movie);
  }
  await assert.rejects(withSubtitles(new Blob(['truncated']), [{ start: 0, end: 100, text: 'hello' }]), /subtitle track/);
});
test('a rapid flash is caught at low and high frame rates and forgotten on encoder retry', () => {
  const white = new Uint8ClampedArray(96 * 54 * 4).fill(255);
  const dark = white.map((_, i) => (i % 4 === 3 ? 255 : 0));
  for (const fps of [12, 30, 60]) {
    const monitor = new FlashSequence(96, fps);
    for (let n = 0; n < fps; n++) monitor.add(n % 2 ? white : dark, n);
    assert.ok(monitor.first !== null);
    monitor.add(dark, 0);
    for (let n = 1; n < fps; n++) monitor.add(null, n);
    assert.equal(monitor.first, null);
    monitor.dispose();
  }
});
test('render jobs choose their short side, a 4K file may double the film, and disk writes avoid the memory cap', () => {
  const film = { duration: playSeconds(1800) };
  assert.equal(resolveVideoSettings({ height: 270, renderSize: true }, film).height, 270);
  assert.equal(resolveVideoSettings({ height: 270 }, film).height, 1080);
  assert.equal(resolveVideoSettings({ height: 2160, streaming: true }, film).maxVideoBitrate, Infinity);
  assert.deepEqual(fitExportDimensions({ width: 1920, height: 1080 }, 2160), { width: 3840, height: 2160 });
  assert.deepEqual(fitExportDimensions({ width: 360, height: 640 }, 2160), { width: 720, height: 1280 });
  assert.equal(chooseVideoBitrate({ width: 3840, height: 2160 }, 60), 24000000);
});
