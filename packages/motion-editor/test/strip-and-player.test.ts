import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { StageFilm } from '@openartifactsai/motion-stage';
import { coverTimes, hashText, sceneStillRevision, stillFitsFilm, stillRevisions, uniformPixels } from '../src/engine/still-revisions.ts';
import { wrappedTabTarget } from '../src/keyboard/tab-wrap.ts';
import { letterKeysDescription } from '../src/keyboard/words.ts';
import { fetchableRef, snapTileSecond } from '../src/laid/tiles.ts';
import { firstRaised, moveForBuilds, nextBehind, reachedStop, runStart, stopFor, type SceneBuild } from '../src/player/autoplay-plan.ts';
import { onceEvery, toastFoot, TOAST_GAP_PX } from '../src/player/toast-place.ts';
import { CUT_GRACE_S, cutAfter, cutBefore, cutTimes } from '../src/timeline/cuts.ts';
import { hoverPlace, hoverStillTime, lengthSuffix, makingSceneIndex, nameRoom, NAME_MIN_PX, plateLeft, sceneCardLabel, sceneStatusText, showsSceneName } from '../src/timeline/scene-names.ts';
import { stripFormFor, stripLeavesRoom, wantedForm } from '../src/timeline/strip-fit.ts';
import { HEIGHT_PAGE_STEP, STRIP_MIN_PX, heightAfterClick, stripDefault } from '../src/timeline/strip-height.ts';
import { boxNeedsReveal, edgeScrollStep, EDGE_ZONE_PX } from '../src/timeline/view.ts';
import { HEIGHT_HANDLE_TIP, sceneName, scenesHigh } from '../src/timeline/words.ts';
import { spokenJump, spokenSeconds } from '../src/transport/time-format.ts';

describe('play row cuts', () => {
  const cuts = cutTimes([0, 4, 4, 9]);
  it('keeps each start once, in order', () => assert.deepEqual(cuts, [0, 4, 9]));
  it('goes to the scene start, or the one before when at a start', () => {
    assert.equal(cutBefore(cuts, 6, 30), 4);
    assert.equal(cutBefore(cuts, 4, 30), 0);
    assert.equal(cutBefore(cuts, 0, 30), null);
  });
  it('gives a playing film a grace after a cut', () => {
    assert.equal(cutBefore(cuts, 4 + CUT_GRACE_S / 2, 30, true), 0);
    assert.equal(cutBefore(cuts, 4 + CUT_GRACE_S / 2, 30, false), 4);
    assert.equal(cutBefore(cuts, 4 + CUT_GRACE_S * 2, 30, true), 4);
  });
  it('goes forward only to scene starts', () => {
    assert.equal(cutAfter(cuts, 4, 30), 9);
    assert.equal(cutAfter(cuts, 9.5, 30), null);
  });
  it('says where a jump landed', () => {
    assert.equal(spokenJump(3, 12, 'Intro'), '3 seconds of 12 seconds, Intro');
    assert.equal(spokenJump(1, 1, null), '1 second of 1 second');
    assert.equal(spokenSeconds(2.004), 2);
    assert.equal(spokenSeconds(2.257), 2.25);
    assert.equal(sceneName('', 2), 'Scene 3');
  });
});

describe('strip form', () => {
  const rem = 16;
  it('steps down with the player height', () => {
    assert.equal(stripFormFor(0, rem), 'full');
    assert.equal(stripFormFor(40 * rem, rem), 'full');
    assert.equal(stripFormFor(290 + 15.5 * rem, rem), 'low');
    assert.equal(stripFormFor(400, rem), 'plain');
  });
  it('keeps a strip at half the plain room but switches to one at 55%', () => {
    const plain = { top: 0, bar: 100 };
    const strip = { top: 0, bar: 340 };
    assert.equal(stripLeavesRoom({ player: 600, strip, plain, rem, was: true }), true);
    assert.equal(stripLeavesRoom({ player: 600, strip, plain, rem, was: false }), false);
    assert.equal(stripLeavesRoom({ player: 600, strip: undefined, plain, rem, was: false }), true);
  });
  it('gives way to the plain timeline when the strip crowds the stage', () => {
    const known = { full: { top: 0, bar: 600 }, plain: { top: 0, bar: 100 } };
    assert.equal(wantedForm({ player: 700, rem, known, shown: 'full' }), 'plain');
    assert.equal(wantedForm({ player: 700, rem, known: {}, shown: 'full' }), 'full');
  });
});

