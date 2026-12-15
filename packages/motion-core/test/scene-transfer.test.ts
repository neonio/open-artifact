import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  decodeFilm,
  parseRecutRecord,
  splitScenes,
  packScene,
  readPacket,
  prepareTransfer,
  pasteTransfer,
  removeTransfer,
  playSeconds,
  filmSeconds,
  filmModule,
  sceneOrigin,
  type ClockPart,
  type SceneWrites,
  type ScenePacket,
} from '../src/index.ts';

const part: ClockPart = {
  key: 'sky',
  own: 'Sky',
  label: 'Higher',
  renamed: 'Higher',
  filmStart: filmSeconds(0),
  filmDur: filmSeconds(4),
  playStart: playSeconds(0),
  playDur: playSeconds(5),
  retimed: true,
  trimFrom: filmSeconds(0.5),
  whole: filmSeconds(6),
};
const program = "kit.scene('sky',{render(){W.paint('tile.png')}});";
const sample = (body = program): Map<string, unknown> =>
  new Map<string, unknown>([
    ['film/meta', { v: 1, title: 'Garden' }],
    ['film/script', { code: 'window.CUT=kit.scenes();' }],
    [
      'modules/scenes.json',
      {
        kind: 'json',
        text: JSON.stringify({ v: 1, prompt: '2', stage: 'final', width: 800, height: 600, scenes: [{ id: 'sky', name: 'Sky', dur: 6 }] }),
      },
    ],
    ['modules/scene-sky.js', { kind: 'js', text: body }],
    ['modules/shared.js', { kind: 'js', text: "window.W={paint(){return kit.module('cloth')}}" }],
    ['modules/cloth.json', { kind: 'json', text: '[]' }],
    ['modules/notes.json', { kind: 'json', text: '{}' }],
    ['modules/base.css', { kind: 'css', text: '#stage{--hue:orange}' }],
    ['modules/score.js', { kind: 'js', text: 'kit.score(()=>{});' }],
    ['modules/tuned.json', { kind: 'json', text: JSON.stringify({ v: 1, values: [{ scene: 'sky', id: 'speed', v: 4, was: 2 }] }) }],
    ['assets/tile.png', { mime: 'image/png', ref: '_blob/' + 'a'.repeat(32) }],
    ['assets/unused.png', { mime: 'image/png', ref: '_blob/' + 'b'.repeat(32) }],
  ]);
const read = async () => ({ bytes: 2, data: 'QUI=' });
const paste = (docs: Map<string, unknown>, writes: SceneWrites | string | null) => {
  assert.ok(writes instanceof Map, String(writes));
  for (const [name, value] of writes)
    if (value) docs.set(name, value);
    else docs.delete(name);
  return decodeFilm(docs);
};
async function copy() {
  const packed = await packScene(decodeFilm(sample()), part, read);
  if (typeof packed === 'string') assert.fail(packed);
  const packet = readPacket(JSON.parse(JSON.stringify(packed)));
  assert.ok(packet);
  return packet;
}

test('a scene carries its own edits and reachable modules, not the score or unused files', async () => {
  const packet = await copy();
  assert.deepEqual(packet.set.map((m) => m.name).sort(), ['base.css', 'cloth.json', 'scenes.json', 'shared.js']);
  assert.deepEqual(
    packet.files.map((f) => f.name),
    ['tile.png'],
  );
  assert.equal(packet.entry.name, 'Higher');
  assert.equal(packet.entry.dur, 6);
  assert.deepEqual(packet.cut, { trim: { was: 6, from: 0.5, to: 4.5 }, dur: { was: 4, v: 5 } });
  assert.match(packet.tuned ?? '', /speed/);
  for (const bad of [
    { key: '../scene' },
    { set: [...packet.set, { name: '../files', text: '', kind: 'js' }] },
    { files: [{ name: 'tile.png', mime: 'video/mp4', data: 'AA==' }] },
  ]) {
    assert.equal(readPacket({ ...packet, ...bad }), null);
  }
});

