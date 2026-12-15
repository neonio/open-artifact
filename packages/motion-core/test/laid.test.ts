import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  LAID_ABOUT,
  MAX_LAID_ITEMS,
  MAX_LAID_VIDEOS,
  clampLaidBox,
  cleanLaidName,
  detachClipSound,
  detachSoundBlocker,
  laidPictureOrder,
  laidSceneKey,
  laidFilmEnd,
  laidLatestStart,
  laidSpan,
  laidVideosLeftOut,
  laidVideosLeftOutWhy,
  mergeLaid,
  moveLaidInOrder,
  moveLaidStart,
  newLaidId,
  planLaid,
  soundWithLaid,
  laidAssetKind,
  laidLineEnds,
  laidLineFrom,
  laidAtEdge,
  laidItemsOffTimeline,
  laidItemsOverlap,
  laidOrderRange,
  laidOverlapping,
  moveLaidLineEnd,
  moveLaidShapeInOrder,
  reorderLaidBy,
  type ClipSoundUse,
  type PlaySeconds,
  parseLaidRecord,
  placeLaidAt,
  removeLaidItem,
  resolveLaidItem,
  restoreDetachedSound,
  serializeLaidRecord,
  setLaidDuration,
  setLaidLayer,
  setLaidLevel,
  upsertLaidItem,
  type LaidItem,
  type LaidPart,
  type LaidRecord,
  withLaidMute,
  withoutLaidMute,
} from '../src/index.ts';

const photo = (id: string, extra: Partial<LaidItem> = {}): LaidItem => ({ id, kind: 'photo', asset: 'pic.png', scene: 'intro', at: 0, dur: 2, ...extra });
const video = (id: string, extra: Partial<LaidItem> = {}): LaidItem => ({ id, kind: 'video', asset: 'clip.mp4', scene: 'intro', at: 0, dur: 2, ...extra });
const parts: LaidPart[] = [
  { key: 'intro', start: 0, dur: 4 },
  { key: '_1', start: 4, dur: 6 },
];

