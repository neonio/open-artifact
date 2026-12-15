import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyOps,
  blocksFromJson,
  blocksToMarkdown,
  type Block,
  type DocState,
  docToJson,
  docXml,
  CELL_FILLS,
  isFontSize,
  lightTextOn,
  parseMarkdown,
  Refusal,
  type Session,
  shapeProblems,
  storedBlockStyle,
} from '../src/index.ts';

const idsFor = (session: Session) => ({ take: () => `${session.sess}.${session.next++}` });
const docOf = (markdown: string, sess = 's0000000001'): { doc: DocState; session: Session } => {
  const session: Session = { sess, next: 1 };
  return { doc: { rev: 1, blocks: parseMarkdown(markdown, idsFor(session)) }, session };
};
const charsOf = (block: Block) => block.inline!.map(item => item.id);
const refusal = (run: () => unknown): Refusal => {
  try {
    run();
  } catch (error) {
    assert.ok(error instanceof Refusal, String(error));
    return error;
  }
  assert.fail('expected a refusal');
};

test('font sizes run from 1 to 400 in half points, written plainly', () => {
  for (const good of ['1', '10.5', '11', '400']) assert.ok(isFontSize(good), good);
  for (const bad of ['0', '0.5', '400.5', '401', '01', '1.0', '1e2', '10.25', 11, '']) assert.ok(!isFontSize(bad), String(bad));
});

test('size, font and baseline wrap the runs in the view and keep their values in the JSON', () => {
  const { doc, session } = docOf('Hello world');
  const chars = charsOf(doc.blocks[0]!);
  const result = applyOps(
    doc,
    [
      { op: 'format', target: { kind: 'chars', range: [chars[0], chars[4]] }, add: [{ type: 'fontSize', attrs: { size: '18' } }, { type: 'fontFamily', attrs: { font: 'georgia' } }] },
      { op: 'format', target: { kind: 'chars', range: [chars[4], chars[4]] }, add: [{ type: 'baseline', shift: 'super' }, { type: 'bold' }] },
    ],
    session,
    { guards: true },
  );
  const xml = docXml(result.doc);
  assert.match(xml, /<fontSize size='18'><fontFamily font='georgia'><t id='[^']+'>Hell<\/t><baseline shift='super'><t id='[^']+' marks='bold'>o<\/t><\/baseline><\/fontFamily><\/fontSize>/);
  const json = JSON.stringify(docToJson(result.doc));
  assert.match(json, /"type":"fontSize","attrs":\{"size":"18"\}/);
  assert.match(json, /"type":"baseline","attrs":\{"shift":"super"\}/);
});

test('a style value out of range is refused with the attribute it names', () => {
  const { doc, session } = docOf('Hello');
  const chars = charsOf(doc.blocks[0]!);
  const cases: [unknown, string, RegExp][] = [
    [{ type: 'fontSize', size: '401' }, 'size', /^size takes a value from "1" to "400" in half-point steps$/],
    [{ type: 'fontFamily', font: 'comic' }, 'font', /^font takes one of sans, serif, mono, arial, courier, georgia, helvetica, times or verdana$/],
    [{ type: 'baseline', shift: 'up' }, 'shift', /^shift takes super or sub$/],
  ];
  for (const [spec, attr, message] of cases) {
    const error = refusal(() => applyOps(doc, [{ op: 'format', target: { kind: 'chars', range: [chars[0], chars[1]] }, add: [spec] }], session, { guards: true }));
    assert.equal(error.code, 'bad_op');
    assert.deepEqual(error.extra, { law: 'formatting_value', attr });
    assert.match(error.message, message);
    assert.equal(error.opIndex, 0);
  }
});

test('paragraph styles are checked, cleared with null and kept off other blocks', () => {
  const { doc, session } = docOf('One\n\n- item');
  const [paragraph, list] = doc.blocks;
  const set = (target: string, attrs: Record<string, unknown>) => ({ op: 'set', target: { kind: 'blocks', ids: [target] }, attrs });
  const styled = applyOps(doc, [set(paragraph!.id, { indent: 36, lineSpacing: 150, spaceAfter: 12, align: 'justify' })], session, { guards: true }).doc;
  assert.deepEqual(styled.blocks[0]!.attrs, { indent: 36, lineSpacing: 150, spaceAfter: 12, align: 'justify' });
  const cleared = applyOps(styled, [set(paragraph!.id, { indent: 0, align: null })], session, { guards: true }).doc;
  assert.deepEqual(cleared.blocks[0]!.attrs, { lineSpacing: 150, spaceAfter: 12 });

  const range = refusal(() => applyOps(doc, [set(paragraph!.id, { lineSpacing: 20 })], session, { guards: true }));
  assert.equal(range.message, 'lineSpacing takes an integer from 50 to 400, or null to clear it');
  assert.deepEqual(range.extra, { law: 'formatting_value', attr: 'lineSpacing' });
  const choice = refusal(() => applyOps(doc, [set(paragraph!.id, { align: 'middle' })], session, { guards: true }));
  assert.equal(choice.message, 'align takes left or center or right or justify, or null to clear it');

  assert.equal(refusal(() => applyOps(doc, [set(list!.id, { indent: 10 })], session, { guards: true })).code, 'bad_target');
  assert.equal(refusal(() => applyOps(doc, [set(paragraph!.id, { borders: 'none' })], session, { guards: true })).message, 'borders belongs to a table');
});

