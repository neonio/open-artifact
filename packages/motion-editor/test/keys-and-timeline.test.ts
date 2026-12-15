import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTextEntryTarget, TEXT_ENTRY_SELECTOR } from '../src/keyboard/install.ts';
import { comboMatches, createKeyRegistry, normalizeKey, type KeyPress } from '../src/keyboard/registry.ts';
import { formatSceneSeconds, partSpans, scrubTime, spanAt, thumbnailTimes, timeToX, xToTime } from '../src/timeline/timeline-math.ts';
import { highlightedWords, validateVideoViewContext } from '@openartifactsai/motion-core';
import { videoViewContext, viewMode } from '../src/app/view-shape.ts';

const press = (key: string, more: Partial<KeyPress> = {}): KeyPress => ({ key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, repeat: false, ...more });

test('keys match in either case, with modifiers told apart', () => {
  assert.equal(normalizeKey('K'), 'k');
  assert.equal(normalizeKey('Spacebar'), ' ');
  assert.equal(comboMatches({ key: 'k' }, press('K')), true);
  assert.equal(comboMatches({ key: 'ArrowLeft', shift: true }, press('ArrowLeft')), false);
  assert.equal(comboMatches({ key: '\\', mod: true }, press('\\', { ctrlKey: true })), true);
});

test('the registry: the latest match wins, `when` gates, fields and repeats are respected', () => {
  const registry = createKeyRegistry();
  const ran: string[] = [];
  let mode = false;
  registry.register({ id: 'play', keys: [{ key: 'Enter' }], label: 'Play', run: () => ran.push('play') });
  const stop = registry.register({ id: 'comment', keys: [{ key: 'Enter' }], label: 'Comment', when: () => mode, run: () => ran.push('comment') });
  registry.register({ id: 'seek', keys: [{ key: 'ArrowRight' }], label: 'Seek', repeats: true, run: () => ran.push('seek') });
  registry.register({ id: 'panel', keys: [{ key: '\\', mod: true }], label: 'Panel', everywhere: true, run: () => ran.push('panel') });
  assert.equal(registry.match(press('Enter'), false)?.id, 'play');
  mode = true;
  assert.equal(registry.match(press('Enter'), false)?.id, 'comment');
  assert.equal(registry.match(press('Enter', { repeat: true }), false), null);
  assert.equal(registry.match(press('ArrowRight', { repeat: true }), false)?.id, 'seek');
  assert.equal(registry.match(press('ArrowRight'), true), null);
  assert.equal(registry.match(press('\\', { metaKey: true }), true)?.id, 'panel');
  stop();
  assert.equal(registry.match(press('Enter'), false)?.id, 'play');
  assert.equal(registry.list().length, 3);
});

test('timeline geometry maps seconds and pixels both ways, clamped', () => {
  assert.equal(timeToX(5, 10, 200), 100);
  assert.equal(timeToX(20, 10, 200), 200);
  assert.equal(xToTime(50, 10, 200), 2.5);
  assert.equal(xToTime(-5, 10, 200), 0);
  assert.equal(timeToX(1, 0, 200), 0);
  assert.equal(scrubTime(200, 10, 200, 30), 10 - 1 / 30);
  assert.equal(scrubTime(51, 10, 200, 10), 2.6);
});

test('scene cards come from the clock parts; one part draws none', () => {
  const parts = [
    { key: 'intro', label: 'Intro', playStart: 0, playDur: 4 },
    { key: 'end', label: 'End', playStart: 4, playDur: 6 },
  ];
  const spans = partSpans(parts, 10, 100);
  assert.deepEqual(
    spans.map((span) => [span.left, span.width, span.index]),
    [
      [0, 40, 0],
      [40, 60, 1],
    ],
  );
  assert.deepEqual(partSpans(parts.slice(0, 1), 10, 100), []);
  assert.equal(spanAt(spans, 4)?.key, 'end');
  assert.equal(spanAt(spans, 3.99)?.key, 'intro');
  assert.equal(spanAt(spans, 10)?.key, 'end');
});

test('thumbnails fill a card, each showing the middle of its stretch', () => {
  assert.deepEqual(thumbnailTimes({ start: 2, dur: 4, width: 130 }, 64), [3, 5]);
  assert.deepEqual(thumbnailTimes({ start: 0, dur: 4, width: 10 }, 64), [2]);
  assert.deepEqual(thumbnailTimes({ start: 0, dur: 0, width: 100 }, 64), []);
  assert.equal(formatSceneSeconds(4), '4s');
  assert.equal(formatSceneSeconds(2.46), '2.5s');
});

