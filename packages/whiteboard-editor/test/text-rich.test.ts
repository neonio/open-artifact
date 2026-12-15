/**
 * The formatted text editor's pure half (`elements/rich-text.ts`): stored
 * text → editor nodes → stored text round trips (over small fake nodes),
 * marks the browser makes, list shortcuts, typed arrows, plain-text paste,
 * copied text and web links.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ARROW_TEXT_TRANSFORM, TEXT_PROFILES, pastedFormattedText, type TextProfile } from '@openartifactsai/whiteboard-core';
import {
  buildEditorNodes,
  editorBlocks,
  fitTextToRoom,
  listShortcutOf,
  listShortcutStart,
  normalizeTextLinkUrl,
  planArrowInput,
  planPaste,
  plainCopyText,
  serializeEditorText,
  serializeNoteMarkdown,
  setListLines,
  storedTextCost,
  textListChoice,
  toggleBulletLines,
  visibleLinkHref,
  type RichNode,
  type RichNodeFactory,
} from '../src/elements/rich-text.ts';

/** A minimal node: what the round trip reads. */
class FakeNode implements RichNode {
  parentNode: FakeNode | null = null;
  readonly childNodes: FakeNode[] = [];
  readonly nodeType: number;
  readonly nodeName: string;
  readonly nodeValue: string | null;
  readonly attributes: Readonly<Record<string, string>>;
  constructor(nodeType: number, nodeName: string, nodeValue: string | null, attributes: Readonly<Record<string, string>> = {}) {
    this.nodeType = nodeType;
    this.nodeName = nodeName;
    this.nodeValue = nodeValue;
    this.attributes = attributes;
  }
  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null;
  }
}

const make: RichNodeFactory<FakeNode> = {
  element(tag, attributes, children) {
    const node = new FakeNode(1, tag.toUpperCase(), null, attributes);
    for (const child of children) {
      child.parentNode = node;
      node.childNodes.push(child);
    }
    return node;
  },
  text: (value) => new FakeNode(3, '#text', value),
};

/** Shorthand for hand-built editor content. */
const el = (tag: string, ...children: Array<FakeNode | string>): FakeNode =>
  make.element(
    tag,
    {},
    children.map((child) => (typeof child === 'string' ? make.text(child) : child)),
  );

/** The editing surface for stored text. */
function surface(text: string, profile: TextProfile): FakeNode {
  return make.element('div', { contenteditable: 'true' }, buildEditorNodes(editorBlocks(text, profile), make));
}

/** Stored text after a trip through the editor. */
function roundTrip(text: string, profile: TextProfile = TEXT_PROFILES.note): string {
  return serializeEditorText(surface(text, profile), profile);
}

test('struck and underlined words survive a trip through the editor', () => {
  for (const text of ['a ~~b~~ c', '<u>under</u> line', '~~<u>both</u>~~ and <u>one</u>', '~~**bold**~~ and <u>*it*</u>', '~~`code`~~ <u>[x](https://x.dev)</u>', '- ~~done~~\n- <u>next</u>'])
    assert.equal(roundTrip(text), text, text);
  assert.equal(roundTrip('**~~a~~**'), '~~**a**~~');
  assert.equal(roundTrip('*<u>it</u>*'), '<u>*it*</u>');
  assert.equal(roundTrip('~~a~~', TEXT_PROFILES.label), '~~a~~');
});

test('the editor draws struck words in <s> around <u>, and inside code and link chips', () => {
  const [line] = buildEditorNodes(editorBlocks('~~<u>a</u>~~ [x](https://x.dev)', TEXT_PROFILES.note), make);
  assert.equal(line?.childNodes[0]?.nodeName, 'S');
  assert.equal(line?.childNodes[0]?.childNodes[0]?.nodeName, 'U');
  const [chipLine] = buildEditorNodes(editorBlocks('<u>[x](https://x.dev)</u>', TEXT_PROFILES.note), make);
  assert.equal(chipLine?.childNodes[0]?.nodeName, 'A');
  assert.equal(chipLine?.childNodes[0]?.childNodes[0]?.nodeName, 'U');
});

