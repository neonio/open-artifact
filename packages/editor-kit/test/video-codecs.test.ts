import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DecoderGate,
  FrameOrder,
  escapeNal,
  fixDecoderConfig,
  longestShown,
  readSpsColour,
  rgbaToI420,
  undoubleAvcHeaders,
  unescapeNal,
} from '../src/video-codecs/index.ts';

/** Writes the fields of a test SPS bit by bit. */
class Bits {
  private bits: number[] = [];
  put(value: number, count: number): this {
    for (let index = count - 1; index >= 0; index--) this.bits.push((value >> index) & 1);
    return this;
  }
  ue(value: number): this {
    const code = value + 1;
    const length = Math.floor(Math.log2(code)) + 1;
    return this.put(0, length - 1).put(code, length);
  }
  bytes(): Uint8Array {
    const bits = [...this.bits, 1];
    while (bits.length % 8 !== 0) bits.push(0);
    const out = new Uint8Array(bits.length / 8);
    bits.forEach((bit, index) => (out[index >> 3]! |= bit << (7 - (index & 7))));
    return out;
  }
}

/** A Baseline SPS NAL unit (header included) with a video signal type and the given colour description. */
function sps(fullRange: boolean, colours: [number, number, number] | null): Uint8Array {
  const bits = new Bits().put(66, 8).put(0xc0, 8).put(31, 8).ue(0).ue(0).ue(2).ue(1).put(0, 1).ue(79).ue(44).put(1, 1).put(1, 1).put(0, 1);
  bits.put(1, 1).put(0, 1).put(0, 1).put(1, 1).put(5, 3).put(fullRange ? 1 : 0, 1);
  if (colours) bits.put(1, 1).put(colours[0], 8).put(colours[1], 8).put(colours[2], 8);
  else bits.put(0, 1);
  bits.put(0, 1).put(0, 1).put(0, 1).put(0, 1).put(0, 1).put(0, 1);
  return new Uint8Array([0x67, ...escapeNal(bits.bytes())]);
}

const PPS = new Uint8Array([0x68, 0xce, 0x3c, 0x80]);

function avcC(spsNal: Uint8Array, ppsNal = PPS): Uint8Array {
  return new Uint8Array([1, 66, 0xc0, 31, 0xff, 0xe1, spsNal.length >> 8, spsNal.length & 0xff, ...spsNal, 1, ppsNal.length >> 8, ppsNal.length & 0xff, ...ppsNal]);
}

const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

test('emulation prevention bytes go in and come out again', () => {
  const plain = new Uint8Array([1, 0, 0, 1, 0, 0, 0, 3, 0, 0, 2]);
  const escaped = escapeNal(plain);
  assert.deepEqual([...escaped], [1, 0, 0, 3, 1, 0, 0, 3, 0, 3, 0, 0, 3, 2]);
  assert.deepEqual([...unescapeNal(escaped)], [...plain]);
});

test('an SPS says its range and where an unspecified colour description sits', () => {
  const colour = readSpsColour(sps(true, [2, 2, 2]));
  assert.equal(colour?.fullRange, true);
  assert.ok(colour?.unspecifiedAt !== undefined);
  assert.deepEqual(readSpsColour(sps(false, [1, 1, 1])), { fullRange: false });
  assert.deepEqual(readSpsColour(sps(false, null)), { fullRange: false });
  assert.equal(readSpsColour(new Uint8Array([0x68, 1, 2, 3])), null);
});

test('WebKit: the reported range follows the SPS, and BT.709 is written where the SPS left colours unspecified', () => {
  const config: VideoDecoderConfig = {
    codec: 'avc1.42c01f',
    description: avcC(sps(false, [2, 2, 2])),
    colorSpace: { primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'bt709', fullRange: true },
  };
  fixDecoderConfig(config, { writeColours: true, userAgent: SAFARI });
  assert.equal(config.colorSpace?.fullRange, false);
  const description = new Uint8Array(config.description as Uint8Array);
  const length = (description[6]! << 8) | description[7]!;
  const written = readSpsColour(description.subarray(8, 8 + length));
  assert.deepEqual(written, { fullRange: false });
  const at = readSpsColour(sps(false, [2, 2, 2]))!.unspecifiedAt!;
  const payload = unescapeNal(description.subarray(9, 8 + length));
  const byteAt = (bit: number): number => {
    let value = 0;
    for (let index = 0; index < 8; index++) value = value * 2 + ((payload[(bit + index) >> 3]! >> (7 - ((bit + index) & 7))) & 1);
    return value;
  };
  assert.deepEqual([byteAt(at), byteAt(at + 8), byteAt(at + 16)], [1, 13, 1]);
  assert.equal(description[8 + length], 1);
  assert.deepEqual([...description.subarray(8 + length + 3)], [...PPS]);
});

