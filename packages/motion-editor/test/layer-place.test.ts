import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { LayerLook, LayerPlace, LayerRow } from '@openartifactsai/motion-stage/protocol';
import {
  boxAt,
  changesOf,
  cornerScale,
  gripWrites,
  keepScale,
  moveRoom,
  moveTo,
  outward,
  placedOf,
  pointOnBox,
  roundMove,
  scaleTo,
  showsOnPicture,
  snapTurn,
  standOf,
  stretchTo,
  turnTo,
  turnedBounds,
  type Placed,
  type Stand,
} from '../src/layers/place.ts';

const FILM = { width: 1920, height: 1080 };

const place = (over: Partial<LayerPlace> = {}): LayerPlace => ({
  per: { x: 1, y: 1 },
  pivot: { x: 300, y: 250 },
  by: { x: 0, y: 0 },
  size: 1,
  whole: { x: 200, y: 200, w: 200, h: 100 },
  turn: 0,
  tall: 1,
  about: { x: 300, y: 250 },
  ...over,
});

function row(look: Partial<LayerLook>, box: [number, number, number, number] | null = [200, 200, 200, 100]): LayerRow {
  return {
    id: '0:0/div',
    kind: 'shape',
    round: false,
    name: 'Card',
    hidden: false,
    under: null,
    own: true,
    many: 0,
    texts: [],
    spans: [],
    at: 0 as LayerRow['at'],
    enter: { how: [], from: 0 as LayerRow['at'], to: 0 as LayerRow['at'] },
    leave: { how: [], from: 0 as LayerRow['at'], to: 0 as LayerRow['at'] },
    box,
    wordsBox: null,
    look: { size: 1, move: '0 0', tall: 1, turn: 0, place: place(), ...look } as LayerLook,
    kids: [],
    sole: null,
    whole: false,
    drawn: '',
    full: false,
  };
}

const placed = (look: Partial<LayerLook> = {}): Placed => {
  const p = placedOf(row(look), FILM);
  assert.ok(p);
  return p;
};
const still = (p: Placed): Stand => ({ by: { ...p.by }, size: p.size, tall: p.tall, turn: p.turn });

test('a layer that can be neither moved nor scaled has no frame', () => {
  assert.equal(placedOf(row({ move: null, size: null }), FILM), null);
  assert.equal(placedOf(row({ place: undefined }), FILM), null);
  assert.equal(placedOf(row({}, null), FILM), null);
  const p = placed({ tall: null, turn: null });
  assert.deepEqual([p.moves, p.scales, p.stretches, p.turns], [true, true, false, false]);
});

test('a box running off the picture keeps the part of the whole beyond the edge', () => {
  const p = placedOf(row({ place: place({ whole: { x: -50, y: 200, w: 250, h: 100 } }) }, [0, 200, 200, 100]), FILM);
  assert.deepEqual(p?.box, { x: -50, y: 200, w: 250, h: 100 });
});

test('the stand reads what is dragged, then set by hand, then the film', () => {
  const r = row({ size: 1.5, place: place({ size: 1.5 }) });
  const p = placedOf(r, FILM)!;
  assert.deepEqual(standOf(r, p, () => null), { by: { x: 0, y: 0 }, size: 1.5, tall: 1, turn: 0 });
  const values: Record<string, string | number> = { move: '10 -5', size: 2, tall: 0.5, turn: 30 };
  assert.deepEqual(standOf(r, p, (k) => values[k] ?? null), { by: { x: 10, y: -5 }, size: 2, tall: 0.5, turn: 30 });
});

test('a move lands to the precision one unit shows, and keeps a tenth of the box on the picture', () => {
  assert.equal(roundMove(12.345, 1), 12);
  assert.equal(roundMove(12.345, 2), 12.3);
  assert.equal(roundMove(12.345, 20), 12.35);
  assert.equal(roundMove(-0.2, 1), 0);
  assert.deepEqual(moveRoom(200, 1920), [-180, 1900]);
  const p = placed();
  assert.deepEqual(moveTo(p, still(p), 260, 150, FILM).by, { x: 60, y: -50 });
  assert.deepEqual(moveTo(p, still(p), -1000, 5000, FILM).by, { x: -380, y: 870 });
  const halved = placed({ place: place({ per: { x: 0.5, y: 0.5 } }) });
  assert.deepEqual(moveTo(halved, still(halved), 300, 200, FILM).by, { x: 200, y: 0 });
});