test('underlines and strikes from pasted or browser-made markup are written as marks', () => {
  const styled = (style: string, words: string): FakeNode => make.element('span', { style }, [make.text(words)]);
  const root = el(
    'div',
    el('div', el('u', 'a'), ' ', el('strike', 'b'), ' ', el('del', 'c'), ' ', styled('text-decoration: underline', 'd'), ' ', styled('text-decoration: line-through', 'e')),
    el('div', make.element('u', { style: 'font-weight: bold' }, [make.text('f')])),
  );
  assert.equal(serializeNoteMarkdown(root, { lineMarks: true }), '<u>a</u> ~~b~~ ~~c~~ <u>d</u> ~~e~~\n<u>**f**</u>');
  assert.equal(serializeNoteMarkdown(root), 'a b c d e\n**f**');
});

test('a link\'s own underline style is not a mark, but an underline inside it is', () => {
  const link = (child: FakeNode): FakeNode => make.element('a', { contenteditable: 'false', 'data-href': 'https://x.dev', style: 'text-decoration: underline' }, [child]);
  assert.equal(serializeNoteMarkdown(el('div', el('div', link(make.text('x')))), { lineMarks: true }), '[x](https://x.dev)');
  assert.equal(serializeNoteMarkdown(el('div', el('div', link(el('u', 'x')))), { lineMarks: true }), '<u>[x](https://x.dev)</u>');
});

test('a mark leaves the spaces at the ends of what it marks', () => {
  assert.equal(serializeNoteMarkdown(el('div', el('div', 'a', el('u', ' b '), 'c')), { lineMarks: true }), 'a <u>b</u> c');
  assert.equal(serializeNoteMarkdown(el('div', el('div', el('s', 'a'), el('s', ' '), el('s', 'b'))), { lineMarks: true }), '~~a b~~');
});

test('typed tildes and tags stay as typed, kept apart by joiners', () => {
  const stored = serializeEditorText(el('div', el('div', 'see ~~this~~ and <u>that</u>')), TEXT_PROFILES.note);
  assert.equal(stored, 'see ~J~this~J~ and <Ju>that<J/u>'.replaceAll('J', '\u200c'));
  assert.equal(roundTrip(stored), stored);
  assert.deepEqual(
    editorBlocks(stored, TEXT_PROFILES.note).flatMap((block) => (block.kind === 'p' ? block.tokens : [])),
    [{ kind: 'text', text: 'see ~~this~~ and <u>that</u>' }],
  );
});

test('stored text survives a trip through the editor', () => {
  for (const text of [
    'plain words',
    '**bold** and *italic* and ***both***',
    'some `code` and a [link](https://example.com/a)',
    '- one\n- two\n  - nested\n    - deeper\n- three',
    '1. first\n2. second\n  1. inner',
    '3. starts at three\n4. four',
    'a paragraph\n- then a list\nthen text',
    'a\n\nb',
    '\\- not a list',
    '3\\. not a list',
    '\\*not italic\\* and a \\[bracket\\]',
    'an arrow → here',
  ]) {
    assert.equal(roundTrip(text), text, text);
  }
});

test('the editor shows lists as nested lists right after their item', () => {
  const root = surface('- a\n  - b\n- c', TEXT_PROFILES.note);
  const list = root.childNodes[0]!;
  assert.equal(list.nodeName, 'UL');
  assert.deepEqual(
    list.childNodes.map((node) => node.nodeName),
    ['LI', 'UL', 'LI'],
  );
  const numbered = surface('5. five\n6. six', TEXT_PROFILES.note).childNodes[0]!;
  assert.equal(numbered.getAttribute('start'), '5');
  assert.equal(surface('1. one', TEXT_PROFILES.note).childNodes[0]!.getAttribute('start'), null);
});

test('code and links are atomic chips; an empty line holds a break', () => {
  const root = surface('`x` [y](https://y.example)\n', TEXT_PROFILES.note);
  const [code, , link] = root.childNodes[0]!.childNodes;
  assert.equal(code!.nodeName, 'CODE');
  assert.equal(code!.getAttribute('contenteditable'), 'false');
  assert.equal(link!.nodeName, 'A');
  assert.equal(link!.getAttribute('data-href'), 'https://y.example');
  assert.equal(surface('', TEXT_PROFILES.note).childNodes[0]!.childNodes[0]!.nodeName, 'BR');
});