test('a drawing keeps the first native module name in a cross-film copy and another copy of that copy', async () => {
  const docs = sample();
  docs.set('modules/scene-air.js', { kind: 'js', text: "kit.from('12345678','leaf');\nkit.scene('leaf', {});" });
  docs.set('modules/scene-grass.js', { kind: 'js', text: "kit.scene('grass', { render() {} });" });
  const input = decodeFilm(docs);
  const packed = await packScene({ ...input, modules: [...input.modules].reverse() }, part, read);
  const name = (entry: ScenePacket | string) => {
    if (typeof entry === 'string') assert.fail(entry);
    return JSON.parse(entry.set.find((m) => m.name === 'scenes.json')!.text).things;
  };
  assert.equal(name(packed), 'scene-grass.js');
  if (typeof packed === 'string') assert.fail(packed);
  const dest = sample("kit.scene('sky', { render() {} });");
  const film = decodeFilm(dest);
  const plan = await prepareTransfer(
    film,
    packed,
    async () => false,
    () => 0,
  );
  const pasted = paste(dest, pasteTransfer(film, packed, plan, 'sky', new Map([['tile-2.png', '_blob/' + 'c'.repeat(32)]]), ''));
  const copied = await packScene(pasted, { ...part, key: plan.id }, read);
  assert.equal(name(copied), 'scene-grass.js');
});

test('duplicates reuse the script environment and can be removed without touching the source', async () => {
  const docs = sample(),
    film = decodeFilm(docs);
  const packet = await copy();
  const p = await prepareTransfer(
    film,
    packet,
    async () => false,
    () => 0,
  );
  assert.deepEqual(p.uploads, []);
  const next = paste(docs, pasteTransfer(film, packet, p, 'sky', new Map(), ''));
  const text = filmModule(next, 'scene-' + p.id + '.js')?.text;
  assert.deepEqual(sceneOrigin(text ?? ''), { group: '', id: 'sky', source: program });
  assert.match(filmModule(next, 'tuned.json')?.text ?? '', new RegExp(p.id));
  const after = paste(docs, removeTransfer(next, p.id));
  assert.ok(!filmModule(after, 'scene-' + p.id + '.js'));
  assert.equal(filmModule(after, 'scene-sky.js')?.text, program);
  assert.ok(filmModule(after, 'shared.js'));
});

test('a foreign scene receives its own base styles and asset aliases, reused until the last copy goes', async () => {
  const docs = sample("kit.scene('sky',{render(){}});");
  let film = decodeFilm(docs);
  const packet = await copy(),
    ids: string[] = [];
  let group = '';
  for (let i = 0; i < 2; i++) {
    const p = await prepareTransfer(
      film,
      packet,
      async (_, dest) => dest.name === 'tile-2.png',
      () => 0,
    );
    if (!i) group = p.group;
    assert.equal(group, p.group);
    assert.equal(p.assets.get('tile.png'), 'tile-2.png');
    assert.equal(p.uploads.length, i ? 0 : 1);
    ids.push(p.id);
    film = paste(docs, pasteTransfer(film, packet, p, 'sky', new Map([['tile-2.png', '_blob/' + 'c'.repeat(32)]]), ''));
    assert.ok(filmModule(film, 'from-' + group + '.shared.js'));
    assert.equal(film.assets.length, 3);
  }
  for (const [i, id] of ids.entries()) {
    film = paste(docs, removeTransfer(film, id));
    assert.equal(!!filmModule(film, 'from-' + group + '.shared.js'), i === 0);
  }
});
test('empty destinations get a playable cut, videos and oversized required uploads stay out', async () => {
  const docs = new Map(),
    film = decodeFilm(docs);
  const packet: ScenePacket = await copy();
  const p = await prepareTransfer(film, packet, async () => false);
  const dest = paste(docs, pasteTransfer(film, packet, p, null, new Map([['tile.png', '_blob/' + 'b'.repeat(32)]]), 'Garden'));
  assert.equal(dest.meta?.title, 'Garden');
  assert.match(dest.script, /kit\.scenes/);
  assert.equal(await packScene(decodeFilm(sample()), part, async () => ({ data: '', bytes: 8388609 })), 'big');
  const vid = sample("kit.scene('sky',{init(){kit.video('clip.mp4')}});");
  vid.set('assets/clip.mp4', { ref: '_blob/' + 'a'.repeat(32), mime: 'video/mp4' });
  assert.equal(await packScene(decodeFilm(vid), part, read), 'video');
});