test('scaling from a corner keeps the opposite corner where it was', () => {
  const p = placed();
  const s = still(p);
  assert.equal(cornerScale(p, s, 'se', 200, 100), 2);
  const bigger = scaleTo(p, s, 'se', 2, FILM);
  assert.equal(bigger.size, 2);
  assert.deepEqual(boxAt(p, bigger), { x: 200, y: 200, w: 400, h: 200 });
  const fromNw = scaleTo(p, s, 'nw', 2, FILM);
  const box = boxAt(p, fromNw);
  assert.deepEqual([box.x + box.w, box.y + box.h], [400, 300]);
  assert.equal(keepScale(s, 9), 3);
  assert.equal(keepScale({ ...s, size: 3.5 }, 9), 3.5);
  assert.equal(keepScale(s, 1.23456, true), 1.2346);
});

test('stretching from a side changes the height over the width, the far side held', () => {
  const p = placed();
  const s = still(p);
  const taller = stretchTo(p, s, 's', 200, FILM);
  assert.deepEqual([taller.size, taller.tall], [1, 2]);
  assert.deepEqual(boxAt(p, taller), { x: 200, y: 200, w: 200, h: 200 });
  const wider = stretchTo(p, s, 'w', 400, FILM);
  assert.deepEqual([wider.size, wider.tall], [2, 0.5]);
  const box = boxAt(p, wider);
  assert.deepEqual([box.x + box.w, box.h], [400, 100]);
  assert.deepEqual(stretchTo(placed({ tall: null }), s, 's', 200, FILM), s);
});

test('a turn lands in whole degrees within a half turn either way, mirrored where the layer is', () => {
  const p = placed();
  assert.equal(turnTo(p, still(p), 200.4).turn, -160);
  assert.equal(turnTo(p, still(p), -180).turn, 180);
  const mirrored = placed({ place: place({ per: { x: -1, y: 1 } }) });
  assert.equal(turnTo(mirrored, still(mirrored), 30).turn, -30);
  assert.equal(snapTurn(88, false), 90);
  assert.equal(snapTurn(84.4, false), 84);
  assert.equal(snapTurn(52, true), 45);
  assert.equal(snapTurn(-200, true), 165);
});

test('a turned box is bounded by its turned corners', () => {
  const p = placed();
  const s = { ...still(p), turn: 90 };
  const c = pointOnBox(p, s, 0, 0);
  assert.deepEqual([Math.round(c.x), Math.round(c.y)], [350, 150]);
  const b = turnedBounds(p, s);
  assert.deepEqual([b.x, b.y, b.w, b.h].map(Math.round), [250, 150, 100, 200]);
});

test('a layer moved far off the picture no longer shows on it', () => {
  const p = placed();
  assert.equal(showsOnPicture(p, still(p), FILM), true);
  assert.equal(showsOnPicture(p, { ...still(p), by: { x: 5000, y: 0 } }, FILM), false);
});

test('a drag writes a turn alone, or the scale and stretch with the move that holds the far side', () => {
  const p = placed();
  const s: Stand = { by: { x: 4, y: -2 }, size: 1.5, tall: 0.8, turn: 15 };
  assert.deepEqual(changesOf(p, 'turn', s), [['turn', 15]]);
  assert.deepEqual(changesOf(p, 'move', s), [['move', '4 -2']]);
  assert.deepEqual(changesOf(p, 'size', s), [['size', 1.5], ['move', '4 -2']]);
  assert.deepEqual(changesOf(p, 'tall', s), [['tall', 0.8], ['size', 1.5], ['move', '4 -2']]);
  assert.deepEqual(changesOf(placed({ move: null }), 'size', s), [['size', 1.5]]);
  assert.deepEqual(['move', 'turn', 'n', 'se'].map((g) => gripWrites(g as 'move')), ['move', 'turn', 'tall', 'size']);
  assert.equal(outward('nw', 10, 20), -30);
  assert.equal(outward('e', 10, 20), 10);
});
