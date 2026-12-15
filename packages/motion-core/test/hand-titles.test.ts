import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MAX_HAND_TITLES,
  MIN_TITLE_SECONDS,
  baseColorLabels,
  baseCssColors,
  cleanHandTitleText,
  changedTitle,
  cssCustomProperties,
  freshTitleId,
  keepTitleInFrame,
  newHandTitle,
  sameTitle,
  snapToMiddle,
  defaultTitleInk,
  filmInks,
  handTitleShows,
  handTitlesVersion,
  liveHandTitles,
  moveTitleTime,
  newTitleTimes,
  parseHandTitles,
  sceneKeyOrIndex,
  serializeHandTitles,
  stageTextColor,
  titleKeyStep,
  titleParts,
  titleRunBounds,
  titleSpan,
  withBaseColor,
  type HandTitle,
  refitSceneTitles,
} from '../src/index.ts';

const title = (fields: Partial<HandTitle> = {}): HandTitle => ({ id: 'a1', scene: 'intro', text: 'Hello', x: 0.5, y: 0.5, size: 0.07, ink: 'main', ...fields });
const record = (...titles: unknown[]): string => JSON.stringify({ v: 1, titles });

describe('hand titles: the record', () => {
  it('reads a title with every field, and its version', () => {
    const text = record({ ...title({ label: true, from: 1, to: 2.5 }) });
    assert.deepEqual(parseHandTitles(text), [title({ label: true, from: 1, to: 2.5 })]);
    assert.equal(handTitlesVersion(text), 'ours');
    assert.equal(handTitlesVersion('{"v":2,"titles":[]}'), 'later');
    assert.equal(handTitlesVersion('nope'), 'none');
  });

  it('drops a title with any field out of bounds, never clamping it', () => {
    const bad = [
      { id: 'A1' },
      { id: 'abcdefghijklm' },
      { scene: 'Intro' },
      { scene: '_123' },
      { x: 1.01 },
      { y: -0.1 },
      { size: 0.02 },
      { size: 0.26 },
      { ink: 'red' },
      { ink: '#FFFFFF' },
      { from: 301 },
      { from: 2, to: 2 },
      { to: 0 },
      { text: '​‍ ' },
    ];
    for (const fields of bad) assert.deepEqual(parseHandTitles(record(title(fields as Partial<HandTitle>))), [], JSON.stringify(fields));
    assert.equal(parseHandTitles(record(title({ scene: '_7', ink: '#00ff88', size: 0.25 })))[0]?.scene, '_7');
  });

  it('keeps the first of an id and reads at most 32 entries', () => {
    const titles = parseHandTitles(record(title({ text: 'one' }), title({ text: 'two' }), title({ id: 'b2' })));
    assert.deepEqual(
      titles.map((each) => each.text),
      ['one', 'Hello'],
    );
    const many = Array.from({ length: 40 }, (_, i) => title({ id: `t${i}` }));
    assert.equal(parseHandTitles(record(...many)).length, MAX_HAND_TITLES);
    assert.deepEqual(parseHandTitles(JSON.stringify({ v: 1, titles: {} })), []);
  });

  it('writes the fields in order and nothing for no titles', () => {
    assert.equal(serializeHandTitles([]), null);
    assert.equal(
      serializeHandTitles([title({ to: 3, label: true })]),
      '{"v":1,"titles":[{"id":"a1","scene":"intro","text":"Hello","x":0.5,"y":0.5,"size":0.07,"ink":"main","label":true,"to":3}]}',
    );
  });

  it('keeps titles on scenes the film still has', () => {
    const titles = [title({ id: 'a' }), title({ id: 'b', scene: 'gone' }), title({ id: 'c', scene: '_1' }), title({ id: 'd', scene: '_0' })];
    const kept = liveHandTitles(titles, ['intro'], [{ key: 'intro' }, { key: null }]);
    assert.deepEqual(
      kept.map((each) => each.id),
      ['a', 'c'],
    );
    assert.equal(liveHandTitles(titles, [], null).length, 2);
    assert.equal(sceneKeyOrIndex(null, 4), '_4');
    assert.equal(sceneKeyOrIndex('x', 4), 'x');
  });

  it('shows a title from its start up to (not at) its end', () => {
    assert.equal(handTitleShows({}, 0), true);
    assert.equal(handTitleShows({ from: 1, to: 2 }, 0.99), false);
    assert.equal(handTitleShows({ from: 1, to: 2 }, 1), true);
    assert.equal(handTitleShows({ from: 1, to: 2 }, 2), false);
  });
});