describe('strip height', () => {
  it('steps the height on a click: to the default, two page steps up, the tallest, then the least', () => {
    const base = stripDefault(false);
    assert.equal(heightAfterClick(20, base, 240), base);
    assert.equal(heightAfterClick(base, base, 240), base + 2 * HEIGHT_PAGE_STEP);
    assert.equal(heightAfterClick(base + 2 * HEIGHT_PAGE_STEP, base, 240), 240);
    assert.equal(heightAfterClick(240, base, 240), STRIP_MIN_PX);
  });
  it('names the reset and the tip', () => {
    assert.equal(scenesHigh(72), 'Scenes 72 pixels high');
    assert.equal(HEIGHT_HANDLE_TIP, 'Drag or click to resize');
  });
});

describe('scene card names', () => {
  it('names the picked, the making and the pictureless cards when there is room', () => {
    assert.equal(showsSceneName({ picked: true, making: false, still: true, room: NAME_MIN_PX }), true);
    assert.equal(showsSceneName({ picked: false, making: false, still: true, room: 200 }), false);
    assert.equal(showsSceneName({ picked: false, making: false, still: false, room: 200 }), true);
    assert.equal(showsSceneName({ picked: true, making: true, still: false, room: NAME_MIN_PX - 1 }), false);
    assert.equal(nameRoom(100, true), 100 - 14 - 24);
  });
  it('finds the scene being made only while the agent works', () => {
    assert.equal(makingSceneIndex(['final', 'todo', 'todo'], true), 1);
    assert.equal(makingSceneIndex(['final', 'todo'], false), -1);
  });
  it('says the card for screen readers', () => {
    assert.equal(lengthSuffix(4), '\u00a0· 4s');
    assert.equal(sceneCardLabel({ label: 'Intro', index: 0, count: 3, seconds: 4, byHand: true }), 'Intro, scene 1 of 3, 4 seconds, length set by hand. Scene options');
    assert.equal(sceneCardLabel({ label: ' ', index: 1, count: 3, seconds: 1, byHand: false }), 'Scene 2 of 3, 1 second. Scene options');
    assert.equal(sceneStatusText('todo', true, 'Agent'), 'Agent is making this scene');
    assert.equal(sceneStatusText('todo', false, 'Agent'), 'Not made yet');
    assert.equal(sceneStatusText('final', false, 'Agent'), null);
  });
  it('keeps the name plate within the strip in view', () => {
    assert.equal(plateLeft({ left: 100, width: 20 }, 80, { from: 0, to: 500 }), 70);
    assert.equal(plateLeft({ left: 0, width: 20 }, 80, { from: 0, to: 500 }), 0);
    assert.equal(plateLeft({ left: 490, width: 20 }, 80, { from: 0, to: 500 }), 420);
  });
});

