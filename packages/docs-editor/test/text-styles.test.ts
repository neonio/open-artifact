import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Node as PMNode } from 'prosemirror-model';
import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { schema } from '../src/editor/schema.ts';
import {
  alignAt,
  canIndentParagraphs,
  canOutdentParagraphs,
  lineSpacingAt,
  nextSize,
  setAlign,
  setLineSpacing,
  shiftAt,
  shiftRefused,
  spaceOn,
  stepParagraphIndent,
  steppedIndent,
  toggleShift,
  toggleSpace,
  typedSize,
} from '../src/editor/text-styles.ts';

const { nodes } = schema;
const para = (text = '', attrs: Record<string, unknown> = {}) => nodes.paragraph!.create(attrs, text ? schema.text(text) : null);
const doc = (...blocks: PMNode[]) => nodes.doc!.create(null, blocks);
const list = (...items: string[]) =>
  nodes.list!.create(
    null,
    items.map(text => nodes.listItem!.create(null, para(text))),
  );
const select = (d: PMNode, from: number, to = from) => EditorState.create({ doc: d, selection: TextSelection.create(d, from, to) });

function run(command: Command, state: EditorState): EditorState | null {
  let next: EditorState | null = null;
  command(state, tr => (next = state.apply(tr)));
  return next;
}

describe('font size', () => {
  it('reads a typed size, kept in the range and to half points', () => {
    assert.equal(typedSize('18'), 18);
    assert.equal(typedSize(' 10.3 '), 10.5);
    assert.equal(typedSize('10,3'), 10.5);
    assert.equal(typedSize('１８'), 18);
    assert.equal(typedSize('0'), 1);
    assert.equal(typedSize('401'), 400);
    assert.equal(typedSize('18pt'), null);
    assert.equal(typedSize('.5'), null);
    assert.equal(typedSize(''), null);
  });

  it('steps along the sizes, and by one past their ends', () => {
    assert.equal(nextSize(12, 1), 14);
    assert.equal(nextSize(13, 1), 14);
    assert.equal(nextSize(12, -1), 11);
    assert.equal(nextSize(96, 1), 97);
    assert.equal(nextSize(6, -1), 5);
    assert.equal(nextSize(1, -1), 1);
  });
});

describe('raised and lowered text', () => {
  it('superscript and subscript replace each other, and toggle off', () => {
    const state = select(doc(para('x2')), 2, 3);
    const raised = run(toggleShift('super'), state)!;
    assert.equal(shiftAt(select(raised.doc, 2, 3)), 'super');
    const lowered = run(toggleShift('sub'), select(raised.doc, 2, 3))!;
    assert.equal(shiftAt(select(lowered.doc, 2, 3)), 'sub');
    const plain = run(toggleShift('sub'), select(lowered.doc, 2, 3))!;
    assert.equal(shiftAt(select(plain.doc, 2, 3)), null);
  });

  it('code can’t be raised', () => {
    const code = doc(nodes.paragraph!.create(null, schema.text('ab', [schema.marks.code!.create()])));
    assert.equal(shiftRefused(select(code, 1, 2)), true);
    assert.equal(shiftRefused(select(doc(para('ab')), 1, 2)), false);
  });
});

describe('paragraph spacing and alignment', () => {
  it('body text is 1.5 unless set, and 1.5 stores nothing', () => {
    const state = select(doc(para('One')), 2);
    assert.equal(lineSpacingAt(state), 150);
    const double = run(setLineSpacing(200), state)!;
    assert.equal(double.doc.firstChild!.attrs.lineSpacing, 200);
    const back = run(setLineSpacing(150), select(double.doc, 2))!;
    assert.equal(back.doc.firstChild!.attrs.lineSpacing, null);
  });

  it('room before a paragraph goes on where missing, and off when all have it', () => {
    const d = doc(para('One', { spaceBefore: 6 }), para('Two'));
    const both = select(d, 2, 8);
    assert.equal(spaceOn(both, 'spaceBefore'), false);
    const on = run(toggleSpace('spaceBefore'), both)!;
    assert.deepEqual(
      [0, 1].map(index => on.doc.child(index).attrs.spaceBefore),
      [6, 6],
    );
    const off = run(toggleSpace('spaceBefore'), select(on.doc, 2, 8))!;
    assert.deepEqual(
      [0, 1].map(index => off.doc.child(index).attrs.spaceBefore),
      [null, null],
    );
  });

  it('left is the default and stores nothing', () => {
    const centered = run(setAlign('center'), select(doc(para('One')), 2))!;
    assert.equal(alignAt(select(centered.doc, 2)), 'center');
    const left = run(setAlign('left'), select(centered.doc, 2))!;
    assert.equal(left.doc.firstChild!.attrs.align, null);
  });
});

describe('paragraph indent', () => {
  it('steps to the next multiple of 36, up to 360', () => {
    assert.equal(steppedIndent(0, 1), 36);
    assert.equal(steppedIndent(20, 1), 36);
    assert.equal(steppedIndent(350, 1), 360);
    assert.equal(steppedIndent(360, 1), 360);
    assert.equal(steppedIndent(40, -1), 36);
    assert.equal(steppedIndent(36, -1), 0);
  });

  it('indents and outdents paragraphs, not list lines', () => {
    const state = select(doc(para('One')), 2);
    assert.equal(canOutdentParagraphs(state), false);
    const once = run(stepParagraphIndent(1), state)!;
    assert.equal(once.doc.firstChild!.attrs.indent, 36);
    const back = run(stepParagraphIndent(-1), select(once.doc, 2))!;
    assert.equal(back.doc.firstChild!.attrs.indent, null);
    assert.equal(canIndentParagraphs(select(doc(list('Item')), 4)), false);
  });
});