test('marks the browser makes become Markdown', () => {
  const root = el('div', el('div', 'a ', el('b', 'bold'), ' and ', el('i', 'it'), ' and ', el('strong', el('em', 'both'))));
  assert.equal(serializeEditorText(root, TEXT_PROFILES.note), 'a **bold** and *it* and ***both***');
  // Spaces inside a mark move outside it; an empty mark is dropped.
  assert.equal(serializeEditorText(el('div', el('div', 'x', el('b', ' y '), 'z', el('i', ''))), TEXT_PROFILES.note), 'x **y** z');
  // A bold span from inline styles.
  const span = make.element('span', { style: 'font-weight: bold;' }, [make.text('heavy')]);
  assert.equal(serializeEditorText(el('div', el('div', span)), TEXT_PROFILES.note), '**heavy**');
});

test('browser line breaks, paragraphs and list items become lines', () => {
  assert.equal(serializeEditorText(el('div', 'one', el('br'), 'two'), TEXT_PROFILES.note), 'one\ntwo');
  assert.equal(serializeEditorText(el('div', el('div', 'one'), el('div', el('br')), el('div', 'two')), TEXT_PROFILES.note), 'one\n\ntwo');
  assert.equal(serializeEditorText(el('div', el('ol', el('li', 'a'), el('li', 'b')), el('div', 'c')), TEXT_PROFILES.note), '1. a\n2. b\nc');
  // A paragraph that reads like a list keeps its marker escaped; trailing empty items go.
  assert.equal(serializeEditorText(el('div', el('div', '- dash')), TEXT_PROFILES.note), '\\- dash');
  assert.equal(serializeEditorText(el('div', el('ul', el('li', 'a'), el('li', el('br')))), TEXT_PROFILES.note), '- a');
  // Nesting deeper than a level below its parent is pulled in.
  assert.equal(serializeEditorText(el('div', el('ul', el('li', 'a'), el('ul', el('ul', el('li', 'b'))))), TEXT_PROFILES.note), '- a\n  - b');
});

test('without lists, list items are plain lines', () => {
  assert.equal(serializeNoteMarkdown(el('div', el('ul', el('li', 'a'))), { lists: false }), 'a');
});

test('one-line fields join lines and labels keep plain characters', () => {
  assert.equal(roundTrip('one\ntwo', TEXT_PROFILES.title), 'one two');
  assert.equal(serializeEditorText(el('div', el('div', 'one'), el('div', 'two')), TEXT_PROFILES.title), 'one two');
  assert.equal(roundTrip('a*b* [c](https://c.example)', TEXT_PROFILES.label), 'a*b* [c](https://c.example)');
  assert.equal(serializeEditorText(el('div', el('div', 'x', el('b', 'y'))), TEXT_PROFILES.label), 'x**y**');
});

test('list shortcuts', () => {
  assert.equal(listShortcutOf('- '), 'ul');
  assert.equal(listShortcutOf('* '), 'ul');
  assert.equal(listShortcutOf('1. '), 'ol');
  assert.equal(listShortcutOf('1.\u00A0'), 'ol');
  assert.equal(listShortcutOf('2. '), null);
  assert.equal(listShortcutOf('-'), null);
  assert.equal(listShortcutOf('# '), null);
  assert.equal(listShortcutOf('2. ', true), 'ol');
  assert.equal(listShortcutOf('• ', true), 'ul');
  assert.equal(listShortcutOf('  - ', true), 'ul');
  assert.equal(listShortcutStart('7. '), 7);
  assert.equal(listShortcutStart('- '), 1);
});

test('the bullets shortcut on a whole text', () => {
  assert.equal(toggleBulletLines('a\n\n  b'), '- a\n\n- b');
  assert.equal(toggleBulletLines('- a\n  1. b\nc'), '- a\n  - b\n- c');
  assert.equal(toggleBulletLines('- a\n  - b'), 'a\nb');
  assert.equal(toggleBulletLines('[x](https://x.example)'), '- [x](https://x.example)');
  assert.equal(toggleBulletLines(''), '');
});

