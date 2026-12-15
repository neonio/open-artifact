import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Node as PMNode } from 'prosemirror-model';
import { type Command, EditorState, TextSelection } from 'prosemirror-state';
import { schema } from '../src/editor/schema.ts';
import { keepInToggleBody, openToggles, openTogglesOn, outdentInToggle, toggleEnter, togglesPlugin, toggleToggleList } from '../src/editor/toggles.ts';

const { nodes } = schema;
const para = (text = '') => nodes.paragraph!.create(null, text ? schema.text(text) : null);
const item = (attrs: Record<string, unknown>, ...blocks: PMNode[]) => nodes.listItem!.create(attrs, blocks);
const bullets = (...items: PMNode[]) => nodes.list!.create({ kind: 'bullet' }, items);
const doc = (...blocks: PMNode[]) => nodes.doc!.create(null, blocks);

/** A state with the caret at the first place whose text before it, in its line, is `before`, in the line saying `line`. */
function at(d: PMNode, line: string, offset = line.length, open: string[] = []): EditorState {
  let pos = -1;
  d.descendants((node, p) => {
    if (pos < 0 && node.type === nodes.paragraph && node.textContent === line) pos = p + 1 + offset;
    return pos < 0;
  });
  assert.ok(pos >= 0, `no line ${line}`);
  const state = EditorState.create({ doc: d, selection: TextSelection.create(d, pos), plugins: [togglesPlugin()] });
  return open.length ? state.apply(openTogglesOn(state.tr, open)) : state;
}

function run(command: Command, state: EditorState): EditorState | null {
  let next: EditorState | null = null;
  const ok = command(state, tr => (next = state.apply(tr)));
  return ok ? (next ?? state) : null;
}

/** The doc as nested arrays: [`toggle`|`item`, …lines] for items, the text for lines. */
const shape = (node: PMNode): unknown =>
  node.type === nodes.paragraph ? node.textContent : node.type === nodes.listItem ? [node.attrs.toggle ? 'toggle' : 'item', ...node.children.map(shape)] : node.children.map(shape);

describe('toggle keys', () => {
  const closed = () => doc(bullets(item({ toggle: true, bid: 't1' }, para('Risks'), para('Late vendor'))));

  it('Enter at the end of a closed toggle with a body adds a toggle after it, and keeps the body', () => {
    const next = run(toggleEnter, at(closed(), 'Risks'))!;
    assert.deepEqual(shape(next.doc), [[['toggle', 'Risks', 'Late vendor'], ['toggle', '']]]);
    assert.equal(next.selection.$from.parent.textContent, '');
    assert.equal(next.selection.$from.index(-2), 1);
  });

  it('Enter at the end of an open toggle goes on in its body', () => {
    const next = run(toggleEnter, at(closed(), 'Risks', 5, ['t1']))!;
    assert.deepEqual(shape(next.doc), [[['toggle', 'Risks', '', 'Late vendor']]]);
  });

  it('Enter in the middle of a closed toggle opens it and splits the line into its body', () => {
    const next = run(toggleEnter, at(closed(), 'Risks', 2))!;
    assert.deepEqual(shape(next.doc), [[['toggle', 'Ri', 'sks', 'Late vendor']]]);
    assert.ok(openToggles(next).has('t1'));
  });

  it('Enter on the empty last line of a body makes it a new toggle; an empty line in the middle stays', () => {
    const d = doc(bullets(item({ toggle: true, bid: 't1' }, para('Risks'), para('Late vendor'), para())));
    const next = run(toggleEnter, at(d, '', 0, ['t1']))!;
    assert.deepEqual(shape(next.doc), [[['toggle', 'Risks', 'Late vendor'], ['toggle', '']]]);
    const middle = doc(bullets(item({ toggle: true, bid: 't1' }, para('Risks'), para(), para('Late vendor'))));
    assert.deepEqual(shape(run(toggleEnter, at(middle, '', 0, ['t1']))!.doc), [[['toggle', 'Risks', '', '', 'Late vendor']]]);
  });

  it('Enter in a closed toggle with no body splits it into two toggles', () => {
    const d = doc(bullets(item({ toggle: true, bid: 't1' }, para('Risks'))));
    assert.deepEqual(shape(run(toggleEnter, at(d, 'Risks'))!.doc), [[['toggle', 'Risks'], ['toggle', '']]]);
  });

  it('leaves plain bullets and an empty toggle with nothing under it to the list', () => {
    assert.equal(run(toggleEnter, at(doc(bullets(item({}, para('One')))), 'One')), null);
    assert.equal(run(toggleEnter, at(doc(bullets(item({ toggle: true, bid: 't1' }, para()))), '', 0)), null);
  });

  it('an empty last bullet in a body leaves its list but not the toggle', () => {
    const d = doc(bullets(item({ toggle: true, bid: 't1' }, para('Risks'), bullets(item({}, para('One')), item({}, para())))));
    assert.deepEqual(shape(run(toggleEnter, at(d, '', 0, ['t1']))!.doc), [[['toggle', 'Risks', [['item', 'One']], '']]]);
  });

  it('Tab and ⌘[ in a body line do nothing; outdent in a body list with lines after it stays in the toggle', () => {
    const d = doc(bullets(item({ toggle: true, bid: 't1' }, para('Risks'), para('Late vendor'))));
    assert.ok(run(keepInToggleBody, at(d, 'Late vendor', 0, ['t1'])));
    assert.equal(run(keepInToggleBody, at(d, 'Risks', 0, ['t1'])), null);
    const listed = doc(bullets(item({ toggle: true, bid: 't1' }, para('Risks'), bullets(item({}, para('One'))), para('After'))));
    assert.deepEqual(shape(run(outdentInToggle, at(listed, 'One', 0, ['t1']))!.doc), [[['toggle', 'Risks', 'One', 'After']]]);
  });

  it('Toggle list on an empty line in a body makes a toggle inside it', () => {
    const d = doc(bullets(item({ toggle: true, bid: 't1' }, para('Risks'), para())));
    assert.deepEqual(shape(run(toggleToggleList, at(d, '', 0, ['t1']))!.doc), [[['toggle', 'Risks', [['toggle', '']]]]]);
  });
});
