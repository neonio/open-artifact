import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { tableFromGrid, type ArrowElement, type BoardElement, type ContainerElement, type NoteElement, type TableElement, type TextElement } from '@openartifactsai/whiteboard-core';
import {
  boardListItemProps,
  describeArrowEnd,
  describeElement,
  describeElementKind,
  describeLineMarks,
  editTextActionLabel,
  flattenSpokenText,
  formatItemCount,
  placeholderNeedsDescription,
  quoteSpokenText,
  whiteboardRegionLabel,
} from '../src/elements/describe.ts';

const note: NoteElement = { id: 'n1', type: 'note', x: 0, y: 0, w: 160, h: 160, color: 'yellow', text: 'Ship **it**', tilt: 0 };
const text: TextElement = { id: 't1', type: 'text', x: 0, y: 200, text: 'Heading', size: 'title', color: '#1f1e1d' };
const arrow: ArrowElement = { id: 'a1', type: 'arrow', from: 'n1', to: 't1', head: 'end', dash: false, color: '#1f1e1d', label: 'leads to' };
const section: ContainerElement = { id: 'c1', type: 'container', x: -20, y: -20, w: 400, h: 400, color: 'white', text: 'Q3' };
const byId = new Map<string, BoardElement>([note, text, arrow, section].map((element) => [element.id, element]));

describe('spoken text', () => {
  it('counts items', () => {
    assert.equal(formatItemCount(1), '1 item');
    assert.equal(formatItemCount(3), '3 items');
    assert.equal(whiteboardRegionLabel(0), 'Whiteboard, 0 items');
  });

  it('flattens and quotes text', () => {
    assert.equal(flattenSpokenText('a\n\n  b'), 'a b');
    assert.equal(quoteSpokenText('   '), undefined);
    assert.equal(quoteSpokenText('hello'), '“hello”');
    const long = quoteSpokenText('x'.repeat(60));
    assert.ok(long !== undefined && [...long].length <= 42 && long.endsWith('…”'));
  });
});

describe('describeElement', () => {
  it('names element kinds', () => {
    assert.equal(describeElementKind(note), 'yellow sticky note');
    assert.equal(describeElementKind(text), 'extra large text');
    assert.equal(describeElementKind(section), 'section');
  });

  it("speaks palette colors by the palette's names, and no color for hollow shapes or colors of one's own", () => {
    const shape = (color: string, hollow?: boolean): BoardElement => ({ id: 's1', type: 'shape', kind: 'rect', x: 0, y: 0, w: 100, h: 60, color: color as NoteElement['color'], text: '', ...(hollow ? { hollow } : {}) });
    assert.equal(describeElementKind({ ...note, color: 'white' }), 'gray sticky note');
    assert.equal(describeElementKind({ ...note, color: 'peach' }), 'orange sticky note');
    assert.equal(describeElementKind({ ...note, color: '#f49090' }), 'red sticky note');
    assert.equal(describeElementKind(shape('#77ddc7')), 'teal rectangle');
    assert.equal(describeElementKind(shape('blue', true)), 'rectangle');
    assert.equal(describeElementKind(shape('#123456')), 'rectangle');
  });

  it('says a table\'s header color and which way its heat map runs', () => {
    const table: TableElement = { id: 'tb', type: 'table', x: 0, y: 0, color: 'peach', head: true, ...tableFromGrid([['Name', 'Score'], ['A', '3']]) };
    assert.match(describeElement(table, byId), /, header row: Orange$/);
    assert.doesNotMatch(describeElement({ ...table, color: 'white' }, byId), /header row/);
    assert.match(describeElement({ ...table, color: '#3366cc' }, byId), /, header row: Blue$/);
    assert.match(describeElement({ ...table, heat: { cols: { c2: 'blue' } } }, byId), /, header row: Orange, with a heat map by column$/);
    assert.match(describeElement({ ...table, head: false, heat: { rows: { r2: 'blue' } } }, byId), /^Table, 2 rows by 2 columns(, “.*”)?, with a heat map by row$/);
  });

  it('describes notes with their text', () => {
    const spoken = describeElement(note, byId);
    assert.ok(spoken.startsWith('Yellow sticky note, “Ship'), spoken);
  });

  it('describes arrows by their ends and label', () => {
    assert.equal(describeArrowEnd('t1', byId), '“Heading”');
    assert.equal(describeArrowEnd('missing', byId), 'unknown');
    const spoken = describeElement(arrow, byId);
    assert.match(spoken, /^Arrow from .* to “Heading”, “leads to”$/);
  });

  it('describes sections with their title and item count', () => {
    assert.match(describeElement(section, byId), /^Section, “Q3”, \d+ items?$/);
  });

  it('labels text edit actions', () => {
    assert.equal(editTextActionLabel(note), 'Edit sticky note text');
    assert.equal(editTextActionLabel(section), 'Edit section title');
    assert.equal(editTextActionLabel(text), 'Edit text');
  });
});

describe('boardListItemProps', () => {
  it('adds the position when known', () => {
    assert.deepEqual(boardListItemProps('Note', 2, 5), { role: 'listitem', 'aria-label': 'Note, 2 of 5', 'aria-posinset': 2, 'aria-setsize': 5 });
    assert.deepEqual(boardListItemProps('Note'), { role: 'listitem', 'aria-label': 'Note' });
  });
});

describe('texts showing a placeholder', () => {
  it('are spoken as empty, with the hint quoted', () => {
    const hinted: TextElement = { ...text, text: ' ', size: 'large', placeholder: 'First idea' };
    assert.equal(describeElement(hinted, byId), 'Large text, empty, hint “First idea”');
    assert.equal(placeholderNeedsDescription('First idea'), false);
  });

  it('cut a long hint to 40 characters and give the whole of it as a description', () => {
    const long = 'Write the first thing that comes to mind about the launch';
    const spoken = describeElement({ ...text, text: '', size: 'body', placeholder: long }, byId);
    assert.match(spoken, /^Text, empty, hint “.{37}…”$/u);
    assert.equal(placeholderNeedsDescription(long), true);
  });
});

describe('struck and underlined words', () => {
  it('says which stretches are struck through and which underlined', () => {
    assert.equal(describeLineMarks({ ...note, text: '~~old plan~~ and ~~draft~~, <u>today</u>' }), 'Struck through: “old plan, draft”. Underlined: “today”.');
    assert.equal(describeLineMarks({ ...text, text: 'a <u>b</u>\n<u>c</u>' }), 'Underlined: “b, c”.');
    assert.equal(describeLineMarks({ ...note, text: '~~gone~~' }), 'Struck through: “gone”.');    const mention = { ...note, text: '~~see [@Old name](https://example.com/p)~~' };
    assert.equal(describeLineMarks(mention, (href) => (href === 'https://example.com/p' ? 'Roadmap' : undefined)), 'Struck through: “see @Roadmap”.');
    assert.equal(describeLineMarks(mention), 'Struck through: “see @Old name”.');
  });

  it('says nothing for plain text, typed tildes or items without such text', () => {
    assert.equal(describeLineMarks(note), undefined);
    assert.equal(describeLineMarks({ ...note, text: 'a ~~ b' }), undefined);
    assert.equal(describeLineMarks({ ...section, text: '~~Q3~~' }), undefined);
  });
});