test('the list picker ignores blank lines and checks nested items for a mixed list', () => {
  assert.equal(textListChoice(''), 'none');
  assert.equal(textListChoice('\\- literal\nwords'), 'none');
  assert.equal(textListChoice('- first\n\n• second\n  * nested'), 'ul');
  assert.equal(textListChoice('3. first\n  1. nested\n4. second'), 'ol');
  assert.equal(textListChoice('- first\n  1. nested'), null);
  assert.equal(textListChoice('heading\n- first'), null);
});

test('whole-list choices preserve chips, marks, nesting and blank lines', () => {
  const mixed = '**first**\n- [link](https://example.com)\n  - `code`\n  - next\n- last\n  - nested\n\nend';
  const numbered = '1. **first**\n2. [link](https://example.com)\n  1. `code`\n  2. next\n3. last\n  1. nested\n\n4. end';
  const bullets = '- **first**\n- [link](https://example.com)\n  - `code`\n  - next\n- last\n  - nested\n\n- end';
  const plain = '**first**\n[link](https://example.com)\n`code`\nnext\nlast\nnested\n\nend';
  assert.equal(setListLines(mixed, 'ol'), numbered);
  assert.equal(setListLines(numbered, 'ul'), bullets);
  assert.equal(setListLines(bullets, 'ul'), bullets);
  assert.equal(setListLines(bullets, 'none'), plain);
  assert.equal(setListLines('7. first\n- second', 'ol'), '7. first\n8. second');
  assert.equal(setListLines('- - literal\n1. 3. also literal', 'none'), '\\- literal\n3\\. also literal');
  for (const text of [numbered, bullets, plain]) assert.equal(roundTrip(text), text);
});

test('typed arrows are drawn in two undo steps', () => {
  const plan = planArrowInput({ before: 'a -', lead: '', line: 'a -' }, { typed: '>', deleting: false }, null);
  assert.deepEqual(plan.steps, [
    [1, '-\u200C>'],
    [3, '→'],
  ]);
  assert.equal(plan.made?.raw, '->');
  assert.equal(plan.made?.drawn, '→');
  // Nothing to draw.
  assert.deepEqual(planArrowInput({ before: 'a', lead: '', line: 'a' }, { typed: '>', deleting: false }, null).steps, []);
  // Not in right-to-left text.
  assert.deepEqual(planArrowInput({ before: 'שלום -', lead: '', line: 'שלום -' }, { typed: '>', deleting: false }, null).steps, []);
  // Not across runs (the lead ends with a run separator).
  assert.deepEqual(planArrowInput({ before: '', lead: '-\uFDD5', line: '-' }, { typed: '>', deleting: false }, null).steps, []);
});

test('a drawn arrow grows, gives way or comes apart', () => {
  const left = { raw: '<-', drawn: '←', rule: ARROW_TEXT_TRANSFORM };
  const grown = planArrowInput({ before: '←', lead: '', line: '←' }, { typed: '>', deleting: false }, left);
  assert.deepEqual(grown.steps, [
    [1, '<\u200C-\u200C>'],
    [5, '←→'],
  ]);
  const right = { raw: '->', drawn: '→', rule: ARROW_TEXT_TRANSFORM };
  assert.deepEqual(planArrowInput({ before: '→', lead: '', line: '→' }, { typed: '>', deleting: false }, right).steps, [[1, '->>']]);
  assert.deepEqual(planArrowInput({ before: '→', lead: '', line: '→' }, { typed: null, deleting: true }, right).steps, [[1, '-\u200C>']]);
  // Backspace after a kept-apart arrow takes its joiner too.
  assert.deepEqual(planArrowInput({ before: 'x-\u200C>', lead: '', line: 'x-\u200C>' }, { typed: null, deleting: true }, null).steps, [[3, '-']]);
});