describe('hand titles: the words', () => {
  it('takes hidden characters out and runs of blanks to one space', () => {
    assert.equal(cleanHandTitleText('  Big​ \t\n news⠀￼ '), 'Big news');
    assert.equal(cleanHandTitleText('a­b'), 'ab');
    assert.equal(cleanHandTitleText('​'), '');
    assert.equal(cleanHandTitleText('́́'), '');
  });

  it('keeps joiners inside words and emoji, and the emoji selector after an emoji', () => {
    assert.equal(cleanHandTitleText('👩‍💻'), '👩‍💻');
    assert.equal(cleanHandTitleText('a‍‍b'), 'ab');
    assert.equal(cleanHandTitleText('‍x'), 'x');
    assert.equal(cleanHandTitleText('❤️'), '❤️');
    assert.equal(cleanHandTitleText('1️⃣'), '1️⃣');
    assert.equal(cleanHandTitleText('a️'), 'a');
  });

  it('lets a letter carry eight marks at most', () => {
    assert.equal(cleanHandTitleText('e' + '́'.repeat(12)), 'e' + '́'.repeat(8));
  });

  it('cuts to 80 characters, counting emoji as one', () => {
    assert.equal(Array.from(cleanHandTitleText('😀'.repeat(100))).length, 80);
    assert.equal(cleanHandTitleText('x'.repeat(79) + ' y'), 'x'.repeat(79));
  });
});

describe('hand titles: times', () => {
  // Two scenes: "a" 4 s played as 8, then "b" 5 s at its own length.
  const parts = titleParts([
    { key: 'a', nat: 4, p0: 0, dur: 8 },
    { key: 'b', nat: 5, p0: 8, dur: 5 },
  ]);

  it('places a title on the played clock', () => {
    assert.deepEqual(titleSpan({ scene: 'a' }, parts), { part: 0, at: 0, end: 8 });
    assert.deepEqual(titleSpan({ scene: 'a', from: 1, to: 2 }, parts), { part: 0, at: 2, end: 4 });
    assert.deepEqual(titleSpan({ scene: 'b', from: 1 }, parts), { part: 1, at: 9, end: 13 });
    // Starting at the scene's end, it is brought in to end with the scene.
    assert.deepEqual(titleSpan({ scene: 'b', from: 5 }, parts), { part: 1, at: 10, end: 13 });
    assert.equal(titleSpan({ scene: 'z' }, parts), null);
    assert.deepEqual(titleRunBounds(parts, 1), { lo: 8, hi: 13, before: 0, after: 2 });
  });

  it('moves an edge within its scene, keeping the shortest length', () => {
    assert.deepEqual(moveTitleTime({ scene: 'a', from: 1, to: 2 }, parts, 'start', -10), { scene: 'a', from: 0, to: 2 });
    assert.deepEqual(moveTitleTime({ scene: 'a', from: 1, to: 2 }, parts, 'start', 10), { scene: 'a', from: 2 - MIN_TITLE_SECONDS, to: 2 });
    assert.deepEqual(moveTitleTime({ scene: 'a', from: 1, to: 2 }, parts, 'end', 100), { scene: 'a', from: 1, to: 4 });
  });

  it('moves the body into another scene, keeping its length as played there', () => {
    assert.deepEqual(moveTitleTime({ scene: 'a', from: 1, to: 2 }, parts, 'body', 7), { scene: 'b', from: 1, to: 3 });
    assert.equal(moveTitleTime({ scene: 'a', from: 1, to: 2 }, parts, 'body', 0), null);
    // At the end of the film the title keeps to the last scene.
    assert.deepEqual(moveTitleTime({ scene: 'b', from: 0, to: 1 }, parts, 'body', 100), { scene: 'b', from: 4, to: 5 });
  });

  it('times a new title from the playhead for three played seconds', () => {
    assert.deepEqual(newTitleTimes(parts[0]!, 2), { from: 1, to: 2.5 });
    assert.deepEqual(newTitleTimes(parts[1]!, 12.9), { from: 4.7, to: 5 });
  });

  it('steps by key', () => {
    assert.equal(titleKeyStep('ArrowRight', false), 0.1);
    assert.equal(titleKeyStep('ArrowLeft', true), -1);
    assert.equal(titleKeyStep('PageDown', false), -1);
    assert.equal(titleKeyStep('Home', false), -1e6);
    assert.equal(titleKeyStep('a', false), null);
  });
});

