import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isRetouchPoints,
  paletteLink,
  parseRetouchedRecord,
  readSays,
  serializeRetouchedRecord,
  setRetouchProperty,
  withPaletteLinks,
  retouchedWithPaletteLinks,
  type RetouchTarget,
} from '../src/index.ts';

const at = { cls: 'card', kin: '0/1', at: 1 };

describe('moves, turns, stretches and duplicates set by hand', () => {
  it('reads a move, a turn, a stretch and a lock, and passes over other shapes', () => {
    const { layers } = parseRetouchedRecord({
      v: 1,
      layers: [
        { id: 'a:1/div', ...at, move: { was: '0 0', v: '-40 120.5' }, turn: { was: 0, v: 15 }, tall: { was: 1, v: 2 }, lock: { was: 0, v: 1 } },
        { id: 'a:2/div', ...at, move: { was: '1 0', v: '4 4' }, turn: { was: 0, v: 200 }, tall: { was: 1, v: 11 } },
      ],
    });
    assert.equal(layers.length, 1);
    assert.deepEqual(layers[0]!.move, { was: '0 0', v: '-40 120.5' });
    assert.deepEqual(layers[0]!.turn, { was: 0, v: 15 });
    assert.deepEqual(layers[0]!.tall, { was: 1, v: 2 });
    assert.deepEqual(layers[0]!.lock, { was: 0, v: 1 });
  });

  it('takes points only on a shape or a painted thing, in either form', () => {
    assert.equal(isRetouchPoints('3 12.5 -4;0 1 1'), true);
    assert.equal(isRetouchPoints('k3f9a@3 12.5 -4|b2@0 1 1'), true);
    assert.equal(isRetouchPoints('3 12.5'), false);
    const { layers } = parseRetouchedRecord({
      v: 1,
      layers: [
        { id: 'a:1/path', ...at, points: { was: '0', v: '3 12.5 -4' } },
        { id: 'a:2/i', ...at, points: { was: '0', v: 'k3f9a@3 1 1' } },
        { id: 'a:3/div', ...at, points: { was: '0', v: '3 1 1' } },
      ],
    });
    assert.deepEqual(
      layers.map((layer) => layer.id),
      ['a:1/path', 'a:2/i'],
    );
  });

  it('reads palette names and the line-wide flag on colours and text styles', () => {
    const { layers } = parseRetouchedRecord({
      v: 1,
      layers: [{ id: 'a:1/h1', ...at, root: 'k3', ink: { was: '#111111', v: '#222222', from: '#111111', to: '#zzzzzz', all: 1 }, px: { was: 20, v: 30, all: 1 } }],
    });
    assert.deepEqual(layers[0]!.ink, { was: '#111111', v: '#222222', from: '#111111', all: 1 });
    assert.deepEqual(layers[0]!.px, { was: 20, v: 30, all: 1 });
    assert.equal(layers[0]!.root, 'k3');
  });

  it('keeps duplicates under copies with their words, after the other entries', () => {
    const text = JSON.stringify({
      v: 1,
      layers: [{ id: 'a:1/h1', ...at, size: { was: 1, v: 2 } }],
      copies: [{ id: 'a:1.1/h1', ...at, move: { was: '0 0', v: '10 0' }, says: { '0': 'Hello', '0.1': 'there', bad: 'x', '0.2': '' } }],
    });
    const record = parseRetouchedRecord(JSON.parse(text));
    assert.equal(record.layers.length, 2);
    const copy = record.layers[1]!;
    assert.deepEqual(copy.copy, { was: 0, v: 1 });
    assert.deepEqual([...readSays(copy)], [
      ['0', 'Hello'],
      ['0.1', 'there'],
    ]);
    const again = JSON.parse(serializeRetouchedRecord(record)!) as { layers: unknown[]; copies: { says: unknown; copy?: unknown }[] };
    assert.equal(again.layers.length, 1);
    assert.deepEqual(again.copies[0]!.says, { '0': 'Hello', '0.1': 'there' });
    assert.equal(again.copies[0]!.copy, undefined);
  });

  it('changes a duplicate only once it exists, and keeps its place', () => {
    const twin: RetouchTarget = { id: 'a:1.1/h1', ...at, twin: true };
    const none = parseRetouchedRecord({ v: 1, layers: [] });
    assert.equal(setRetouchProperty(none, twin, { property: 'size', value: { was: 1, v: 2 } }), none);
    let record = setRetouchProperty(none, twin, { property: 'copy', value: { was: 0, v: 1 } });
    record = setRetouchProperty(record, { id: 'a:2/h2', ...at }, { property: 'size', value: { was: 1, v: 3 } });
    record = setRetouchProperty(record, twin, { property: 'size', value: { was: 1, v: 2 } });
    assert.deepEqual(
      record.layers.map((layer) => layer.id),
      ['a:1.1/h1', 'a:2/h2'],
    );
  });

  it('names palette colours only when one matches, and shows a pair through the swaps', () => {
    const palette = ['#112233', '#445566'];
    assert.deepEqual(paletteLink('#112233', '#445566', palette, []), { from: '#112233', to: '#445566' });
    assert.deepEqual(paletteLink('#112233', '#ffffff', palette, []), { from: '#112233' });
    const [shown] = withPaletteLinks(
      [{ id: 'a:1/div', ...at, fill: { was: '#112233', v: '#44556680', to: '#445566' } }],
      [{ was: '#445566', v: '#abcdef' }],
      (color) => palette.includes(color),
    );
    assert.deepEqual(shown!.fill, { was: '#112233', v: '#abcdef80', to: '#445566' });
    const record = parseRetouchedRecord(JSON.parse(serializeRetouchedRecord({ layers: [{ id: 'a:1/div', ...at, fill: { was: '#112233', v: '#445566', from: '#112233', to: '#445566' } }] })!));
    assert.equal(record.layers[0]!.fill?.to, '#445566', 'the link is kept in the file');
    assert.equal(retouchedWithPaletteLinks(record, [{ was: '#445566', v: '#abcdef' }], new Set(palette))!.layers[0]!.fill?.v, '#abcdef');
    const plain = { layers: [{ id: 'a:1/div', ...at, fill: { was: '#112233', v: '#999999' } }] };
    assert.equal(retouchedWithPaletteLinks(plain, [], new Set(palette)), plain);
  });
});
