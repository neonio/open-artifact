import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { crc32 } from 'node:zlib';
import { withoutLocation } from '../src/lib/media-location.ts';

const data = (...items: (string | number[] | Uint8Array)[]) => Buffer.concat(items.map(item => typeof item === 'string' ? Buffer.from(item, 'latin1') : Buffer.from(item)));
const number = (n: number) => { const out = Buffer.alloc(4); out.writeUInt32BE(n); return out; };
const atom = (key: string, value: Buffer) => data(number(value.length + 8), key, value);
const packet = (bytes: Buffer, mime: string) => new Blob([new Uint8Array(bytes)], { type: mime });
async function clean(bytes: Buffer, mime: string) {
  const from = packet(bytes, mime);
  const next = await withoutLocation(from);
  assert.equal(next.size, bytes.length);
  assert.equal(next.type, mime);
  assert.deepEqual(Buffer.from(await from.arrayBuffer()), bytes);
  return Buffer.from(await next.arrayBuffer());
}

describe('location data in media uploads', () => {
  it('clears a GPS directory and pointed-to bytes but keeps orientation', async () => {
    for (const endian of ['LE', 'BE'] as const) {
      const tiff = Buffer.alloc(84);
      const word = (at: number, n: number) => tiff[`writeUInt16${endian}`](n, at);
      const long = (at: number, n: number) => tiff[`writeUInt32${endian}`](n, at);
      word(0, endian === 'LE' ? 0x4949 : 0x4d4d); word(2, 42); long(4, 8);
      word(8, 2);
      word(10, 0x112); word(12, 3); long(14, 1); word(18, 6);
      word(22, 0x8825); word(24, 4); long(26, 1); long(30, 38);
      word(38, 1);
      word(40, 2); word(42, 5); long(44, 3); long(48, 60);
      tiff.fill(0x32, 60, 84);
      const jpg = data([255, 216, 255, 225, 0, 92], 'Exif\0\0', tiff, [255, 217]);
      const jpeg = await clean(jpg, 'image/jpeg');
      assert.deepEqual(jpeg.subarray(0, 34), jpg.subarray(0, 34));
      assert.deepEqual(jpeg.subarray(34, -2), Buffer.alloc(62));
      const webp = data('RIFF', [96, 0, 0, 0], 'WEBPEXIF', [84, 0, 0, 0], tiff);
      assert.deepEqual((await clean(webp, 'image/webp')).subarray(42), Buffer.alloc(62));
    }
  });
  it('preserves PNG text and recalculates the checksum after editing GPS attributes', async () => {
    const payload = data('iTXt', 'XML:com.adobe.xmp\0\0\0\0\0', '<item exif:GPSLongitude="122.45"><title>Inside</title><geo:GPSLatitude>37.89</geo:GPSLatitude></item>');
    const bytes = data('\x89PNG\r\n\x1a\n', number(payload.length - 4), payload, number(crc32(payload)), number(0), 'IEND', number(0));
    const out = await clean(bytes, 'image/png');
    assert.ok(!out.includes('122.45') && !out.includes('37.89') && out.includes('Inside'));
    assert.equal(out.readUInt32BE(12 + payload.length), crc32(out.subarray(12, 12 + payload.length)));
    assert.equal(out.subarray(-12).compare(bytes.subarray(-12)), 0);
  });
  it('keeps MP4 frames at the same offsets after removing keyed fields and older location atoms', async () => {
    const keys = atom('keys', data(number(0), number(2), atom('mdta', data('title')), atom('mdta', data('com.apple.quicktime.location.ISO6709'))));
    const values = atom('ilst', data(atom('\0\0\0\x01', atom('data', data('Trees'))), atom('\0\0\0\x02', atom('data', data('+45.12-133.5/')))));
    const movie = atom('moov', data(atom('udta', data(atom('\u00a9xyz', data('Other GPS')), atom('loci', data('Atlas')))), atom('meta', data(number(0), keys, values))));
    const frames = atom('mdat', data('Frames with the word location'));
    const bytes = data(atom('ftyp', data('isom')), movie, frames);
    const out = await clean(bytes, 'video/mp4');
    assert.ok(!out.includes('45.12') && !out.includes('Other GPS') && !out.includes('Atlas'));
    assert.ok(out.includes('Trees'));
    assert.deepEqual(out.subarray(-frames.length), frames);
  });
  it('preserves other WebM tags and a cluster whose payload happens to resemble a tag', async () => {
    const ebml = (id: number[], body: Buffer) => data(id, [128 + body.length], body);
    const tag = (name: string, value: string) => ebml([0x67, 0xc8], data(ebml([0x45, 0xa3], data(name)), ebml([0x44, 0x87], data(value))));
    const cluster = ebml([0x1f, 0x43, 0xb6, 0x75], tag('GPS', 'frame'));
    const tags = ebml([0x12, 0x54, 0xc3, 0x67], ebml([0x73, 0x73], data(tag('LOCATION', '+44.123/'), tag('TITLE', 'Friends'))));
    const movie = data([0x1a, 0x45, 0xdf, 0xa3, 0x80, 0x18, 0x53, 0x80, 0x67, 0xff], cluster, tags);
    const out = await clean(movie, 'video/webm');
    assert.ok(!out.includes('44.123') && out.includes('Friends') && out.includes(cluster));
  });
  it('returns clean data untouched and rejects truncated or disguised metadata', async () => {
    const file = packet(data(atom('ftyp', data('mp42')), atom('mdat', data('Scene'))), 'video/mp4');
    assert.equal(await withoutLocation(file), file);
    await assert.rejects(withoutLocation(packet(data(number(90), 'ftyp'), 'video/mp4')));
    await assert.rejects(withoutLocation(packet(data(atom('ftyp', data('heic'))), 'image/png')));
    await assert.rejects(withoutLocation(packet(data([255, 216, 255, 225, 0, 12], 'Exif\0\0II*\0'), 'image/jpeg')));
  });
});
