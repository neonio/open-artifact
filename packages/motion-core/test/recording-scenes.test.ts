import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  addRecordingScene,
  cornerFacePlace,
  defaultFacePlace,
  fitRecordingSeconds,
  parseRecordingModule,
  readRecordingModule,
  recordingRoom,
  recordingSceneFiles,
  recordingSaidText,
  recordingSceneDesc,
  recordingSceneModule,
  removeRecordingScene,
  restoreRecordingBlock,
  restoreRecordingScene,
  setRecordingFace,
  takeSaidSpan,
  withTakeSaid,
  withRecordingSaid,
  withRecordingSceneDesc,
  type RecordedScene,
} from '../src/index.ts';

const blank = { script: '', scenes: null, moduleCount: 0, assetCount: 0 };
const withScenes = (durs: number[]) => ({
  script: 'window.CUT = kit.scenes();',
  scenes: JSON.stringify({ v: 1, stage: 'final', width: 1920, height: 1080, fps: 30, scenes: durs.map((dur, i) => ({ id: `s${i}`, dur })) }),
  moduleCount: durs.length + 1,
  assetCount: 0,
});
const recorded = (over: Partial<RecordedScene> = {}): RecordedScene => ({
  id: 'rec-abc123',
  name: 'Recording',
  after: null,
  seconds: 12.3456,
  shows: 'screen',
  parts: [{ at: 0, dur: 12.3456, w: 2880, h: 1800 }],
  face: { w: 360, h: 360, dur: 12.3456 },
  voice: 'face',
  ...over,
});

