import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BUILTIN_FONTS,
  LINE_FONT_WORDS,
  buildFilmFaces,
  prepareFilmFonts,
  type FontFetchResult,
  type FontModule,
  type FontRequest,
  type PreparedFontFace,
  MAX_LINE_TYPEFACES,
  MAX_STORED_FONT_FAMILIES,
  familiesWithLineTypefaces,
  lineFontChoices,
  lineFontGround,
  lineFontMenu,
  lineTypefaceRequests,
  type LineFontFilm,
  type LineFontGround,
  type LineFontLine,
  type RetouchLayer,
} from '../src/index.ts';

const layer = (id: string, face?: string, weight?: number): RetouchLayer => ({
  id,
  at: 0,
  cls: '',
  kin: '1/1',
  ...(face === undefined ? {} : { face: { was: 'sans', v: face } }),
  ...(weight === undefined ? {} : { weight: { was: 400, v: weight } }),
});

const builtin = (id: string) => {
  const font = BUILTIN_FONTS.find((each) => each.id === id);
  assert.ok(font);
  return font;
};

const film = (css: string, slots: Partial<Record<'sans' | 'serif' | 'mono' | 'display', string>> = {}): LineFontFilm => ({
  script: '',
  modules: [
    { name: 'base.css', kind: 'css', text: css },
    { name: 'scenes.json', kind: 'json', text: JSON.stringify({ v: 1, fonts: slots }) },
  ],
  assets: [],
  faces: null,
});

describe('typefaces picked for lines', () => {
  it('lists each picked typeface once, by line id, with the weights its lines are set in', () => {
    const requests = lineTypefaceRequests([layer('s2', 'fraunces', 700), layer('s1', 'fraunces', 300), layer('s3', 'lora'), layer('s4', 'serif'), layer('s5', 'not-a-font')]);
    assert.deepEqual(requests, [
      { id: 'fraunces', weights: [300, 700] },
      { id: 'lora', weights: [] },
    ]);
  });

  it('keeps at most the most a film may pick', () => {
    const ids = ['lora', 'inter', 'roboto', 'oswald', 'merriweather', 'karla', 'rubik', 'outfit', 'manrope', 'fraunces'];
    const requests = lineTypefaceRequests(ids.map((id, index) => layer('s' + String(index).padStart(2, '0'), id)));
    assert.equal(requests.length, MAX_LINE_TYPEFACES);
  });

  it('loads a picked Google family in a few more weights, after the film’s own', () => {
    const families = familiesWithLineTypefaces([{ family: 'Inter', weights: [400] }], [{ id: 'lora', weights: [300] }]);
    assert.deepEqual(families, [
      { family: 'Inter', weights: [400] },
      { family: 'Lora', weights: [300, 400, 700, 800] },
    ]);
  });

  it('leaves a family the film asks for as the film asks for it', () => {
    const families = familiesWithLineTypefaces([{ family: 'Lora', weights: [400] }], [{ id: 'lora', weights: [900] }]);
    assert.deepEqual(families, [{ family: 'Lora', weights: [400] }]);
  });
});

describe('the ground a film gives every line', () => {
  it('offers nothing in a film with font files of its own', () => {
    assert.equal(lineFontGround({ ...film(''), assets: [{ mime: 'font/woff2' }] }, []), 'own');
  });

  it('offers nothing where the built-in typefaces lack a letter the film shows', () => {
    assert.equal(lineFontGround({ ...film(''), script: 'text("你好")' }, []), 'letters');
  });

  it('names the slots the film wears and the picks that did not load', () => {
    const ground = lineFontGround(
      { ...film('h1 { font-family: var(--display) } p { font-family: var(--serif) }', { serif: 'fraunces' }), faces: { slots: { serif: 'Film Serif' }, fonts: [], picks: { lora: 'Picked Lora' } } },
      [layer('s1', 'lora'), layer('s2', 'oswald')],
    );
    assert.notEqual(typeof ground, 'string');
    if (typeof ground === 'string') return;
    assert.deepEqual(
      ground.worn.map((each) => each.slot),
      ['display', 'serif'],
    );
    assert.equal(ground.fills.serif, builtin('fraunces'));
    assert.deepEqual([...ground.lost], ['oswald']);
  });
});