test('a table takes its own alignment and borders; a paragraph in a cell aligns itself', () => {
  const { doc, session } = docOf('| A | B |\n| --- | --- |\n| 1 | 2 |');
  const table = doc.blocks[0]!;
  const cellParagraph = table.children![0]!.children![0]!.children![0]!;
  const result = applyOps(
    doc,
    [
      { op: 'set', target: { kind: 'blocks', ids: [table.id] }, attrs: { align: 'center', borders: 'horizontal' } },
      { op: 'set', target: { kind: 'blocks', ids: [cellParagraph.id] }, attrs: { align: 'right' } },
    ],
    session,
    { guards: true },
  ).doc;
  assert.deepEqual(result.blocks[0]!.attrs, { align: 'center', borders: 'horizontal' });
  assert.equal(result.blocks[0]!.children![0]!.children![0]!.children![0]!.attrs?.align, 'right');
  assert.equal(result.blocks[0]!.children![0]!.children![0]!.attrs?.align, undefined);
  const bad = refusal(() => applyOps(doc, [{ op: 'set', target: { kind: 'blocks', ids: [table.id] }, attrs: { align: 'justify' } }], session, { guards: true }));
  assert.equal(bad.message, 'align takes left or center or right, or null to clear it');
});

test('full page width is kept on a table the page stretched, but the agent cannot set it', () => {
  const { doc, session } = docOf('| A | B |\n| --- | --- |\n| 1 | 2 |');
  const table = doc.blocks[0]!;
  assert.equal(storedBlockStyle('table', 'align', 'full'), 'full');
  assert.equal(storedBlockStyle('paragraph', 'align', 'full'), undefined);
  const bad = refusal(() => applyOps(doc, [{ op: 'set', target: { kind: 'blocks', ids: [table.id] }, attrs: { align: 'full' } }], session, { guards: true }));
  assert.equal(bad.message, 'align takes left or center or right, or null to clear it');
  const fullTable = { type: 'table', attrs: { align: 'full' }, content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [{ type: 'paragraph' }] }] }] };
  const insert = { op: 'insert', target: { kind: 'blocks', ids: [table.id] }, side: 'after', source: { as: 'blocks', content: [fullTable] } };
  assert.equal(refusal(() => applyOps(doc, [insert], session, { guards: true })).message, bad.message);
  // The page's own writes keep it.
  const set = applyOps(doc, [{ op: 'set', target: { kind: 'blocks', ids: [table.id] }, attrs: { align: 'full' } }], session);
  assert.equal(set.doc.blocks[0]!.attrs!.align, 'full');
  const inserted = applyOps(doc, [insert], session);
  assert.equal(inserted.doc.blocks[1]!.attrs!.align, 'full');
  const stretched: DocState = { ...doc, blocks: [{ ...table, attrs: { align: 'full' } }] };
  assert.match(docXml(stretched), /<table[^>]* align='full'/);
});

