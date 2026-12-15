import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiffSamples } from '../src/clip/aiff.ts';

function sound(kind: string, depth: number, values: number[]): ArrayBuffer {
  const header = kind ? 58 : 54;
  const bytes = new ArrayBuffer(header + values.length);
  const view = new DataView(bytes);
  const tag = (index: number, value: string): void => new Uint8Array(bytes, index, value.length).set(new TextEncoder().encode(value));
  tag(0, 'FORM');
  view.setUint32(4, bytes.byteLength - 8);
  tag(8, kind ? 'AIFC' : 'AIFF');
  tag(12, 'COMM');
  view.setUint32(16, kind ? 22 : 18);
  view.setUint16(20, 1);
  view.setUint32(22, 2);
  view.setUint16(26, depth);
  view.setUint16(28, 0x400e);
  view.setUint32(30, 0xac440000);
  if (kind) tag(38, kind);
  tag(header - 16, 'SSND');
  view.setUint32(header - 12, 8 + values.length);
  new Uint8Array(bytes, header).set(values);
  return bytes;
}
test('AIFF and AIFC samples include signed big-endian and little-endian PCM, and floats', () => {
  for (const file of [
    sound('', 16, [0xc0, 0, 0x40, 0]),
    sound('', 24, [0xc0, 0, 0, 0x40, 0, 0]),
    sound('sowt', 16, [0, 0xc0, 0, 0x40]),
    sound('fl32', 32, [0xbf, 0, 0, 0, 0x3f, 0, 0, 0]),
  ]) {
    const clip = aiffSamples(file);
    assert.equal(clip?.sampleRate, 44100);
    assert.deepEqual(clip?.planes[0], Float32Array.of(-0.5, 0.5));
  }
});
test('truncation, invalid chunk boundaries and unsupported compression are rejected before allocation', () => {
  const good = sound('NONE', 8, [0, 0]);
  for (let i = 0; i < good.byteLength; i++) assert.equal(aiffSamples(good.slice(0, i)), null);
  const view = new DataView(good);
  view.setUint32(22, 0xffffffff);
  assert.equal(aiffSamples(good), null);
  view.setUint32(22, 2);
  view.setUint32(50, 0xffffffff);
  assert.equal(aiffSamples(good), null);
  assert.equal(aiffSamples(sound('ulaw', 8, [0, 0])), null);
});