describe('base.css colors', () => {
  const css = (text: string) => [{ name: 'base.css', kind: 'css' as const, text }];

  it('lists named literal colors, the parts first, each color once', () => {
    const rows = baseCssColors(
      css(`:root { --brand-blue: #1144aa; --accent: #ff0000; --ground: #ffffff; --ink: #111111; --main: #1144AA; --twice: #000001; --twice: #000002; }
#stage { color: var(--ink); } /* --ghost: #333333; */ --mix: color-mix(in srgb, #fff, #000);`),
    );
    assert.deepEqual(rows, [
      { name: 'ground', was: '#ffffff', part: 'ground' },
      { name: 'ink', was: '#111111', part: 'text' },
      { name: 'main', was: '#1144aa', part: 'main' },
      { name: 'accent', was: '#ff0000', part: 'accent' },
    ]);
    assert.equal(baseCssColors(css(':root{--a:#000000;--b:#111111;--c:#222222}'), 2).length, 2);
    assert.deepEqual(baseCssColors([]), []);
  });

  it('takes second as the text when #stage sets no color', () => {
    assert.equal(stageTextColor('#stage, .x { color: red; color: var(--main) } #other { color: blue }'), ' var(--main) ');
    assert.equal(stageTextColor('.x { color: red }'), undefined);
    assert.equal(baseCssColors(css(':root{--second:#222222}'))[0]?.part, 'text');
    assert.equal(cssCustomProperties('--a: #ABC; --a: #def').get('a'), null);
  });

  it('labels rows by part or name, numbering repeats', () => {
    assert.deepEqual(
      baseColorLabels([
        { name: 'ground', was: '#000000', part: 'ground' },
        { name: 'brand-blue', was: '#000001', part: null },
        { name: 'background', was: '#000002', part: null },
      ]),
      ['Background', 'Brand blue', 'Background 2'],
    );
  });

  it('keeps the changes within the record limit', () => {
    assert.deepEqual(withBaseColor([{ was: '#000000', v: '#111111' }], '#000000', null, new Set()), []);
    assert.deepEqual(withBaseColor([], '#000000', '#222222', new Set()), [{ was: '#000000', v: '#222222' }]);
    const full = Array.from({ length: 64 }, (_, i) => ({ was: `#0000${i.toString(16).padStart(2, '0')}`, v: '#ffffff' }));
    assert.equal(withBaseColor(full, '#ff0000', '#00ff00', new Set(full.map((each) => each.was))), null);
    assert.equal(withBaseColor(full, '#ff0000', '#00ff00', new Set(['#000000']))?.length, 2);
  });
});