test('pasted text is cut to the room left, as stored', () => {
  assert.equal(storedTextCost('a*b', TEXT_PROFILES.note), 4);
  assert.equal(storedTextCost('a*b', TEXT_PROFILES.label), 3);
  assert.equal(fitTextToRoom('ab*cd', 3, TEXT_PROFILES.note), 'ab');
  assert.equal(fitTextToRoom('😀😀', 1, TEXT_PROFILES.note), '😀');

  const lists = planPaste('- a\r\n- b', TEXT_PROFILES.note, 100, true);
  assert.equal(lists.text, '- a\n- b');
  assert.equal(lists.blocks?.[0]?.kind, 'ul');
  assert.equal(lists.cut, false);

  const words = planPaste('x -> y', TEXT_PROFILES.note, 100, false);
  assert.equal(words.text, 'x → y');
  assert.equal(words.blocks, undefined);

  // A single list line typed into a line keeps its marker as text.
  assert.equal(planPaste('- a', TEXT_PROFILES.note, 100, false).blocks, undefined);
  assert.equal(planPaste('- a', TEXT_PROFILES.note, 100, true).blocks?.[0]?.kind, 'ul');

  const title = planPaste('one\ntwo  three', TEXT_PROFILES.title, 100, true);
  assert.equal(title.text, 'one two  three');
  assert.equal(title.blocks, undefined);

  const cut = planPaste('abcdef', TEXT_PROFILES.note, 3, true);
  assert.equal(cut.text, 'abc');
  assert.equal(cut.cut, true);
});

test('copied text loses link syntax and arrow joiners', () => {
  assert.equal(plainCopyText('[a](https://a.example)'), '[a] (https://a.example)');
  assert.equal(plainCopyText('-\u200C> x'), '-> x');
});

test('web links typed into the link field', () => {
  assert.equal(normalizeTextLinkUrl('example.com'), 'https://example.com');
  assert.equal(normalizeTextLinkUrl('  HTTP://Example.com/a  '), 'http://Example.com/a');
  assert.equal(normalizeTextLinkUrl('https://example.com/a(b)'), 'https://example.com/a%28b%29');
  assert.equal(normalizeTextLinkUrl('javascript://alert(1)'), null);
  assert.equal(normalizeTextLinkUrl('ftp://example.com'), null);
  assert.equal(normalizeTextLinkUrl('https://user:pw@example.com'), null);
  assert.equal(normalizeTextLinkUrl('https://example.com.'), null);
  assert.equal(normalizeTextLinkUrl('two words'), null);
  // Text that cannot be an address is not given https://.
  assert.equal(normalizeTextLinkUrl('hello'), null);
  assert.equal(normalizeTextLinkUrl('me@example.com'), null);
  assert.equal(normalizeTextLinkUrl('mailto@x.com/path'), null);
  assert.equal(normalizeTextLinkUrl('localhost:3000'), 'https://localhost:3000');
  assert.equal(normalizeTextLinkUrl('intranet/wiki'), 'https://intranet/wiki');
  assert.equal(normalizeTextLinkUrl('docs.example.com/a?b'), 'https://docs.example.com/a?b');
  // A section of the board still links as one.
  assert.equal(normalizeTextLinkUrl('#element=n1'), '#element=n1');
  assert.equal(normalizeTextLinkUrl(''), null);
  assert.equal(normalizeTextLinkUrl(`https://example.com/${'a'.repeat(2048)}`), null);
  assert.equal(visibleLinkHref('https://a‮b'), 'https://a\uFFFDb');
});

test('a list pasted from another app nests as it did there, as deep as lists go', () => {
  const html = '<ul><li>a<ul><li>b<ul><li>c<ul><li>d<ul><li>e<ul><li>f</li></ul></li></ul></li></ul></li></ul></li></ul></li></ul>';
  const stored = pastedFormattedText('a\nb\nc\nd\ne\nf', html) ?? '';
  const depths: string[] = [];
  const walk = (list: { items: { tokens: { text: string }[]; lists: unknown[] }[] }, depth: number): void => {
    for (const item of list.items) {
      depths.push(`${depth}:${item.tokens.map((token) => token.text).join('')}`);
      for (const inner of item.lists) walk(inner as typeof list, depth + 1);
    }
  };
  const [list] = editorBlocks(stored, TEXT_PROFILES.note);
  assert.equal(list?.kind, 'ul');
  if (list?.kind === 'ul') walk(list, 0);
  // Lists nest five levels deep; deeper items stay at the deepest.
  assert.deepEqual(depths, ['0:a', '1:b', '2:c', '3:d', '4:e', '4:f']);
});