test('a figure is a picture and caption paragraphs; anything else is refused', () => {
  const session: Session = { sess: 'f0000000001', next: 1 };
  const ids = idsFor(session);
  const blocks = blocksFromJson(
    [
      {
        type: 'figure',
        content: [
          { type: 'paragraph', content: [{ type: 'media', attrs: { src: 'blob/abc', alt: 'A chart' } }] },
          { type: 'paragraph', content: [{ type: 'text', text: 'Figure 1. Sales' }] },
        ],
      },
    ],
    ids,
  );
  assert.equal(blocks[0]!.type, 'figure');
  assert.deepEqual(shapeProblems(blocks), []);
  assert.match(blocksToMarkdown(blocks), /Figure 1\. Sales/);

  const doc: DocState = { rev: 1, blocks: parseMarkdown('Just text\n\nCaption', ids) };
  const wrapIt = { op: 'wrap', target: { kind: 'blocks', ids: doc.blocks.map(block => block.id) }, in: { type: 'figure' } };
  const error = refusal(() => applyOps(doc, [wrapIt], session, { guards: true }));
  assert.equal(error.code, 'shape_mismatch');
  assert.match(error.message, /A figure starts with a paragraph containing an image or an embed/);

  const pictured: DocState = { rev: 1, blocks: [...blocksFromJson([{ type: 'paragraph', content: [{ type: 'media', attrs: { src: 'blob/abc' } }] }], ids), ...parseMarkdown('Caption', ids)] };
  const wrapped = applyOps(pictured, [{ ...wrapIt, target: { kind: 'blocks', ids: pictured.blocks.map(block => block.id) } }], session, { guards: true }).doc;
  assert.equal(wrapped.blocks.length, 1);
  assert.equal(wrapped.blocks[0]!.type, 'figure');
  assert.match(docXml(wrapped), /^<doc rev='2' complete='1'><figure id='[^']+'><paragraph/);
});

test('a split names the new half: a heading tail, a paragraph after a heading, a plain cut', () => {
  const { doc, session } = docOf('Title');
  const heading = doc.blocks[0]!;
  heading.attrs = { heading: 2, indent: 20, lineSpacing: 120, spaceBefore: 6, spaceAfter: 6, align: 'center' };
  const chars = charsOf(heading);
  const split = (at: string, tail?: unknown) => ({ op: 'split', target: { kind: 'chars', range: [at, at] }, side: 'after', ...(tail === undefined ? {} : { tail }) });

  const atEnd = applyOps(doc, [split(chars[4]!)], session).doc;
  assert.deepEqual(atEnd.blocks[1]!.attrs, { indent: 20, lineSpacing: 120, align: 'center' });

  const inside = applyOps(doc, [split(chars[1]!)], session).doc;
  assert.deepEqual(inside.blocks[1]!.attrs, heading.attrs);

  const named = applyOps(doc, [split(chars[4]!, { type: 'heading', attrs: { level: 3, spaceAfter: 4 } })], session).doc;
  assert.deepEqual(named.blocks[1]!.attrs, { indent: 20, lineSpacing: 120, align: 'center', spaceAfter: 4, heading: 3 });

  const code = applyOps(doc, [split(chars[4]!, { type: 'codeBlock' })], session).doc;
  assert.equal(code.blocks[1]!.type, 'codeBlock');
  assert.equal(code.blocks[1]!.attrs, undefined);

  const plain = docOf('Body');
  plain.doc.blocks[0]!.attrs = { spaceBefore: 8, spaceAfter: 8 };
  const after = applyOps(plain.doc, [split(charsOf(plain.doc.blocks[0]!)[3]!)], plain.session).doc;
  assert.deepEqual(after.blocks[1]!.attrs, { spaceBefore: 8, spaceAfter: 8 });

  const bad = refusal(() => applyOps(doc, [split(chars[4]!, { indent: 999 })], session));
  assert.deepEqual(bad.extra, { law: 'formatting_value', attr: 'indent' });
});

test('a style in content coming in is checked like one in a format', () => {
  const session: Session = { sess: 'g0000000001', next: 1 };
  assert.throws(() => blocksFromJson([{ type: 'paragraph', attrs: { spaceBefore: 300 }, content: [] }], idsFor(session)), /spaceBefore takes an integer from 0 to 200/);
  const [paragraph] = blocksFromJson([{ type: 'paragraph', attrs: { spaceBefore: 30 }, content: [{ type: 'text', text: 'x', marks: [{ type: 'fontSize', attrs: { size: '9' } }] }] }], idsFor(session));
  assert.equal(paragraph!.attrs?.spaceBefore, 30);
  assert.equal(paragraph!.inline![0]!.marks?.fontSize, '9');
});

test('a format on one paragraph or heading id marks all its words', () => {
  const { doc, session } = docOf('# Title\n\nOverdue items\n\n| a |\n| --- |\n| 1 |');
  const [heading, paragraph, table] = doc.blocks;
  const result = applyOps(doc, [{ op: 'format', target: { kind: 'blocks', ids: [paragraph!.id] }, add: [{ type: 'bold' }] }], session, { guards: true });
  assert.match(blocksToMarkdown(result.doc.blocks), /\*\*Overdue items\*\*/);
  assert.equal(refusal(() => applyOps(doc, [{ op: 'format', target: { kind: 'blocks', ids: [heading!.id, paragraph!.id] }, add: [{ type: 'bold' }] }], session, { guards: true })).code, 'bad_target');
  assert.equal(refusal(() => applyOps(doc, [{ op: 'format', target: { kind: 'blocks', ids: [table!.id] }, add: [{ type: 'bold' }] }], session, { guards: true })).code, 'bad_target');
});