test('a shared script with different picture bytes gets a fresh group, including on a second trip', async () => {
  const docs = sample();
  docs.set('assets/tile.png', { mime: 'image/png', ref: 'data:image/png;base64,b25l' });
  const film = decodeFilm(docs);
  const packet = await copy();
  const p = await prepareTransfer(film, packet, async () => false);
  assert.equal(p.same, false);
  assert.equal(p.uploads[0]?.name, 'tile-2.png');
  const pasted = paste(docs, pasteTransfer(film, packet, p, 'sky', new Map([['tile-2.png', 'data:image/png;base64,QUI=']]), ''));
  const second = await packScene(pasted, { ...part, key: p.id }, async (asset) => ({ bytes: 2, data: asset.ref.split(',')[1] ?? '' }));
  if (typeof second === 'string') assert.fail(second);
  assert.deepEqual(
    second.files.map((f) => [f.name, f.was, f.data]),
    [['tile.png', 'tile-2.png', 'QUI=']],
  );
  assert.ok(readPacket(JSON.parse(JSON.stringify(second))));
});

test('pasting into a rearranged split uses the selected piece, then removal compacts all surviving positions', async () => {
  const docs = sample();
  const scenes = [
    { id: 'sky', name: 'Sky', dur: 6 },
    { id: 'sea', name: 'Sea', dur: 4 },
  ];
  docs.set('modules/scenes.json', {
    kind: 'json',
    text: JSON.stringify({ v: 1, prompt: '2', stage: 'final', width: 800, height: 600, scenes }),
  });
  docs.set('modules/scene-sea.js', { kind: 'js', text: "kit.scene('sea',{render(){}});" });
  const base = {
    v: 1,
    scenes: [
      { id: 'sky', place: { was: 0, v: 1 } },
      { id: 'later', split: { of: 'sky', was: 6, at: 3 }, place: { was: 1, v: 2 } },
      { id: 'sea', place: { was: 2, v: 0 } },
    ],
  };
  docs.set('modules/recut.json', { kind: 'json', text: JSON.stringify(base) });
  const film = decodeFilm(docs);
  const packet = await packScene(film, part, read);
  if (typeof packet === 'string') assert.fail(packet);
  const plan = await prepareTransfer(
    film,
    packet,
    async () => false,
    () => 0,
  );
  for (const [index, anchor] of ['sea', 'sky', 'later'].entries()) {
    const data = new Map(docs);
    const after = paste(data, pasteTransfer(film, packet, plan, anchor, new Map(), ''));
    const raw = JSON.parse(filmModule(after, 'scenes.json')!.text);
    const record = parseRecutRecord(filmModule(after, 'recut.json')?.text);
    const expected = ['sea', 'sky', 'later'];
    expected.splice(index + 1, 0, plan.id);
    assert.deepEqual(
      splitScenes(raw.scenes, record).map((p) => p.id),
      expected,
    );
    assert.equal(record.scenes.filter((x) => x.place).length, 4);
    const restored = paste(data, removeTransfer(after, plan.id));
    assert.deepEqual(parseRecutRecord(filmModule(restored, 'recut.json')?.text), parseRecutRecord(base));
  }
});
