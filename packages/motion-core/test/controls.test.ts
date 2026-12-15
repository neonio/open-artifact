import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  WHOLE_FILM,
  MOVEMENT_CONTROLS,
  spreadSettings,
  controlBoard,
  controlCurve,
  controlLabel,
  controlSetting,
  isKeySequence,
  keyNear,
  placeKey,
  playControls,
  readControls,
  readMotionKeys,
  readTuning,
  retimeFields,
  retimeTuning,
  setControl,
  timedSceneText,
  tuningText,
  videoWritesProblem,
  type MotionKey,
  type SliderField,
} from '../src/index.ts';

const dial = { id: 'wind', label: 'Wind', min: -20, max: 20, value: 2, unit: 'px/s', step: 1 };
const scene = { id: 'lake', dur: 3, controls: [dial] };
const input = { fps: 24, scenes: [scene, { id: 'hill', dur: 1 }], controls: [{ ...dial, value: 4, group: 'Air' }] };
const slider = readControls([dial])[0] as SliderField;
const track: MotionKey[] = [
  [0, 5],
  [2, 11],
  [4, 15],
];

describe('Controls on a film and on a scene', () => {
  it('shares only compatible fixed settings and only with scenes that can use them', () => {
    const sky = { id: 'sky', label: 'Sky', options: ['Sun', 'Rain'], value: 'Sun' };
    const clock = { ...dial, id: 'hold', lengthens: true };
    const scenes = [
      { id: 'lake', dur: 3, controls: [dial, clock, sky] },
      { id: 'hill', dur: 3, controls: [dial, clock, sky] },
      { id: 'path', dur: 3, controls: [{ ...sky, options: ['Sun', 'Snow'] }] },
    ];
    const board = controlBoard({ scenes }, null);
    const local = board.fields.get('lake')!;
    const applied = MOVEMENT_CONTROLS.find((field) => field.id === '_bounce')!;
    for (const field of [...local, applied]) {
      board.tuning = setControl(board.tuning, 'lake', field, {
        value: field.id === 'sky' ? 'Rain' : field === applied ? 0.5 : 3,
        keys: [],
      });
    }
    const visible = (scene: string): string[] => (scene === 'path' ? ['_bounce'] : []);
    const fields = [...local, applied];
    const unedited = { ...board, tuning: setControl([], 'hill', local[2]!, { value: 'Rain', keys: [] }) };
    assert.equal(spreadSettings(unedited, 'lake', fields, visible), unedited.tuning);
    const rows = spreadSettings(board, 'lake', fields, visible);
    assert.deepEqual(
      rows.slice(board.tuning.length).map((r) => [r.scene, r.id, r.v]),
      [
        ['hill', 'sky', 'Rain'],
        ['path', '_bounce', 0.5],
      ],
    );
    assert.equal(spreadSettings({ ...board, tuning: rows }, 'lake', fields, visible), rows);
  });

  it('uses only well-formed switches, distinct choices and bounded numbers, with the first occurrence of each id', () => {
    const got = readControls([
      { id: 'sky', label: 'The sky', options: ['A', 'A'], value: 'A' },
      { id: '_reserved', label: 'Button', value: false },
      { id: 'day', label: 'Day', value: true },
      { id: 'sky', label: ' \tSky\n tone ', options: ['A', 'B'], value: 'A' },
      dial,
      { ...dial, value: 3 },
      { ...dial, id: 'roof', value: 21 },
    ]);
    assert.deepEqual(
      got.map((c) => [c.label, c.kind]),
      [
        ['Day', 'switch'],
        ['Sky tone', 'choice'],
        ['Wind', 'range'],
      ],
    );
    assert.equal(controlLabel(slider, -8), '-8\u00a0px/s');
    assert.equal(controlLabel({ ...slider, stops: ['Quiet', 'Loud'] }, 20), 'Loud');
    assert.equal(readControls(Array.from({ length: 30 }, (_, i) => ({ ...dial, id: 'a' + i }))).length, 12);
    assert.equal(
      readControls(
        Array.from({ length: 50 }, (_, i) => ({ ...dial, id: 'a' + i, group: 'g' + i })),
        true,
      ).length,
      8,
    );
  });

  it('resolves a local value before the film setting and leaves fallback values and other scenes alone', () => {
    const whole = readControls(input.controls, true)[0]!;
    const global = setControl([], WHOLE_FILM, whole, { value: 7, keys: [] });
    const records = setControl(global, 'lake', slider, { value: -2, keys: [] });
    const runtime = playControls(controlBoard(input, tuningText(records)));
    assert.equal(runtime.read('lake', 'wind', 9, 0), -2);
    assert.equal(runtime.read('hill', 'wind', 0, 0), 7);
    assert.equal(runtime.read('lake', 'toString', 'mine', 0), 'mine');
    assert.equal(runtime.distance('lake', 'wind', 9, 2), -4);
    assert.equal(runtime.distance('hill', 'none', 3, 2), 6);
    assert.equal(controlSetting(records, 'lake', { ...slider, value: 6 }).value, 6);
    assert.deepEqual(setControl(records, 'lake', slider, { value: 2, keys: [] }), global);
  });

  it('reports time reads for keyed controls and integrals, including an integral with no matching field', () => {
    const keys = setControl([], 'lake', slider, { value: 2, keys: track });
    let reads = 0;
    const player = playControls(controlBoard(input, tuningText(keys)), () => reads++);
    assert.equal(player.read('hill', 'wind', 0, 1), 4);
    assert.equal(player.read('hill', 'rain', true, 1), true);
    assert.equal(reads, 0);
    assert.equal(player.read('lake', 'wind', 0, 2), 11);
    assert.equal(reads, 1);
    assert.equal(player.distance('hill', 'wind', 0, 2), 8);
    assert.equal(player.distance('hill', 'rain', 2, 3), 6);
    assert.equal(reads, 3);
  });

  it('keeps by-hand keys only while the authored keys and value agree, and retimes both sides', () => {
    const original = { ...slider, keys: track };
    const picked = setControl([], 'lake', original, { value: 7, keys: [[2, 7]] });
    const parsed = readTuning(tuningText(picked));
    assert.deepEqual(parsed, picked);
    assert.deepEqual(controlSetting(parsed, 'lake', slider), { value: 2, keys: [] });
    const shift = (t: number) => t * 2 - 1;
    const retimed = retimeTuning(parsed, 'lake', shift);
    const revised = readControls(retimeFields([original], shift))[0]!;
    assert.deepEqual(controlSetting(retimed, 'lake', revised), { value: 7, keys: [[3, 7]] });
    assert.deepEqual(
      readTuning({
        v: 1,
        values: [
          {
            ...picked[0],
            keys: {
              was: [],
              v: [
                [0, 0],
                [0, 2],
              ],
            },
          },
        ],
      }),
      [],
    );
    assert.deepEqual(readTuning({ v: 2, values: picked }), []);
  });

  it('changes length in frames only if the resulting durations all fit', () => {
    const file = { ...input, scenes: [{ ...scene, controls: [{ ...dial, lengthens: true }] }, input.scenes[1]] };
    const setting = (value: number) => tuningText(setControl([], 'lake', slider, { value, keys: [] }));
    assert.equal(controlBoard(file, setting(-1)).error, 'short');
    assert.equal(controlBoard(file, setting(2.51)).lengths.get('lake'), 3.5);
    assert.equal(timedSceneText(JSON.stringify(file), setting(-1)), JSON.stringify(file));
    const long = { ...file, scenes: [file.scenes[0], { id: 'road', dur: 35997 }] };
    assert.equal(controlBoard(long, setting(5)).error, 'long');
    assert.equal(playControls(controlBoard(long, setting(5))).read('lake', 'wind', 0, 0), 2);
  });

  it('allows inspection while preventing agent writes and deletes of the page\u2019s records', () => {
    for (const path of ['modules/tuned.json', 'modules/clip-music.json', 'sources/on', 'version-edits/night.tuned.json']) {
      assert.equal(videoWritesProblem([{ op: 'delete', path }], () => undefined)?.code, 'READ_ONLY_PATH');
    }
  });
});

