import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BLANK_SCENE_NAME, blankFilm, isSceneId, newBlankSceneId, parseScenesFile } from '../src/index.ts';

describe('a film started by hand', () => {
  it('makes a 16:9 film with one empty five-second scene', () => {
    const id = newBlankSceneId(() => 0.5);
    assert.match(id, /^blank-[a-z0-9]{6}$/);
    assert.equal(isSceneId(id), true);
    const texts = blankFilm({ script: '', scenes: null, moduleCount: 0, assetCount: 0 }, id);
    assert.ok(texts !== null);
    assert.equal(texts.script, 'window.CUT = kit.scenes();');
    const scenes = parseScenesFile(texts.scenes);
    assert.ok(scenes.ok);
    assert.equal(scenes.file.width, 1920);
    assert.equal(scenes.file.height, 1080);
    assert.deepEqual(scenes.file.scenes.map((scene) => [scene.id, scene.name, scene.dur]), [[id, BLANK_SCENE_NAME, 5]]);
    assert.match(texts.module, /kit\.scene\("blank-/);
  });

  it('leaves a film that has anything in it alone', () => {
    assert.equal(blankFilm({ script: 'x', scenes: null, moduleCount: 0, assetCount: 0 }, 'blank-aaaaaa'), null);
    assert.equal(blankFilm({ script: '', scenes: null, moduleCount: 1, assetCount: 0 }, 'blank-aaaaaa'), null);
  });
});