describe('strip stills', () => {
  const film = (scene: string, shared = 'x'): Pick<StageFilm, 'script' | 'modules' | 'assets' | 'faces' | 'mode'> => ({
    script: 'script',
    mode: 'final',
    faces: { fonts: [], slots: {} },
    assets: [],
    modules: [
      { name: 'scene-a.js', kind: 'js', text: scene },
      { name: 'scene-b.js', kind: 'js', text: 'b' },
      { name: 'shared.js', kind: 'js', text: shared },
    ],
  });
  it('changes only the changed scene and the one after it', () => {
    const before = stillRevisions(film('a1'));
    const after = stillRevisions(film('a2'));
    assert.equal(before.shared, after.shared);
    const card = (key: string, previous: string | null) => ({ key, before: previous, start: 0, dur: 2 });
    assert.notEqual(sceneStillRevision(before, card('a', null)), sceneStillRevision(after, card('a', null)));
    assert.notEqual(sceneStillRevision(before, card('b', 'a')), sceneStillRevision(after, card('b', 'a')));
    assert.equal(sceneStillRevision(before, card('b', null)), sceneStillRevision(after, card('b', null)));
    assert.notEqual(stillRevisions(film('a1', 'y')).shared, before.shared);
  });
  it('hashes, spots blank stills and wrong shapes, and picks cover moments', () => {
    assert.equal(hashText(''), '811c9dc5');
    assert.equal(uniformPixels([10, 10, 10, 255, 12, 9, 10, 255]), true);
    assert.equal(uniformPixels([10, 10, 10, 255, 200, 9, 10, 255]), false);
    assert.equal(stillFitsFilm(160, 90, 1920, 1080), true);
    assert.equal(stillFitsFilm(90, 160, 1920, 1080), false);
    assert.deepEqual(coverTimes({ start: 2, dur: 4 }), [4, 5, 5.6, 3]);
    assert.deepEqual(coverTimes({ start: 2, dur: 0 }), []);
  });
  it('draws laid video frames to the half second and leaves local files alone', () => {
    assert.equal(snapTileSecond(1.3), 1.5);
    assert.equal(snapTileSecond(-1), 0);
    assert.equal(fetchableRef('local:clip.mp4'), false);
    assert.equal(fetchableRef('assets/clip.mp4'), true);
  });
});

describe('timeline gestures', () => {
  const view = { zoom: 4, offset: 10 };
  it('scrolls toward the side a drag is near', () => {
    assert.ok(edgeScrollStep(view, 40, EDGE_ZONE_PX - 1, 400, 100) < 0);
    assert.ok(edgeScrollStep(view, 40, 400 - EDGE_ZONE_PX + 1, 400, 100) > 0);
    assert.equal(edgeScrollStep(view, 40, 200, 400, 100), 0);
    assert.equal(edgeScrollStep({ zoom: 1, offset: 0 }, 40, 0, 400, 100), 0);
  });
  it('reveals a focused box only when it is out of view and fits', () => {
    assert.equal(boxNeedsReveal({ left: 10, right: 20 }, { left: 0, right: 100 }), false);
    assert.equal(boxNeedsReveal({ left: 110, right: 120 }, { left: 0, right: 100 }), true);
    assert.equal(boxNeedsReveal({ left: 90, right: 120 }, { left: 0, right: 100 }), true);
    assert.equal(boxNeedsReveal({ left: -10, right: 120 }, { left: 0, right: 100 }), false);
  });
});

describe('full screen tab', () => {
  const stops = ['a', 'b', 'c'];
  it('wraps at the ends and leaves the middle alone', () => {
    assert.equal(wrappedTabTarget(stops, 'c', false, null), 'a');
    assert.equal(wrappedTabTarget(stops, 'a', true, null), 'c');
    assert.equal(wrappedTabTarget(stops, 'b', false, null), null);
    assert.equal(wrappedTabTarget(stops, null, true, 'b'), 'a');
    assert.equal(wrappedTabTarget(stops, null, true, null), 'c');
    assert.equal(wrappedTabTarget(stops, null, false, 'b'), null);
  });
  it('describes the single keys', () => {
    assert.equal(letterKeysDescription(true), 'F for full screen, C for comments');
    assert.equal(letterKeysDescription(false), 'F for full screen');
    assert.equal(letterKeysDescription(true, false, true), 'F for full screen, C for comments, J, K, and L to play');
    assert.equal(letterKeysDescription(false, false, true), 'F for full screen, J, K, and L to play');
    assert.equal(letterKeysDescription(true, true, true), 'F for full screen, T for text, and more');
  });
});