test('colours are left alone outside WebKit, when asked not to write them, and for another matrix', () => {
  for (const [userAgent, writeColours, matrix] of [
    [CHROME, true, 'bt709'],
    [SAFARI, false, 'bt709'],
    [SAFARI, true, 'smpte170m'],
  ] as const) {
    const description = avcC(sps(false, [2, 2, 2]));
    const config: VideoDecoderConfig = { codec: 'avc1.42c01f', description, colorSpace: { primaries: 'bt709', transfer: 'bt709', matrix, fullRange: false } };
    fixDecoderConfig(config, { writeColours, userAgent });
    assert.deepEqual([...(config.description as Uint8Array)], [...description]);
  }
});

test('parameter sets written with their NAL header twice are written with it once', () => {
  const plain = sps(false, null);
  const doubled = avcC(new Uint8Array([0x67, ...plain]), new Uint8Array([0x68, ...PPS]));
  const config: VideoDecoderConfig = { codec: 'avc1.42c01f', description: doubled };
  fixDecoderConfig(config, { writeColours: true, userAgent: CHROME });
  assert.deepEqual([...(config.description as Uint8Array)], [...avcC(plain)]);
  assert.equal(undoubleAvcHeaders(avcC(plain)), null);
});

test('RGB becomes BT.709 limited range I420', () => {
  const picture = (r: number, g: number, b: number): Uint8Array => {
    const planes = new Uint8Array(6);
    rgbaToI420(new Uint8ClampedArray(Array.from({ length: 4 }, () => [r, g, b, 255]).flat()), 2, 2, planes);
    return planes;
  };
  assert.deepEqual([...picture(255, 255, 255)], [235, 235, 235, 235, 128, 128]);
  assert.deepEqual([...picture(0, 0, 0)], [16, 16, 16, 16, 128, 128]);
  assert.deepEqual([...picture(255, 0, 0)], [63, 63, 63, 63, 102, 240]);
});

const frame = (timestamp: number, closed: number[] = []): { timestamp: number; close(): void } => ({ timestamp, close: () => closed.push(timestamp) });

test('frames are held and handed on by timestamp', () => {
  const passed: number[] = [];
  const order = new FrameOrder((held: { timestamp: number }) => passed.push(held.timestamp), () => false, 60_000);
  order.size = 2;
  for (const at of [30, 10, 20, 50, 40]) order.add(frame(at));
  assert.deepEqual(passed, [10, 20, 30]);
  order.passAll();
  assert.deepEqual(passed, [10, 20, 30, 40, 50]);
  const closed: number[] = [];
  order.add(frame(60, closed));
  order.drop();
  assert.deepEqual(closed, [60]);
});

test('chunks wait while too many frames are out, and go in as frames close or the gate opens', () => {
  const sent: number[] = [];
  const gate = new DecoderGate<number>((chunk) => sent.push(chunk), 2, 60_000, 60_000);
  for (const chunk of [1, 2, 3, 4]) gate.add(chunk);
  assert.deepEqual(sent, [1, 2]);
  assert.equal(gate.queued, 2);
  gate.frameOut();
  assert.deepEqual(sent, [1, 2]);
  gate.frameClosed();
  assert.deepEqual(sent, [1, 2, 3]);
  gate.open();
  assert.deepEqual(sent, [1, 2, 3, 4]);
  gate.clear();
});

test('the size a clip shows longest', () => {
  assert.equal(longestShown([], 10), null);
  assert.deepEqual(
    longestShown(
      [
        { at: 0, width: 1920, height: 1080 },
        { at: 2, width: 1080, height: 1920 },
        { at: 9, width: 1920, height: 1080 },
      ],
      10,
    ),
    { width: 1080, height: 1920 },
  );
});
