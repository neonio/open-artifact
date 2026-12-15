import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { FILM_VERSIONS_PATH, MAIN_FILM_VIEW, readFilmVersions, type JsonObject } from '@openartifactsai/motion-core';
import { fitGridHigh, GRID_FULL_HIGH, GRID_MAX_LIVE, gridBoards, liveBoards, reducedRatio, wheelPan, arrived } from '../src/versions/grid.ts';
import { heldReason } from '../src/versions/held.ts';
import { LOADING } from '../src/player/words.ts';
import { NO_ANIMATION_TO_PLAY } from '../src/transport/words.ts';
import * as versionWords from '../src/versions/words.ts';
import { versionContext } from '../src/versions/context.ts';
import { useVersions, versionLabel } from '../src/versions/store.ts';
import { allTiles, gridOffered, laidOut, rovingIndex, stripModel, stripShows, tileWidth } from '../src/versions/model.ts';

const scenes = (extra: JsonObject = {}): JsonObject => ({
  kind: 'json',
  text: JSON.stringify({ v: 1, stage: 'final', prompt: '2', width: 1920, height: 1080, scenes: [{ id: 'one', name: 'One', dur: 2 }], ...extra }),
});

function film(extra: Array<[string, JsonObject]> = [], scenesExtra: JsonObject = {}): Map<string, JsonObject> {
  return new Map<string, JsonObject>([
    ['film/meta', { v: 1, title: 'Bakery' }],
    ['film/script', { code: 'window.CUT = kit.scenes();' }],
    ['modules/scenes.json', scenes(scenesExtra)],
    ['modules/scene-one.js', { kind: 'js', text: 'kit.scene("one", () => {});' }],
    ['assets/loaf', { mime: 'image/png', ref: '_blob/0123456789abcdef0123456789abcdef' }],
    ...extra,
  ]);
}

const night: Array<[string, JsonObject]> = [
  [FILM_VERSIONS_PATH, { v: 1 }],
  ['versions/vnight1', { v: 1, name: '', n: 2 }],
  ['version-modules/vnight1.scenes.json', { ...scenes(), of: 'vnight1' }],
  ['version-modules/vnight1.scene-one.js', { kind: 'js', text: 'kit.scene("one", () => { night(); });', of: 'vnight1' }],
  ['versions/vnew', { v: 1, name: 'New', n: 3 }],
];

const name = (id: string | null, index: number): string => (id === null ? 'Original' : `Version ${index + 1}`);

describe('the strip', () => {
  it('lists the film’s own shape, then the ratios it lists; versions off keeps one radio group', () => {
    const stored = film([], { ratios: ['9:16', '1:1', '16:9'] });
    const model = stripModel(stored, readFilmVersions(stored), MAIN_FILM_VIEW, { versions: false, ratios: true }, name);
    assert.equal(model.groups, null);
    assert.deepEqual(
      model.tiles.map((tile) => tile.view.ratio),
      [null, '9:16', '1:1'],
    );
    assert.deepEqual(
      model.missing.map((shape) => shape.id),
      ['portrait'],
    );
    assert.equal(gridOffered(model), true);
    assert.deepEqual(
      model.tiles.map((tile) => tileWidth(tile.size)),
      [57, 18, 32],
    );
  });

  it('with versions, the first is a group too; a version without scenes yet is being made', () => {
    const stored = film(night);
    const model = stripModel(stored, readFilmVersions(stored), MAIN_FILM_VIEW, { versions: true, ratios: true }, name);
    assert.deepEqual(
      model.groups?.map((group) => [group.version, group.name, group.making, group.tiles.length]),
      [
        [null, 'Original', false, 1],
        ['vnight1', 'Version 2', false, 1],
        ['vnew', 'Version 3', true, 0],
      ],
    );
    assert.equal(allTiles(model).length, 2);
    assert.equal(stripShows(model, [], false), true);
  });

  it('shows nothing for a film of one shape with nothing to ask', () => {
    const stored = film();
    const model = stripModel(stored, readFilmVersions(stored), MAIN_FILM_VIEW, { versions: false, ratios: false }, name);
    assert.equal(stripShows(model, [], false), false);
    assert.equal(stripShows(model, [{ id: 'custom', ratio: '21:9', width: 1920, height: 822 }], false), true);
  });

  it('moves the choice with the arrow keys, Home and End, round the ends', () => {
    assert.equal(rovingIndex('ArrowRight', 2, 3), 0);
    assert.equal(rovingIndex('ArrowUp', 0, 3), 2);
    assert.equal(rovingIndex('End', 0, 3), 2);
    assert.equal(rovingIndex('Home', 2, 3), 0);
    assert.equal(rovingIndex('a', 0, 3), null);
  });
});