describe('hand titles: inks', () => {
  const css = (text: string) => [{ name: 'base.css', kind: 'css' as const, text }];

  it('offers the palette by name, as the page shows it, then white and black', () => {
    const inks = filmInks(css(':root{--ground:#101010;--main:#f0e000;--second:#3366ff;--accent:#ff3300}'), [{ was: '#3366ff', v: '#ffffff' }]);
    assert.deepEqual(
      inks.map((ink) => `${ink.name}=${ink.value}`),
      ['ground=#101010', 'main=#f0e000', 'second=#ffffff', 'accent=#ff3300', '#ffffff=#ffffff', '#000000=#000000'],
    );
    assert.equal(defaultTitleInk(inks), 'second');
  });

  it('offers the first four colors the code writes when the palette is not named', () => {
    const inks = filmInks([{ name: '', kind: 'js' as const, text: 'const a = "#ffffff", b = "#112233", c = "#445566";' }], []);
    assert.deepEqual(
      inks.map((ink) => ink.name),
      ['#112233', '#445566', '#ffffff', '#000000'],
    );
    assert.equal(defaultTitleInk(inks), '#ffffff');
  });

  it('inks a new title white when neither main nor second reads on the background', () => {
    assert.equal(defaultTitleInk(filmInks(css(':root{--ground:#777777;--main:#888888;--second:#666666;--accent:#000000}'), [])), '#ffffff');
  });
});

describe('hand titles: edits', () => {
  it('applies a change, rounded, and keeps the title when the change would not read', () => {
    const was = title({ from: 1, to: 2 });
    assert.deepEqual(changedTitle(was, { x: 0.12345, size: 0.123456, label: true, to: null }), title({ x: 0.123, size: 0.1235, label: true, from: 1 }));
    assert.equal(changedTitle(was, { text: '  ' }).text, 'Hello');
    assert.equal(changedTitle(was, { size: 0.5 }), was);
    assert.equal(changedTitle(title({ label: true }), { label: false }).label, undefined);
    assert.equal(sameTitle(was, changedTitle(was, {})), true);
    assert.equal(sameTitle(was, undefined), false);
  });

  it('places a new title lower on its scene each time, with a fresh id', () => {
    assert.deepEqual(newHandTitle('x1', 'intro', 1, 'main'), { id: 'x1', scene: 'intro', text: 'Title', x: 0.5, y: 0.36, size: 0.07, ink: 'main', label: true });
    assert.equal(newHandTitle('x1', 'intro', 5, 'main', { from: 1, to: 4 }).y, 0.5);
    assert.equal(newHandTitle('x1', 'intro', 0, 'main', { from: 1, to: 4 }).to, 4);
    const draws = [0.5, 0.25];
    assert.equal(freshTitleId([title({ id: (0.5).toString(36).slice(2, 10) })], () => draws.shift()!), (0.25).toString(36).slice(2, 10));
  });

  it('keeps a moved title inside the frame and snaps it to the middle', () => {
    const frame = { width: 1000, height: 500 };
    assert.deepEqual(keepTitleInFrame({ x: 0, y: 1 }, { w: 200, h: 100 }, frame), { x: 0.11, y: 0.88 });
    assert.deepEqual(keepTitleInFrame({ x: 0.5, y: 0.5 }, { w: 2000, h: 100 }, frame), { x: 1, y: 0.5 });
    assert.equal(snapToMiddle(0.505, 1000), 0.5);
    assert.equal(snapToMiddle(0.51, 1000), 0.51);
  });
});

describe('titles laid out again while one moves', () => {
  it('fits the touched scenes\u2019 timed titles into the scene and gives a fitted one an end', () => {
    const base = { text: 'T', x: 0.5, y: 0.5, size: 0.08, ink: 'main' as const };
    const titles: HandTitle[] = [
      { ...base, id: 'a', scene: 's1', from: 1, to: 8 },
      { ...base, id: 'b', scene: 's1', from: 6 },
      { ...base, id: 'c', scene: 's2', from: 1, to: 9 },
    ];
    const parts = [
      { scene: 's1', own: 0, nat: 4, p0: 0, dur: 4 },
      { scene: 's2', own: 0, nat: 4, p0: 4, dur: 4 },
    ];
    const laid = refitSceneTitles(titles, parts, new Set(['s1']));
    assert.ok((laid[0]!.to ?? 0) <= 4);
    assert.equal(laid[1]!.to, 4);
    assert.equal(laid[2], titles[2]);
  });
});