describe('notes', () => {
  it('shows a note once per window', () => {
    let now = 0;
    const once = onceEvery(6000, () => now);
    assert.equal(once('a'), true);
    assert.equal(once('a'), false);
    assert.equal(once('b'), true);
    now = 6000;
    assert.equal(once('a'), true);
  });
  it('lifts the notes over the bars, but not onto the focused control', () => {
    const base = { onBar: 100, cover: 40, toasts: null, current: TOAST_GAP_PX, pageHeight: 800, focus: null, hold: null };
    assert.equal(toastFoot(base), 100 + TOAST_GAP_PX);
    const toasts = { top: 700, bottom: 784, left: 500, right: 800 };
    const focus = { top: 650, bottom: 690, left: 600, right: 700 };
    assert.equal(toastFoot({ ...base, toasts, focus }), TOAST_GAP_PX);
    assert.equal(toastFoot({ ...base, hold: 60 }), 60);
    const tall = { top: 600, bottom: 790, left: 600, right: 700 };
    assert.equal(toastFoot({ ...base, toasts, focus: tall }), 800 - (784 - 700) - TOAST_GAP_PX, 'with the gap covered too, the top of the room');
  });
});

describe('autoplay', () => {
  const build = (id: string, state: SceneBuild['state'], start: number): SceneBuild => ({ id, state, start });
  const before = [build('a', 'final', 0), build('b', 'todo', 3), build('c', 'todo', 6)];
  const after = [build('a', 'final', 0), build('b', 'final', 3), build('c', 'todo', 6)];
  const change = { before, after, duration: 9, fps: 30, time: 1, playing: false, playingOwn: false, reduceMotion: false };
  it('finds the scene that moved on and the run it ends', () => {
    assert.equal(firstRaised(before, after), 1);
    assert.equal(firstRaised(before, [...after, build('d', 'rough', 9)]), 1);
    assert.equal(firstRaised(after, after), -1);
    assert.equal(runStart(after, 1), 0);
    assert.equal(nextBehind(after, 1), 2);
    assert.equal(stopFor(after, 4), 6);
    assert.equal(stopFor(after, 7), null);
  });
  it('plays a stopped film from the new scene and stops before the next unmade one', () => {
    assert.deepEqual(moveForBuilds(change), { kind: 'play', from: 1, stop: 6 });
    assert.deepEqual(moveForBuilds({ ...change, time: 5 }), { kind: 'play', from: 3, stop: 6 });
  });
  it('lets a playing film run on to the new stop', () => {
    assert.deepEqual(moveForBuilds({ ...change, playing: true, time: 2 }), { kind: 'stop-at', stop: 6 });
  });
  it('shows the new scene’s last frame instead under reduced motion', () => {
    assert.deepEqual(moveForBuilds({ ...change, reduceMotion: true }), { kind: 'rest', at: 6 - 1 / 30 });
  });
  it('does nothing when no scene moved on, unless it is playing on its own', () => {
    assert.deepEqual(moveForBuilds({ ...change, before: after }), { kind: 'none' });
    assert.deepEqual(moveForBuilds({ ...change, before: after, playing: true, playingOwn: true, time: 4 }), { kind: 'stop-at', stop: 6 });
    assert.equal(reachedStop(6, 5.95), true);
    assert.equal(reachedStop(null, 100), false);
  });
});

describe('timeline hover preview', () => {
  const span = (index: number, label: string, start: number, dur: number) => ({ index, key: `s${index}`, label, start, dur, left: start * 10, width: dur * 10 });
  const spans = [span(0, 'Opening', 0, 16.2), span(1, '', 16.2, 5)];
  it('names the scene under the moment, not the one the card starts at', () => {
    assert.equal(hoverPlace(spans, [], 12), 'Opening');
    assert.equal(hoverPlace(spans, [], 18), sceneName('', 1));
  });
  it('falls back to the chapter, and to nothing', () => {
    assert.equal(hoverPlace([], [{ t: 0, label: 'Intro' }, { t: 10, label: 'Middle' }], 12), 'Middle');
    assert.equal(hoverPlace([], [{ t: 5, label: 'Later' }], 2), null);
    assert.equal(hoverPlace([], [], 2), null);
  });
  it('asks for the still at the nearest quarter second', () => {
    assert.equal(hoverStillTime(16.2), 16.25);
    assert.equal(hoverStillTime(0.1), 0);
  });
});