describe('version names and the view context', () => {
  it('names a version by its own name, else by its place in the strip', () => {
    const versions = readFilmVersions(film(night));
    const numbered = (n: number): string => `Version ${n}`;
    assert.equal(versionLabel(versions, null, 'Original', numbered), 'Original');
    assert.equal(versionLabel(versions, 'vnight1', 'Original', numbered), 'Version 2');
    assert.equal(versionLabel(versions, 'vnew', 'Original', numbered), 'New');
  });

  it('tells the agent the versions, the open one and its ratio, with hand edits at the open version’s paths', () => {
    const stored = film(night, { ratios: ['9:16'] });
    useVersions.setState({ versions: readFilmVersions(stored), view: { version: 'vnight1', ratio: '9:16' } });
    const edits = ['modules/scene-one.js'];
    assert.deepEqual(versionContext(edits), { handEditRecords: edits });
    const flags = { versions: true, ratios: true };
    const context = versionContext(edits, flags);
    assert.deepEqual(context.handEditRecords, ['version-modules/vnight1.scene-one.js']);
    assert.deepEqual(context.versions?.list, ['vnight1', 'vnew']);
    assert.equal(context.versions?.version, 'vnight1');
    assert.equal(context.ratios, true);
    assert.equal(context.ratio, '9:16');
    useVersions.setState({ view: MAIN_FILM_VIEW });
    assert.deepEqual(versionContext(edits, flags).handEditRecords, ['modules/scene-one.js']);
  });
});

describe('the grid', () => {
  it('has a board per version and ratio, a row per version, and fits them in the room', () => {
    const stored = film(night, { ratios: ['9:16'] });
    const model = stripModel(stored, readFilmVersions(stored), MAIN_FILM_VIEW, { versions: true, ratios: true }, name);
    const boards = gridBoards(model);
    assert.deepEqual(
      boards.map((board) => [board.key, board.row]),
      [
        ['@', 0],
        ['@9:16', 0],
        ['vnight1@', 1],
        ['making-vnew', 2],
      ],
    );
    const high = fitGridHigh(boards, { width: 1200, height: 800 });
    assert.ok(high > 0 && high < GRID_FULL_HIGH);
    assert.equal(fitGridHigh(boards, { width: 100_000, height: 100_000 }), GRID_FULL_HIGH);
    assert.equal(reducedRatio({ width: 1080, height: 1350 }), '4:5');
  });

  it('plays the open board and the nearest, ten at most', () => {
    const boards = Array.from({ length: 13 }, (_, index) => ({ key: `k${index}`, view: { version: null, ratio: String(index) }, version: null, size: { width: 16, height: 9 }, name: '', row: 0 }));
    const live = liveBoards(boards, { version: null, ratio: '12' });
    assert.equal(live.size, GRID_MAX_LIVE);
    assert.equal(live.has('k12'), true);
    assert.equal(live.has('k0'), false);
  });
});

describe('holding the other views', () => {
  it('says why another view can’t be shown: loading, a code error, nothing to play, an export running', () => {
    assert.equal(heldReason('loading', false), LOADING);
    assert.equal(heldReason('error', false), versionWords.CODE_ERROR);
    assert.equal(heldReason('idle', false), NO_ANIMATION_TO_PLAY);
    assert.equal(heldReason('ready', true), versionWords.EXPORTING);
    assert.equal(heldReason('ready', false), null);
    // Not playing comes first: an export can't run then anyway.
    assert.equal(heldReason('loading', true), LOADING);
  });
});

describe('the grid moves and exports', () => {
  it('pans with the wheel: down moves down, Shift turns it sideways, a sideways turn moves sideways', () => {
    assert.deepEqual(wheelPan({ deltaX: 0, deltaY: 40, shiftKey: false }), { x: 0, y: 40 });
    assert.deepEqual(wheelPan({ deltaX: 0, deltaY: 40, shiftKey: true }), { x: 40, y: 0 });
    assert.deepEqual(wheelPan({ deltaX: 12, deltaY: 40, shiftKey: true }), { x: 12, y: 0 });
    assert.deepEqual(wheelPan({ deltaX: -8, deltaY: 0, shiftKey: false }), { x: -8, y: 0 });
    assert.equal(wheelPan({ deltaX: 0, deltaY: 0, shiftKey: false }), null);
  });

  it('opens the export once the stage came up with the view shown, or never had to reload', () => {
    const before = { meta: {}, revision: 3 };
    const cameUp = {};
    assert.equal(arrived(before, { stage: 'loading', meta: cameUp, revision: 4 }, false), false);
    assert.equal(arrived(before, { stage: 'ready', meta: cameUp, revision: 4 }, false), true);
    // Reloading, the film on show stays ready: only a new ready counts.
    assert.equal(arrived(before, { stage: 'ready', meta: before.meta, revision: 4 }, true), false);
    assert.equal(arrived(before, { stage: 'ready', meta: before.meta, revision: 3 }, false), false);
    assert.equal(arrived(before, { stage: 'ready', meta: before.meta, revision: 3 }, true), true);
  });

  it('a film listing other ratios is laid out only while ratios are on', () => {
    assert.equal(laidOut(film([], { ratios: ['9:16'] }), true), true);
    assert.equal(laidOut(film([], { ratios: ['9:16'] }), false), false);
    assert.equal(laidOut(film(), true), false);
  });
});