const ground = (overrides: Partial<LineFontGround> = {}): LineFontGround => ({
  fills: { sans: builtin('manrope'), serif: builtin('fraunces'), mono: null, display: builtin('manrope') },
  worn: [
    { slot: 'sans', name: 'Body' },
    { slot: 'serif', name: 'Other text' },
    { slot: 'mono', name: 'Monospace' },
  ],
  shelf: BUILTIN_FONTS,
  films: [],
  lost: new Set(),
  ...overrides,
});

const line = (overrides: Partial<LineFontLine> = {}): LineFontLine => ({ was: 'sans', named: 'sans', face: undefined, others: [], most: 8, families: ['Lora', 'Oswald'], ...overrides });

describe('a line’s Font', () => {
  it('puts the line’s own typeface first, then the film’s other slots, then the shelf and Google families', () => {
    const { value, options } = lineFontChoices(ground(), line());
    assert.equal(value, '');
    assert.deepEqual(options[0], { value: '', name: 'Manrope', face: builtin('manrope'), google: false, hint: LINE_FONT_WORDS.original });
    assert.deepEqual(
      options.slice(1, 3).map((option) => [option.value, option.name, option.group, option.hint]),
      [
        ['serif', 'Other text', LINE_FONT_WORDS.inAnimation, 'Fraunces'],
        ['mono', 'Monospace', LINE_FONT_WORDS.inAnimation, ''],
      ],
    );
    assert.ok(!options.some((option) => option.value === 'manrope'), 'the original is not offered twice');
    assert.deepEqual(
      options.filter((option) => option.google).map((option) => option.value),
      ['lora', 'oswald'],
    );
  });

  it('shows a slot picked for the line, and a picked typeface by its slug', () => {
    assert.equal(lineFontChoices(ground(), line({ face: 'serif' })).value, 'serif');
    assert.equal(lineFontChoices(ground(), line({ face: 'lora' })).value, 'lora');
  });

  it('adds the choice on show when nothing offers it', () => {
    const { value, options } = lineFontChoices(ground({ worn: [{ slot: 'sans', name: 'Body' }] }), line({ face: 'display' }));
    assert.equal(value, 'display');
    assert.deepEqual(options.at(-1), { value: 'display', name: 'Headline', face: builtin('manrope'), google: false, group: LINE_FONT_WORDS.inAnimation });
  });

  it('says a picked typeface could not load', () => {
    const choice = lineFontChoices(ground({ lost: new Set(['lora']) }), line({ face: 'lora' }));
    assert.equal(choice.value, null);
    assert.equal(choice.says, 'Lora (couldn’t load)');
  });

  it('greys out a new typeface once lines are picked in as many as the film allows', () => {
    const others = [layer('a', 'lora'), layer('b', 'fraunces')];
    const { options } = lineFontChoices(ground(), line({ most: 2, others }));
    assert.equal(options.find((option) => option.value === 'oswald')?.off, LINE_FONT_WORDS.pickLimit(2));
    assert.equal(options.find((option) => option.value === 'lora')?.off, undefined);
  });

  it('greys out a Google family the film has no room to load', () => {
    const films = ['Inter', 'Roboto', 'Karla', 'Rubik'].map((family) => ({ family, weights: [400] }));
    const { options } = lineFontChoices(ground({ films }), line());
    assert.equal(options.find((option) => option.value === 'lora')?.off, LINE_FONT_WORDS.familiesFull(MAX_STORED_FONT_FAMILIES));
    assert.equal(options.find((option) => option.value === 'fraunces')?.off, undefined);
  });
});

describe('a line’s Font menu', () => {
  it('lists the film’s typefaces first, the choice on show again, then every font but the line’s own by name', () => {
    const { value, options } = lineFontChoices(ground({ shelf: [builtin('space'), builtin('fraunces')] }), line({ face: 'space' }));
    const menu = lineFontMenu(options, value);
    assert.deepEqual(
      menu.map((item) => [item.label, item.hint ?? null, item.group]),
      [
        ['Manrope', LINE_FONT_WORDS.original, LINE_FONT_WORDS.inAnimation],
        ['Fraunces', 'Other text', LINE_FONT_WORDS.inAnimation],
        ['Monospace', null, LINE_FONT_WORDS.inAnimation],
        ['Space Grotesk', null, LINE_FONT_WORDS.inAnimation],
        ['Fraunces', null, LINE_FONT_WORDS.allFonts],
        ['Lora', null, LINE_FONT_WORDS.allFonts],
        ['Oswald', null, LINE_FONT_WORDS.allFonts],
        ['Space Grotesk', null, LINE_FONT_WORDS.allFonts],
      ],
    );
  });
});