test('the view context names the mode, and the playhead only while paused', () => {
  assert.equal(viewMode(null), 'player');
  assert.equal(viewMode('export'), 'export');
  assert.equal(viewMode('layers'), 'tweaks');
  const none = { entries: [], box: null };
  const paused = videoViewContext({ panel: null, time: 3.456, playing: false, sceneKey: 'intro', place: { number: 2, count: 5 }, filmTime: 4.2, picks: none, dirty: false, handEditRecords: ['modules/recut.json'] });
  assert.deepEqual(paused, {
    mode: 'player',
    dirty: false,
    selected: [],
    handEditRecords: ['modules/recut.json'],
    at: 3.46,
    scene: 'intro',
    sceneNumber: 2,
    sceneCount: 5,
    atMs: 4200,
  });
  const playing = videoViewContext({ panel: null, time: 3, playing: true, sceneKey: null, place: null, filmTime: 3, picks: none, dirty: true, handEditRecords: [] });
  assert.equal('at' in playing, false);
  assert.equal('atMs' in playing, false);
  assert.equal(playing.dirty, true);
});

test('a film without a list of scenes says scene null and its number; picks give the selection and their box', () => {
  const picks = {
    entries: [
      { id: 'picture', kind: 'text', label: 'Eleven hundred degrees, four minutes, and then the long wait while the glass cools down' },
      { id: 't1', kind: 'title', label: 'Hello' },
    ],
    box: { x: 10.4, y: 20.6, w: 300.2, h: 40 },
  };
  const context = videoViewContext({ panel: null, time: 1, playing: false, sceneKey: null, place: { number: 1, count: 3 }, filmTime: 1, picks, dirty: false, handEditRecords: [] });
  assert.equal(context['scene'], null);
  assert.equal(context['sceneNumber'], 1);
  assert.deepEqual(context['selected'], ['picture', 't1']);
  assert.deepEqual(context['box'], { x: 10, y: 21, w: 300, h: 40 });
  const [first] = context['selection'] as { label: string }[];
  assert.ok((first?.label.length ?? 0) <= 60 && first?.label.includes(' … '));
  assert.deepEqual(validateVideoViewContext(context), context);
});

test('highlighted words while retyping go in the context trimmed, with how many characters come before them', () => {
  assert.deepEqual(highlightedWords('Bake at  eleven hundred', 7, 16), { words: 'eleven', at: 9 });
  assert.equal(highlightedWords('Bake at eleven', 3, 3), null);
  assert.equal(highlightedWords('Bake at eleven', 0, 14), null);
  assert.equal(highlightedWords(' Bake ', 0, 6), null);
  const context = videoViewContext({
    panel: 'layers',
    time: 1,
    playing: false,
    sceneKey: 'oven',
    place: { number: 1, count: 1 },
    filmTime: 1,
    picks: { entries: [{ id: 'picture', kind: 'text', label: 'Bake at eleven' }], box: null, highlight: { words: 'eleven', at: 8 } },
    dirty: false,
    handEditRecords: [],
  });
  assert.deepEqual(context['words'], { text: 'eleven' });
  assert.equal(context['wordsAt'], 8);
  assert.deepEqual(validateVideoViewContext(context), context);
});

test('non-text inputs do not count as text-entry controls for shortcuts or undo', () => {
  for (const type of ['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'color', 'file', 'image']) {
    assert.equal(isTextEntryTarget({ tagName: 'INPUT', type }), false, type);
    assert.ok(TEXT_ENTRY_SELECTOR.includes(`:not([type="${type}"])`), type);
  }
  for (const type of ['text', 'search', 'number', 'email', 'url']) {
    assert.equal(isTextEntryTarget({ tagName: 'INPUT', type }), true, type);
  }
  assert.equal(isTextEntryTarget({ tagName: 'INPUT' }), true);
  assert.equal(isTextEntryTarget({ tagName: 'TEXTAREA' }), true);
  assert.equal(isTextEntryTarget({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isTextEntryTarget({ tagName: 'BUTTON' }), false);
});

test('editing requests advertise available controls, pages and recording without sharing script or sound choices', () => {
  const context = videoViewContext({
    panel: 'layers',
    time: 0,
    playing: false,
    sceneKey: 'main',
    place: { number: 1, count: 1 },
    filmTime: 0,
    picks: { entries: [], box: null },
    dirty: false,
    handEditRecords: ['modules/laid.json', 'modules/tuned.json', 'modules/clip-music.json', 'sources/on'],
    versions: { most: 8, list: ['night'], version: 'night' },
    pages: true,
    editing: { record: true, controls: true, sources: true },
  });
  assert.equal(context['record'], 'on');
  assert.equal(context['controls'], 'on');
  assert.equal(context['pages'], 'on');
  assert.equal(context['sources'], 'on');
  assert.equal(context['version'], 'night');
  assert.deepEqual(context['handEditRecords'], ['modules/laid.json', 'modules/tuned.json', 'modules/clip-music.json']);
  assert.deepEqual(validateVideoViewContext(context), context);
});