describe('laid.json record', () => {
  it('reads each kind with its own fields', () => {
    const record = parseLaidRecord({
      v: 1,
      items: [
        { id: 'a1', kind: 'video', asset: 'clip.mp4', scene: 'intro', at: 1, dur: 2, from: 3, level: 0.5, box: { x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, fit: 'contain', layer: 'front' },
        { id: 'b2', kind: 'sound', asset: 'clip.mp4', scene: '_1', at: 0, dur: 3, of: 'intro' },
        { id: 'c3', kind: 'shape', scene: 'intro', at: 0, dur: 1, shape: 'arrow', ink: '#ff8800', weight: 0.02, points: ['sw', 'ne'] },
        { id: 'd4', kind: 'shape', scene: 'intro', at: 0, dur: 1, shape: 'rect', ink: 'accent', outline: true, round: 0.2, alpha: 0.5 },
      ],
      mutes: [{ scene: 'intro', asset: 'clip.mp4' }],
    });
    assert.equal(record.items.length, 4);
    assert.deepEqual(record.items[2], { id: 'c3', kind: 'shape', scene: 'intro', at: 0, dur: 1, shape: 'arrow', ink: '#ff8800', weight: 0.02, points: ['sw', 'ne'] });
    assert.deepEqual(record.mutes, [{ scene: 'intro', asset: 'clip.mp4' }]);
  });

  it('drops a whole entry when any field is wrong, never clamping it', () => {
    const wrong: unknown[] = [
      { ...photo('p1'), from: 1 },
      { ...photo('p2'), level: 0.5 },
      { ...photo('p3'), at: 301 },
      { ...photo('p4'), dur: 0.05 },
      { ...photo('p5'), box: { x: 1, y: 0, w: 0.5, h: 0.5 } },
      { ...photo('p6'), box: { x: -0.6, y: 0, w: 0.5, h: 0.5 } },
      { id: 's1', kind: 'sound', asset: 'a.mp3', scene: 'intro', at: 0, dur: 1, box: { x: 0, y: 0, w: 1, h: 1 } },
      { id: 's2', kind: 'sound', asset: 'a.mp3', scene: 'intro', at: 0, dur: 1, fit: 'cover' },
      { id: 's3', kind: 'sound', asset: 'a.mp3', scene: 'intro', at: 0, dur: 1, layer: 'front' },
      { ...video('v1'), of: 'intro' },
      { id: 'h1', kind: 'shape', scene: 'intro', at: 0, dur: 1, shape: 'line', ink: 'main', outline: true },
      { id: 'h2', kind: 'shape', scene: 'intro', at: 0, dur: 1, shape: 'oval', ink: 'main', round: 0.1 },
      { id: 'h3', kind: 'shape', scene: 'intro', at: 0, dur: 1, shape: 'rect', ink: 'main', points: ['w', 'e'] },
      { id: 'h4', kind: 'shape', scene: 'intro', at: 0, dur: 1, shape: 'rect', ink: 'pink' },
      { id: 'h5', kind: 'shape', asset: 'x.png', scene: 'intro', at: 0, dur: 1, shape: 'rect', ink: 'main' },
      { id: 'h6', kind: 'shape', scene: 'intro', at: 0, dur: 1, shape: 'rect', ink: 'main', weight: 0.2 },
      { ...photo('n1'), name: '  padded ' },
      { ...photo('n2'), name: 'a​b' },
      { ...photo('BAD') },
      { ...photo('s9'), scene: 'Intro' },
      { ...photo('ok') },
    ];
    const record = parseLaidRecord({ v: 1, items: wrong });
    assert.deepEqual(
      record.items.map((item) => item.id),
      ['ok'],
    );
  });

  it('keeps the first of a repeated id or mute, at most 32 of each', () => {
    const items = Array.from({ length: 40 }, (_, index) => photo(`p${index}`));
    const record = parseLaidRecord({ v: 1, items: [photo('p0', { at: 1 }), ...items], mutes: [{ scene: 'intro', asset: 'a.mp4' }, { scene: 'intro', asset: 'a.mp4' }] });
    assert.equal(record.items.length, MAX_LAID_ITEMS);
    assert.equal(record.items[0]!.at, 1);
    assert.equal(record.mutes.length, 1);
  });

  it('reads nothing from a later version or a list under another key', () => {
    assert.deepEqual(parseLaidRecord({ v: 2, items: [photo('a')] }).items, []);
    assert.deepEqual(parseLaidRecord({ v: 1, things: [photo('a')] }).items, []);
    assert.deepEqual(parseLaidRecord('{"v":1,"items":[{"id":"a","kind":"photo","asset":"p.png","scene":"_0","at":0,"dur":1}]}').items.length, 1);
  });

  it('writes the about text and deletes the file when empty', () => {
    assert.equal(serializeLaidRecord({ items: [], mutes: [] }), null);
    const text = serializeLaidRecord({ items: [photo('a')], mutes: [] })!;
    const json = JSON.parse(text) as { v: number; about: string; items: unknown[]; mutes: unknown[] };
    assert.equal(json.about, LAID_ABOUT);
    assert.deepEqual(json.mutes, []);
    assert.deepEqual(parseLaidRecord(text).items, [photo('a')]);
    assert.equal('about' in JSON.parse(serializeLaidRecord({ items: [photo('a')], mutes: [] }, { about: false })!), false);
  });

  it('cleans names and makes fresh ids', () => {
    assert.equal(cleanLaidName('  Logo  '), 'Logo');
    assert.equal(cleanLaidName(''), undefined);
    assert.equal(cleanLaidName('x'.repeat(61)), undefined);
    let n = 0;
    const id = newLaidId(['aaaaaa'], () => (n++ < 6 ? 10 / 36 : 11 / 36));
    assert.equal(id, 'bbbbbb');
    assert.equal(laidSceneKey(null, 2), '_2');
    assert.equal(laidSceneKey('intro', 0), 'intro');
  });

  it('puts a new item on top and replaces in place', () => {
    let record: LaidRecord = { items: [photo('a')], mutes: [] };
    record = upsertLaidItem(record, photo('b'));
    assert.deepEqual(record.items.map((item) => item.id), ['b', 'a']);
    record = upsertLaidItem(record, photo('a', { at: 1 }));
    assert.deepEqual(record.items.map((item) => [item.id, item.at]), [['b', 0], ['a', 1]]);
    assert.deepEqual(removeLaidItem(record, 'b').items.map((item) => item.id), ['a']);
  });

  it('fills in the look a record leaves out', () => {
    const shape = resolveLaidItem({ id: 'l', kind: 'shape', scene: 'intro', at: 0, dur: 1, shape: 'line', ink: 'main' });
    assert.deepEqual(shape.points, ['w', 'e']);
    assert.equal(shape.weight, 0.008);
    assert.deepEqual(shape.box, { x: 0, y: 0, w: 1, h: 1 });
    assert.equal(resolveLaidItem(photo('p')).level, 0);
    assert.equal(resolveLaidItem(video('v')).level, 1);
  });
});

describe('laid placement', () => {
  it('places an item on its scene, pulling a late start back from the end, and lets it run on over the next', () => {
    assert.deepEqual(laidSpan(photo('a', { scene: '_1', at: 1, dur: 2 }), parts), { start: 5, end: 7, part: 1 });
    assert.deepEqual(laidSpan(photo('a', { at: 9, dur: 2 }), parts), { start: 3.5, end: 5.5, part: 0 });
    assert.equal(laidSpan(photo('a', { scene: 'gone' }), parts), null);
  });

  it('moves to the scene under the playhead and keeps its length', () => {
    const placed = placeLaidAt(photo('a', { dur: 5 }), parts, 8.5);
    assert.equal(placed.scene, '_1');
    assert.equal(placed.at, 4.5);
    assert.equal(placed.dur, 5);
    assert.equal(placeLaidAt(photo('a'), parts, 50).at, 5.9, 'no later than a tenth before the film’s end');
    assert.equal(setLaidDuration(photo('a', { at: 1 }), 10).dur, 10);
    assert.equal(setLaidDuration(photo('a'), 0).dur, 0.1);
    assert.equal(setLaidDuration(video('v', { from: 2 }), 30, 12).dur, 10, 'no longer than what is left of the file');
  });

  it('lets a laid video run the film on past its scenes', () => {
    const late = video('v', { scene: '_1', at: 3, dur: 6 });
    assert.equal(laidFilmEnd(parts, [late]), 13);
    assert.equal(laidFilmEnd(parts, [late], () => false), 10, 'a file that is not a video does not count');
    assert.equal(laidFilmEnd(parts, [photo('p', { scene: '_1', at: 3, dur: 6 })]), 10);
    assert.deepEqual(laidSpan(late, parts), { start: 7, end: 10, part: 1 });
    assert.deepEqual(laidSpan(late, parts, 13), { start: 7, end: 13, part: 1 });
    assert.deepEqual(laidSpan(video('w', { scene: '_1', at: 7, dur: 2 }), parts, 13), { start: 11, end: 13, part: 1 }, 'a video may start past the scenes');
    assert.equal(laidLatestStart(parts, [late, photo('p')], photo('p')), 12.9);
  });

  it('moves the start of a video while its end and its moments stay', () => {
    const moved = moveLaidStart(video('v', { at: 1, dur: 2, from: 3 }), parts, 1.5);
    assert.deepEqual([moved.at, moved.dur, moved.from], [1.5, 1.5, 3.5]);
    const early = moveLaidStart(video('v', { at: 1, dur: 2, from: 0.5 }), parts, 0);
    assert.deepEqual([early.at, early.dur, early.from], [0.5, 2.5, 0]);
    const still = moveLaidStart(photo('p', { at: 1, dur: 2 }), parts, 0);
    assert.deepEqual([still.at, still.dur, still.from], [0, 3, undefined]);
  });

  it('rounds levels and keeps a tenth of a box on the picture', () => {
    assert.equal(setLaidLevel(video('v'), 0.456).level, 0.46);
    assert.equal(setLaidLevel(video('v'), 3).level, 1);
    const box = clampLaidBox({ x: 0.99, y: -2, w: 0.5, h: 0.5 });
    assert.ok(box.x <= 1 - 0.05);
    assert.ok(box.y + box.h >= 0.05);
  });

  it('orders the picture front first, and crosses between layers one step at a time', () => {
    let record: LaidRecord = { items: [photo('a'), photo('b', { layer: 'front' }), photo('c')], mutes: [] };
    assert.deepEqual(laidPictureOrder(record.items), ['b', 'a', 'c']);
    record = moveLaidInOrder(record, 'a', -1);
    assert.deepEqual(laidPictureOrder(record.items), ['b', 'a', 'c']);
    assert.equal(record.items.find((item) => item.id === 'a')!.layer, 'front');
    record = moveLaidInOrder(record, 'a', -1);
    assert.deepEqual(laidPictureOrder(record.items), ['a', 'b', 'c']);
    record = setLaidLayer(record, 'a', 'back');
    assert.deepEqual(laidPictureOrder(record.items), ['b', 'c', 'a']);
  });

  it('brings an item to the very front or sends it to the very back, and knows when it is there', () => {
    let record: LaidRecord = { items: [photo('a', { layer: 'front' }), photo('b'), photo('c'), { id: 's', kind: 'sound', asset: 'x.mp3', scene: 'intro', at: 0, dur: 1 }], mutes: [] };
    assert.ok(laidAtEdge(record, 'a', 'front'));
    assert.ok(!laidAtEdge(record, 'b', 'back'));
    assert.ok(laidAtEdge(record, 'c', 'back'));
    record = setLaidLayer(record, 'b', 'front');
    assert.deepEqual(laidPictureOrder(record.items), ['b', 'a', 'c']);
    assert.ok(laidAtEdge(record, 'b', 'front'));
    record = setLaidLayer(record, 'a', 'back');
    assert.deepEqual(laidPictureOrder(record.items), ['b', 'c', 'a']);
    assert.equal(record.items.find((item) => item.id === 'a')!.layer, undefined);
    assert.ok(laidAtEdge(record, 's', 'front'), 'a sound has no place in the picture');
  });

  it('steps past the top or bottom only into the other layer', () => {
    const record: LaidRecord = { items: [photo('a'), photo('b')], mutes: [] };
    const up = moveLaidInOrder(record, 'a', -1);
    assert.equal(up.items.find((item) => item.id === 'a')!.layer, 'front');
    assert.equal(moveLaidInOrder(up, 'a', -1), up);
    assert.equal(moveLaidInOrder(record, 'b', 1), record);
  });

  it('moves a shape past the shapes it never plays alongside, and Up and Down stay in range', () => {
    const shape = (id: string, at: number): LaidItem => ({ id, kind: 'shape', shape: 'rect', scene: 'intro', at, dur: 1 });
    const record: LaidRecord = { items: [shape('a', 0), shape('b', 2), shape('c', 0.5)], mutes: [] };
    assert.ok(!laidItemsOverlap(parts, record.items[0]!, record.items[1]!));
    assert.ok(laidItemsOverlap(parts, record.items[0]!, record.items[2]!));
    // c steps up past b (never together) and lands over a.
    assert.deepEqual(laidPictureOrder(moveLaidShapeInOrder(record, parts, 'c', -1).items), ['c', 'a', 'b']);
    assert.deepEqual(laidOverlapping(record, parts, record.items[2]!).map((item) => item.id), ['a', 'c']);
    assert.deepEqual(laidOrderRange(laidOverlapping(record, parts, record.items[2]!), 1), [-2, 0]);
    assert.deepEqual(laidPictureOrder(reorderLaidBy(record, parts, 'c', -1).items), ['c', 'a', 'b']);
    assert.equal(reorderLaidBy(record, parts, 'c', 0), record);
  });

  it('follows its scene as scenes are retimed, moved, cut or hidden, and comes back when that is undone', () => {
    const item = photo('a', { scene: 'b', at: 1, dur: 1 });
    const record: LaidRecord = { items: [item], mutes: [] };
    const cut: LaidPart[] = [
      { key: 'a', start: 0, dur: 4 },
      { key: 'b', start: 4, dur: 3 },
    ];
    assert.deepEqual(laidSpan(item, cut), { start: 5, end: 6, part: 1 });
    // b made longer and moved first: the item goes with it.
    const moved: LaidPart[] = [
      { key: 'b', start: 0, dur: 5 },
      { key: 'a', start: 5, dur: 4 },
    ];
    assert.deepEqual(laidSpan(item, moved), { start: 1, end: 2, part: 0 });
    // b made shorter than where the item starts: it shows near b's end.
    const short = laidSpan(item, [{ key: 'b', start: 0, dur: 0.8 }])!;
    assert.ok(Math.abs(short.start - 0.3) < 1e-9 && short.end === 0.8);
    // b cut or hidden: the item waits off the timeline, unchanged, and is back with b.
    const without: LaidPart[] = [{ key: 'a', start: 0, dur: 4 }];
    assert.equal(laidSpan(item, without), null);
    assert.deepEqual(laidItemsOffTimeline(record, without), [item]);
    assert.deepEqual(laidItemsOffTimeline(record, cut), []);
  });

  it('lists the pictures whose scene is gone, but not sounds', () => {
    const record: LaidRecord = { items: [photo('a'), photo('b', { scene: 'gone' }), { id: 's', kind: 'sound', asset: 'x.mp3', scene: 'gone', at: 0, dur: 1 }], mutes: [] };
    assert.deepEqual(laidItemsOffTimeline(record, parts).map((item) => item.id), ['b']);
  });

  it('moves one end of a line and keeps the other', () => {
    const line: LaidItem = { id: 'l', kind: 'shape', shape: 'line', scene: 'intro', at: 0, dur: 1, box: { x: 0.2, y: 0.5, w: 0.4, h: 0.02 }, points: ['w', 'e'] };
    const moved = moveLaidLineEnd(line, 'end', { x: 0.6, y: 0.9 });
    const [a, b] = laidLineEnds(moved.box!, moved.points!);
    assert.ok(Math.abs(a.x - 0.2) < 1e-3 && Math.abs(a.y - 0.51) < 1e-3, JSON.stringify(a));
    assert.ok(Math.abs(b.x - 0.6) < 1e-3 && Math.abs(b.y - 0.9) < 1e-3, JSON.stringify(b));
    assert.equal(moveLaidLineEnd(line, 'start', { x: 0.6, y: 0.51 }), line, 'onto the other end');
    const off = moveLaidLineEnd(line, 'start', { x: -1, y: 2 });
    const [start] = laidLineEnds(off.box!, off.points!);
    assert.ok(Math.abs(start.x) < 1e-3 && Math.abs(start.y - 1) < 1e-3, 'kept on the picture');
  });

  it('leaves out a third video at once, keeping front ones first', () => {
    const items = [video('a', { dur: 3 }), video('b', { dur: 3 }), video('c', { dur: 3, layer: 'front' }), video('d', { scene: '_1', at: 3, dur: 2 })];
    assert.deepEqual([...laidVideosLeftOut(items, parts)], ['b']);
    assert.deepEqual([...laidVideosLeftOutWhy(items, parts)], [['b', 'atOnce']]);
  });

  it('says a video past the most in all is left out for that', () => {
    const items = Array.from({ length: MAX_LAID_VIDEOS + 1 }, (_, i) => video(`v${i}`, { at: i * 5, dur: 1 }));
    const why = laidVideosLeftOutWhy(items, [{ key: 'intro', start: 0, dur: 60 }]);
    assert.equal(why.get(`v${MAX_LAID_VIDEOS}`), 'most');
  });

  it('merges our change into what the page holds now', () => {
    const base: LaidRecord = { items: [photo('a'), photo('b')], mutes: [] };
    const mine: LaidRecord = { items: [photo('n'), photo('a', { at: 1 })], mutes: [{ scene: 'intro', asset: 'clip.mp4' }] };
    const theirs: LaidRecord = { items: [photo('t'), photo('a'), photo('b', { at: 2 })], mutes: [] };
    const merged = mergeLaid(base, mine, theirs);
    assert.deepEqual(merged.items.map((item) => [item.id, item.at]), [['n', 0], ['t', 0], ['a', 1]]);
    assert.deepEqual(merged.mutes, [{ scene: 'intro', asset: 'clip.mp4' }]);
  });

  it('takes our drawing order back and forth, unless someone reordered since', () => {
    const base: LaidRecord = { items: [photo('a'), photo('b'), photo('c')], mutes: [] };
    const mine: LaidRecord = { items: [photo('b'), photo('a'), photo('c')], mutes: [] };
    assert.deepEqual(mergeLaid(base, mine, base).items.map((item) => item.id), ['b', 'a', 'c']);
    assert.deepEqual(mergeLaid(mine, base, mine).items.map((item) => item.id), ['a', 'b', 'c']);
    const added: LaidRecord = { items: [photo('n'), photo('a'), photo('b'), photo('c')], mutes: [] };
    assert.deepEqual(mergeLaid(base, mine, added).items.map((item) => item.id), ['n', 'b', 'a', 'c']);
    const reordered: LaidRecord = { items: [photo('c'), photo('a'), photo('b')], mutes: [] };
    assert.deepEqual(mergeLaid(base, mine, reordered).items.map((item) => item.id), ['c', 'a', 'b']);
  });
});

describe('detached clip sound', () => {
  const source = { scene: 'intro', asset: 'clip.mp4', label: 'Opening', at: 0.5, dur: 3, from: 1, level: 0.8 };

  it('splits the sound off and silences the clip, then puts it back', () => {
    const { record, id } = detachClipSound({ items: [], mutes: [] }, source, () => 0.5);
    assert.deepEqual(record.items[0], { id, kind: 'sound', asset: 'clip.mp4', name: 'Opening', scene: 'intro', at: 0.5, dur: 3, from: 1, level: 0.8, of: 'intro' });
    assert.deepEqual(record.mutes, [{ scene: 'intro', asset: 'clip.mp4' }]);
    assert.equal(detachSoundBlocker(record, source, { rate: 1, loop: false }), 'detached');
    const back = restoreDetachedSound(record, id, parts);
    assert.deepEqual(back, { items: [], mutes: [] });
  });

  it('says why a clip cannot be split', () => {
    const empty: LaidRecord = { items: [], mutes: [] };
    assert.equal(detachSoundBlocker(empty, source, { rate: 2, loop: false }), 'speed');
    assert.equal(detachSoundBlocker(empty, source, { rate: 1, loop: true }), 'loop');
    const full: LaidRecord = { items: Array.from({ length: 32 }, (_, i) => photo(`p${i}`)), mutes: [] };
    assert.equal(detachSoundBlocker(full, source, { rate: 1, loop: false }), 'room');
    assert.equal(detachSoundBlocker(empty, source, { rate: 1, loop: false }), null);
  });

  it('gives the sound to a silent laid video of the same file when its scene is gone', () => {
    const record: LaidRecord = {
      items: [
        { id: 's', kind: 'sound', asset: 'clip.mp4', scene: '_1', at: 0, dur: 2, level: 0.7, of: 'gone' },
        video('v', { scene: '_1', level: 0 }),
      ],
      mutes: [{ scene: 'gone', asset: 'clip.mp4' }],
    };
    const back = restoreDetachedSound(record, 's', parts);
    assert.deepEqual(back.items.map((item) => [item.id, item.level]), [['v', 0.7]]);
    assert.deepEqual(back.mutes, []);
  });
});

describe('laid plan', () => {
  const kinds = (name: string) => laidAssetKind(name.endsWith('.png') ? 'image/png' : name.endsWith('.mp4') ? 'video/mp4' : null);

  it('lays what fits its file and scene, topmost first, and says what it leaves out', () => {
    const record: LaidRecord = {
      items: [
        photo('a'),
        photo('b', { asset: 'clip.mp4' }),
        video('c', { layer: 'front', level: 0.5, from: 2 }),
        photo('d', { scene: 'gone' }),
        { id: 'e', kind: 'shape', scene: '_1', at: 1, dur: 1, shape: 'oval', ink: 'main' },
      ],
      mutes: [],
    };
    const plan = planLaid(record, parts, kinds);
    assert.deepEqual(plan.shown.map((entry) => entry.item.id), ['c', 'a', 'e']);
    assert.deepEqual(plan.leftOut, [{ id: 'b', why: 'asset' }, { id: 'd', why: 'scene' }]);
    assert.deepEqual(plan.sounds, [{ name: 'clip.mp4', level: 0.5, loop: false, at: 0, dur: 2, second: 2, rate: 1 }]);
  });

  it('silences a muted clip in its scene and hears a twin once', () => {
    const use = (at: number, second: number): ClipSoundUse => ({ name: 'clip.mp4', level: 1, loop: false, at: at as PlaySeconds, dur: 1, second, rate: 1 });
    const record: LaidRecord = { items: [], mutes: [{ scene: '_1', asset: 'clip.mp4' }] };
    const joined = soundWithLaid([use(1, 1), use(5, 5)], record, parts, [use(1, 1), use(6, 0)]);
    assert.deepEqual(joined.map((each) => [each.at, each.second]), [[1, 1], [6, 0]]);
  });
});

describe('laid lines', () => {
  it('finds a line\'s ends and builds a line back from them', () => {
    const box = { x: 0.1, y: 0.2, w: 0.4, h: 0.2 };
    assert.deepEqual(laidLineEnds(box, ['nw', 'se']), [{ x: 0.1, y: 0.2 }, { x: 0.5, y: 0.4 }]);
    const back = laidLineFrom({ x: 0.5, y: 0.4 }, { x: 0.1, y: 0.2 });
    assert.deepEqual(back, { box, points: ['se', 'nw'] });
    const level = laidLineFrom({ x: 0.2, y: 0.5 }, { x: 0.6, y: 0.505 });
    assert.deepEqual(level.points, ['w', 'e']);
    assert.ok(Math.abs(level.box.y + level.box.h / 2 - 0.5025) < 1e-3);
  });
});

describe('muting a scene’s clip sound in place', () => {
  it('adds the mute once and takes it away again', () => {
    const record: LaidRecord = { items: [], mutes: [] };
    const muted = withLaidMute(record, 's1', 'clip.mp4');
    assert.deepEqual(muted.mutes, [{ scene: 's1', asset: 'clip.mp4' }]);
    assert.equal(withLaidMute(muted, 's1', 'clip.mp4'), muted);
    assert.deepEqual(withoutLaidMute(muted, 's1', 'clip.mp4').mutes, []);
    assert.equal(withoutLaidMute(record, 's1', 'clip.mp4'), record);
  });
});