describe('the faces of typefaces picked for lines', () => {
  const urlOf = (file: string): string => `data:font/woff2;base64,${Buffer.from(file).toString('base64')}`;
  const scenes = (fonts: Record<string, string>): FontModule => ({ name: 'scenes.json', kind: 'json', text: JSON.stringify({ v: 1, fonts }) });
  const retouched = (...faces: string[]): FontModule => ({
    name: 'retouched.json',
    kind: 'json',
    text: JSON.stringify({ v: 1, layers: faces.map((face, index) => ({ id: `intro:0.${index}/h1`, at: 0, cls: '', kin: '1/1', face: { was: 'sans', v: face } })) }),
  });

  it('declares a built-in pick under a family of its own, or the slot’s where a slot has it', () => {
    const faces = buildFilmFaces([scenes({ sans: 'manrope' }), retouched('fraunces', 'manrope')], urlOf);
    assert.ok(faces !== null);
    assert.deepEqual(faces.picks, { fraunces: 'Film Pick 1', manrope: 'Film Sans' });
    assert.ok(faces.fonts.some((face) => face.family === 'Film Pick 1'));
    assert.equal(faces.fonts.filter((face) => face.family === 'Film Pick 2').length, 0);
    // A built-in typeface stands in where only a person picked it.
    assert.deepEqual(buildFilmFaces([retouched('fraunces')], urlOf)?.shipped, { films: false });
  });

  it('leaves built-in picks out when the built-in typefaces are not in use', () => {
    const faces = buildFilmFaces([retouched('fraunces')], urlOf, {}, false);
    assert.equal(faces, null);
  });

  it('declares a fetched pick from the faces it was given', () => {
    const fetched: PreparedFontFace[] = [{ url: 'https://fonts.gstatic.com/s/lora.woff2', weight: '400', range: 'U+0000-00FF', sample: 'A', bytes: new Uint8Array(4), data: 'data:font/woff2;base64,AAAA' }];
    const faces = buildFilmFaces([retouched('lora')], urlOf, {}, true, new Map([['lora', fetched]]));
    assert.deepEqual(faces?.picks, { lora: 'Film Pick 1' });
    assert.deepEqual(
      faces?.fonts.map((face) => [face.family, face.url]),
      [['Film Pick 1', 'data:font/woff2;base64,AAAA']],
    );
  });

  it('fetches a picked Google family after the film’s own, and says which did not come', async () => {
    const face: PreparedFontFace = { url: 'https://fonts.gstatic.com/s/lora.woff2', weight: '400', range: 'U+0000-00FF', sample: 'A', bytes: new Uint8Array(4), data: 'data:font/woff2;base64,AAAA' };
    const asked: string[][] = [];
    const fetcher = async (requests: readonly FontRequest[]): Promise<FontFetchResult[]> => {
      asked.push(requests.map((request) => request.family));
      return requests.map((request) => (request.family === 'Lora' ? { family: 'Lora', faces: [face] } : { family: request.family, faces: null, why: 'no reason' }));
    };
    const prepared = await prepareFilmFonts([scenes({ sans: 'Inter' }), retouched('lora', 'oswald')], [], fetcher, { record: null, bytes: async () => null });
    assert.deepEqual(asked, [['Inter', 'Lora', 'Oswald']]);
    assert.deepEqual([...prepared.picks.keys()], ['lora']);
    assert.deepEqual(
      prepared.absent.map((missing) => [missing.name, missing.slots, missing.crowded ?? null]),
      [
        ['Inter', ['sans'], null],
        ['Oswald', [], null],
      ],
    );
  });

  it('says a picked family the film had no room for was crowded out', async () => {
    const fetcher = async (requests: readonly FontRequest[]): Promise<FontFetchResult[]> => requests.map((request) => ({ family: request.family, faces: null, why: 'no reason' }));
    const film = [scenes({ sans: 'Inter', serif: 'Lora', mono: 'Roboto Mono', display: 'Oswald' }), retouched('karla')];
    const prepared = await prepareFilmFonts(film, [], fetcher, { record: null, bytes: async () => null });
    assert.deepEqual(prepared.absent.find((missing) => missing.name === 'Karla')?.crowded, true);
  });
});
