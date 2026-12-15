import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resumePlace } from '../src/app/resume-model.ts';
import { shortText, repeats, summarizeEdits, type Run } from '../src/app/edit-summary.ts';
import { centerSpot, stepSpot, spotRect } from '../src/comments/spot.ts';

test('reload recovery rejects expired, future, or malformed positions', () => {
  const now = 100000;
  const local = {
    version: null,
    ratio: null,
    time: 4.2,
    playing: false,
    muted: true,
    panel: 'tweaks',
    focus: 'Play',
    grid: false,
    at: now - 100,
    offset: 2,
    zoom: 2,
  };
  assert.deepEqual(resumePlace(JSON.stringify(local), now), local);
  for (const patch of [{ zoom: 0 }, { time: '1' }, { offset: -1 }, { at: now + 1 }, { at: 1 }, { focus: {} }, { muted: 0 }])
    assert.equal(resumePlace(JSON.stringify({ ...local, ...patch }), now), null);
  assert.equal(resumePlace('[', now), null);
});
test('a keyboard spot can grow backwards and stays inside the picture while moving', () => {
  const a = stepSpot(centerSpot, 'ArrowLeft', true)!;
  const b = stepSpot(a, 'ArrowUp', true)!;
  assert.deepEqual(spotRect(b), { x: 0.45, y: 0.4, w: 0.05, h: 0.1 });
  let pinned = b;
  for (let i = 0; i < 25; i++) pinned = stepSpot(pinned, 'ArrowUp', false)!;
  assert.equal(spotRect(pinned).y, 0);
  assert.equal(stepSpot(b, 'Enter', true), null);
  assert.deepEqual(stepSpot(a, 'ArrowRight', true), centerSpot);
});
test('summaries distinguish typed words, colors, layers, fonts, and timing, without including data from scene scripts', () => {
  const docs = new Map<string, { kind: string; text: string }>();
  const put = (key: string, data: object) => docs.set('modules/' + key + '.json', { kind: 'json', text: JSON.stringify({ v: 1, ...data }) });
  put('retouched', { layers: [{ id: 'coin:1/span', label: 'Heading', px: { v: 18 } }] });
  put('recut', { scenes: [{ id: 'coin', dur: { was: 3, v: 6 } }] });
  put('retyped', { lines: [{ was: 'First', v: 'Later' }] });
  put('refaced', { sans: { v: 'New' } });
  put('recolored', { colors: [{ was: '#123456', v: '#333333' }] });
  docs.set('modules/scene-coin.js', { kind: 'js', text: 'never include the script' });
  const edits = summarizeEdits(new Map(), docs);
  assert.deepEqual(
    edits.map((e) => e.kind),
    ['retype', 'reface', 'recolor', 'restyle', 'recut'],
  );
  assert.equal(edits[0]?.from, 'First');
  assert.equal(edits[0]?.to, 'Later');
  assert.equal(edits.at(-1)?.scene, 'coin');
  assert.equal([...shortText('\u{1f415} '.repeat(100))].length, 80);
  assert.ok(!JSON.stringify(edits).includes('never include'));
});
test('three similar replays produce one event and stale trips are ignored', () => {
  const seen: Run[] = [];
  const add = (at: number, from = 3) => repeats(seen, { from, to: 6, at });
  assert.ok(!add(0) && !add(150000) && !add(151000, 3.1) && !add(153000, 4));
  assert.ok(add(158000));
  assert.ok(!add(160000));
});