describe('recorded scenes', () => {
  it('starts a blank film in the recording\'s shape, the face in the bottom right corner', () => {
    const added = addRecordingScene(blank, recorded());
    assert.ok(added);
    assert.equal(added.script, 'window.CUT = kit.scenes();');
    const scenes = JSON.parse(added.scenes);
    assert.deepEqual([scenes.width, scenes.height, scenes.stage, scenes.scenes[0].dur], [1920, 1200, 'final', 12.345]);
    assert.deepEqual(added.assets.map((asset) => asset.name), ['rec-abc123-1.mp4', 'rec-abc123-face.mp4']);
    const take = readRecordingModule(added.module);
    assert.ok(take);
    assert.equal(take.voice, 'rec-abc123-face.mp4');
    assert.deepEqual(take.face, { src: 'rec-abc123-face.mp4', x: 0.889, y: 0.82, w: 0.163 });
    assert.match(added.module, /^\/\* Recorded on the page\. TAKE: from/);
    assert.match(added.module, /const TAKE = \{"from":0,"shows":"screen","parts":\[\["rec-abc123-1\.mp4",0,12\.345\]\]/);
  });

  it('goes after the scene it was recorded from, and reads back with its captions retimed', () => {
    const said = [{ at: 0, dur: 2, text: 'Hello' }];
    const added = addRecordingScene(withScenes([5, 5]), recorded({ after: 's0', face: null, voice: 'part', said }));
    assert.ok(added);
    assert.equal(added.index, 1);
    assert.equal(added.script, null);
    assert.deepEqual(JSON.parse(added.scenes).scenes.map((scene: { id: string }) => scene.id), ['s0', 'rec-abc123', 's1']);
    const retimed = added.module.replace('"at":0,"dur":2', '"at":0.5,"dur":1.5');
    assert.deepEqual(readRecordingModule(retimed)?.said, [{ at: 0.5, dur: 1.5, text: 'Hello' }]);
    assert.equal(readRecordingModule(added.module.replace('render(t) {', 'render(t) { kit.x();')), null);
    assert.equal(parseRecordingModule(added.module.replace('render(t) {', 'render(t) { kit.x();'))?.id, 'rec-abc123');
  });

  it('keeps a film to five minutes', () => {
    assert.deepEqual(recordingRoom(withScenes([299.8])), { ok: false, reason: 'length' });
    assert.deepEqual(recordingRoom(withScenes([200])), { ok: true, left: 100, blank: false });
    assert.equal(fitRecordingSeconds(101.4, [200]), 100);
    assert.equal(fitRecordingSeconds(102, [200]), null);
  });

  it('moves, hides and shows the face', () => {
    const added = addRecordingScene(blank, recorded());
    assert.ok(added);
    const frame = { width: 1920, height: 1200 };
    const hidden = setRecordingFace(added.module, null, frame);
    assert.ok(hidden);
    assert.equal(readRecordingModule(hidden)?.face, null);
    assert.deepEqual(recordingSceneFiles(hidden, new Set(['rec-abc123-1.mp4', 'rec-abc123-face.mp4'])).sort(), ['rec-abc123-1.mp4', 'rec-abc123-face.mp4']);
    const back = setRecordingFace(hidden, 'corner', frame);
    assert.deepEqual(readRecordingModule(back!)?.face, { src: 'rec-abc123-face.mp4', ...defaultFacePlace(frame) });
    const corner = cornerFacePlace(defaultFacePlace(frame), 'top-left', frame);
    assert.deepEqual(readRecordingModule(setRecordingFace(added.module, corner, frame)!)?.face, { src: 'rec-abc123-face.mp4', ...corner });
  });

  it('writes the same module for the same take', () => {
    const added = addRecordingScene(blank, recorded());
    const take = readRecordingModule(added!.module)!;
    assert.equal(recordingSceneModule(take), added!.module);
  });
});

describe('taking a recording out', () => {
  const filmOf = (added: ReturnType<typeof addRecordingScene>, more: Record<string, string> = {}) => {
    assert.ok(added);
    const modules = new Map<string, string>([['scenes.json', added.scenes], ['scene-rec-abc123.js', added.module], ...Object.entries(more)]);
    return { script: added.script ?? 'window.CUT = kit.scenes();', modules, assets: new Set(added.assets.map((asset) => asset.name)) };
  };

  it('takes the only scene of a film it started, and the film goes back to blank', () => {
    const film = filmOf(addRecordingScene(blank, recorded()));
    const out = removeRecordingScene(film, 'rec-abc123');
    assert.ok(out);
    assert.equal(out.scenes, null);
    assert.equal(out.removed.only, true);
    assert.deepEqual(out.removed.files.sort(), ['rec-abc123-1.mp4', 'rec-abc123-face.mp4']);
    assert.equal(restoreRecordingBlock({ script: '', modules: new Map(), assets: new Set() }, out.removed), null);
  });

  it('puts a scene back after the one it followed', () => {
    const start = withScenes([3, 4]);
    const added = addRecordingScene(start, recorded({ after: 's0' }));
    assert.ok(added);
    const film = filmOf(added, { 'scene-s0.js': 'x', 'scene-s1.js': 'y' });
    film.script = start.script;
    const out = removeRecordingScene(film, 'rec-abc123');
    assert.ok(out?.scenes);
    assert.deepEqual(JSON.parse(out.scenes).scenes.map((scene: { id: string }) => scene.id), ['s0', 's1']);
    const after = { script: start.script, modules: new Map([['scenes.json', out.scenes], ['scene-s0.js', 'x'], ['scene-s1.js', 'y']]), assets: new Set<string>() };
    const back = restoreRecordingScene(after, out.removed);
    assert.ok(back);
    assert.deepEqual(JSON.parse(back).scenes.map((scene: { id: string }) => scene.id), ['s0', 'rec-abc123', 's1']);
    after.modules.set('scene-rec-abc123.js', 'z');
    assert.equal(restoreRecordingBlock(after, out.removed), 'taken');
  });

  it('keeps files another piece of the same take still plays', () => {
    const start = withScenes([3]);
    const added = addRecordingScene(start, recorded({ after: 's0' }));
    assert.ok(added);
    const piece = added.module.replaceAll('rec-abc123"', 'rec-def456"').replace('kit.scene("rec-abc123"', 'kit.scene("rec-def456"');
    const film = filmOf(added, { 'scene-s0.js': 'x', 'scene-rec-def456.js': piece });
    film.script = start.script;
    const out = removeRecordingScene(film, 'rec-abc123');
    assert.ok(out);
    assert.deepEqual(out.removed.files, []);
  });

  it('refuses a module someone rewrote', () => {
    const film = filmOf(addRecordingScene(withScenes([3]), recorded({ after: 's0' })));
    film.modules.set('scene-rec-abc123.js', film.modules.get('scene-rec-abc123.js')!.replace('object-fit:contain', 'object-fit:cover'));
    assert.equal(removeRecordingScene(film, 'rec-abc123'), null);
  });
});

describe('words typed for a recording', () => {
  it('spreads what is said over the scene and reads it back', () => {
    const added = addRecordingScene(blank, recorded());
    assert.ok(added);
    assert.equal(recordingSaidText(added.module), '');
    const next = withRecordingSaid(added.module, 'Here is the dashboard. Now I open the orders.', 12.3456);
    assert.ok(next);
    assert.match(next, /^const SAID = \[/m);
    assert.equal(recordingSaidText(next), 'Here is the dashboard. Now I open the orders.');
    assert.equal(withRecordingSaid(next, '', 12.3456), added.module);
  });

  it('times the lines to the speech heard in the take', () => {
    const added = addRecordingScene(blank, recorded());
    assert.ok(added);
    const said = 'Here is the dashboard. Now I open the orders.';
    const even = readRecordingModule(withRecordingSaid(added.module, said, 12) ?? '')?.said ?? [];
    const heard = readRecordingModule(withRecordingSaid(added.module, said, 12, [[6, 8], [9, 11]]) ?? '')?.said ?? [];
    assert.equal(even.length, 2);
    assert.equal(heard.length, 2);
    assert.equal(even[0]?.at, 0, 'shared evenly, the first line starts the take');
    assert.ok((heard[0]?.at ?? 0) >= 5.9, `heard, it starts with the speech: ${JSON.stringify(heard)}`);
  });

  it('keeps a description in scenes.json', () => {
    const added = addRecordingScene(blank, recorded());
    assert.ok(added);
    const scenes = withRecordingSceneDesc(added.scenes, 'rec-abc123', '  The orders page  ');
    assert.ok(scenes);
    assert.equal(recordingSceneDesc(scenes, 'rec-abc123'), 'The orders page');
    assert.equal(recordingSceneDesc(withRecordingSceneDesc(scenes, 'rec-abc123', '')!, 'rec-abc123'), '');
  });

  it('reads a recorded scene’s own captions and writes them on it and on copies that said the same', () => {
    const added = addRecordingScene(blank, recorded())!;
    const name = (id: string): string => `scene-${id}.js`;
    const copy = added.module.replace("'rec-abc123'", "'rec-def456'");
    assert.equal(takeSaidSpan(added.module, 'rec-abc123', 4)?.to, 4);
    assert.deepEqual(takeSaidSpan(added.module, 'rec-abc123', 4)?.lines, []);
    const lines = [{ at: 1, dur: 2, text: 'Hello there' }];
    const modules = new Map([[name('rec-abc123'), added.module], [name('rec-def456'), copy]]);
    const written = withTakeSaid(modules, 'rec-abc123', lines, name)!;
    assert.deepEqual(takeSaidSpan(written.get(name('rec-abc123'))!, 'rec-abc123', 4)?.lines, lines);
    if (readRecordingModule(copy)?.id === 'rec-def456') assert.ok(written.has(name('rec-def456')));
    assert.equal(withTakeSaid(modules, 'nope', lines, name), null);
  });
});