test('a highlight keeps its colour from the op to the page and back', () => {
  const { doc, session } = docOf('Hello world');
  const chars = charsOf(doc.blocks[0]!);
  const result = applyOps(doc, [{ op: 'format', target: { kind: 'chars', range: [chars[0], chars[4]] }, add: [{ type: 'highlight', color: 'Green' }] }], session, { guards: true });
  const json = docToJson(result.doc);
  assert.match(JSON.stringify(json), /"type":"highlight","attrs":\{"color":"green"\}/);
  assert.equal(blocksFromJson((json as { content: unknown }).content, idsFor(session))[0]!.inline![0]!.marks?.highlight, 'green');
  const yellow = applyOps(doc, [{ op: 'format', target: { kind: 'chars', range: [chars[0], chars[4]] }, add: [{ type: 'highlight', color: 'yellow' }] }], session, { guards: true });
  assert.match(JSON.stringify(docToJson(yellow.doc)), /\{"type":"highlight"\}/);
  assert.equal(refusal(() => applyOps(doc, [{ op: 'format', target: { kind: 'chars', range: [chars[0], chars[4]] }, add: [{ type: 'highlight', color: 'orange' }] }], session, { guards: true })).code, 'bad_op');
});

test('words turn light on a dark cell fill and stay dark on every colour of the menu', () => {
  assert.deepEqual(CELL_FILLS.map(fill => fill.name), ['Gray', 'Red', 'Orange', 'Yellow', 'Green', 'Teal', 'Blue', 'Purple', 'Pink']);
  for (const fill of CELL_FILLS) assert.equal(lightTextOn(fill.value), false, fill.name);
  assert.equal(lightTextOn('#000080'), true);
  assert.equal(lightTextOn('#1f1e1d'), true);
  assert.equal(lightTextOn('#ffff00'), false);
  assert.equal(lightTextOn('#777777'), false);
  assert.equal(lightTextOn('#666666'), true);
  assert.equal(lightTextOn('navy'), false);
});

test('the colours only the page offers are kept from the page and refused from the agent', () => {
  const { doc, session } = docOf('Hello world');
  const chars = charsOf(doc.blocks[0]!);
  const range = { kind: 'chars', range: [chars[0], chars[4]] };
  const page = applyOps(doc, [{ op: 'format', target: range, add: [{ type: 'textColor', color: 'grey' }, { type: 'highlight', color: 'teal' }] }], session);
  const marks = page.doc.blocks[0]!.inline![0]!.marks;
  assert.equal(marks?.textColor, 'grey');
  assert.equal(marks?.highlight, 'teal');
  const text = refusal(() => applyOps(doc, [{ op: 'format', target: range, add: [{ type: 'textColor', color: 'orange' }] }], session, { guards: true }));
  assert.equal(text.code, 'bad_op');
  assert.match(text.message, /red, yellow, green, teal or purple \(got "orange"\)/);
  assert.equal(refusal(() => applyOps(doc, [{ op: 'format', target: range, add: [{ type: 'highlight', color: 'red' }] }], session, { guards: true })).code, 'bad_op');
});

test('an agent writing words in a colour only the page offers is refused, in JSON or markdown', () => {
  const { doc, session } = docOf('Hello world');
  const at = { target: { kind: 'blocks', ids: [doc.blocks[0]!.id] }, side: 'after' };
  const json = { as: 'blocks', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Warm', marks: [{ type: 'textColor', attrs: { color: 'pink' } }] }] }] };
  for (const source of [json, { as: 'markdown', content: '<span data-text-color="orange">Warm</span>' }]) {
    assert.equal(refusal(() => applyOps(doc, [{ op: 'insert', ...at, source }], session, { guards: true })).code, 'bad_op');
  }
  const kept = applyOps(doc, [{ op: 'insert', ...at, source: json }], session);
  assert.equal(kept.doc.blocks[1]!.inline![0]!.marks?.textColor, 'pink');
  const red = applyOps(doc, [{ op: 'insert', ...at, source: { as: 'markdown', content: '<span data-text-color="red">Warm</span>' } }], session, { guards: true });
  assert.equal(red.doc.blocks[1]!.inline![0]!.marks?.textColor, 'red');
});
