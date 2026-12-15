import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { StageMeta } from '@openartifactsai/motion-stage';
import { playSeconds, filmSeconds } from '@openartifactsai/motion-core';
import { changedArea, moments, readInspection, sampleControls, trialValues } from '../src/inspection/request.ts';

test('a request must have a stable id and a bounded set of finite samples', () => {
  assert.equal(readInspection({ n: null }), null);
  assert.equal(readInspection({ n: '' }), null);
  assert.equal(readInspection({ n: Infinity }), null);
  const ask = readInspection({ n: 'a', controls: true, times: [0, null, NaN, 2, 4, ...Array.from({ length: 24 }, () => 0.5)] })!;
  assert.equal(ask.times.length, 16);
  assert.deepEqual(ask.times.slice(0, 3), [0, 2, 4]);
  assert.equal(ask.controls, true);
  assert.deepEqual(moments({ ...ask, full: true, times: [99, 1] }, { duration: playSeconds(10), parts: [] }), [10]);
});

test('control measurements count each changed pixel once and sample both ends', () => {
  const pixels = Uint8ClampedArray.of(0, 0, 0, 255, 50, 50, 50, 255);
  const right = Uint8ClampedArray.of(15, 3, 0, 255, 70, 71, 80, 255);
  assert.equal(changedArea(pixels, right), 0.5);
  assert.equal(changedArea(pixels, pixels), 0);
  assert.deepEqual(trialValues({ id: 'on', label: 'Visible', kind: 'switch', value: true }), [false, true]);
  assert.deepEqual(trialValues({ id: 'c', label: 'Shade', kind: 'choice', value: 'tan', options: ['grey', 'tan'] }), ['grey', 'tan']);
});

test('played time covers discontiguous pieces of the requested scene and skips intervening scenes', () => {
  const part = (id: string, t: number, dur: number) => ({ key: id, label: id, own: id, a0: filmSeconds(t), p0: playSeconds(t), nat: dur, dur });
  const parts: StageMeta['parts'] = [
    { ...part('a1', 0, 3), split: { of: 'a', from: 0, was: 5 } },
    part('b', 3, 7),
    { ...part('a2', 10, 2), split: { of: 'a', from: 3, was: 5 } },
  ];
  const meta = { parts, duration: playSeconds(12) };
  const query = readInspection({ n: 1, scene: 'a', times: [-0.5, 1, 2.99, 3, 3.5, 12] })!;
  assert.deepEqual(moments(query, meta), [0, 1, 2.99, 10, 10.5, 12]);
  assert.deepEqual(moments({ ...query, scene: 'gone' }, meta), []);
  const samples = sampleControls(parts, 'a', false);
  assert.equal(samples.length, 20);
  assert.ok(samples.every((t) => t < 3 || t >= 10));
  assert.equal(sampleControls(parts, 'a', true).length, 16);
});