describe('Time-varying slider values', () => {
  it('orders the keys and drops close or invalid times before interpolation', () => {
    const keys = readMotionKeys(
      [
        [1, 50],
        [0, 0],
        ['0', 3],
        [0.0001, 3],
        [-1, -50],
      ],
      -10,
      10,
    );
    assert.deepEqual(keys, [
      [-1, -10],
      [0, 0],
      [1, 10],
    ]);
    assert.ok(isKeySequence(keys));
    assert.equal(keyNear(keys, 1.025), 2);
    assert.equal(keyNear(keys, 1.026), -1);
    assert.equal(
      keyNear(keys, 1, (t) => t !== 1),
      -1,
    );
    assert.deepEqual(placeKey(keys, 2, -2, 5), [
      [-2, 5],
      [-1, -10],
      [0, 0],
    ]);
  });

  it('eases without overshoot, and integrates smoothly through keys and across time zero', () => {
    for (const ease of ['linear', 'smooth', 'hold'] as const) {
      const f = controlCurve(0, [[-1, -1], ...track, [5, 2]], ease);
      assert.equal(f.at(4), 15);
      assert.equal(f.at(6), 2);
      assert.equal(f.sum(0), 0);
      for (let i = -10; i < 60; i++) {
        const x = i / 10 + 0.017;
        assert.ok(f.at(x) >= -1 && f.at(x) <= 15);
        assert.ok(Math.abs((f.sum(x + 1e-5) - f.sum(x - 1e-5)) / 2e-5 - f.at(x)) < 1e-5);
      }
    }
    assert.equal(controlCurve(1, track, 'hold').sum(4), 32);
    assert.equal(controlCurve(1, track, 'linear').sum(2), 16);
    assert.equal(
      controlCurve(
        0,
        [
          [-1, -2],
          [1, 2],
        ],
        'linear',
      ).sum(-1),
      1,
    );
  });
});
