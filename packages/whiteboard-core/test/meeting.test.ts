
import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { composeBoard, decomposeBoard, parseBoardContent, type Board, type BoardElement, type DocumentValue } from '../src/index.ts';

const example = () => new Map<string, DocumentValue>([
  ['board/inks', { colors: {} }],
  ['board/meta', { v: 1, title: 'Roadmap', order: ['hand'] }],
  ['elements/hand', { type: 'note', x: 50, y: 160, w: 200, h: 180, color: 'yellow', text: 'Keep me', tilt: 0 }],
  ['layout/10', { at: '2026-07-02T01:10:00Z', stops: [{ id: 'a', title: 'Scope', blocks: [
    { form: 'flow', items: [{ id: 'p', text: 'Draft' }, { id: 'q', text: 'Review' }, { id: 'r', text: 'Send' }] },
  ] }], decided: ['Go ahead'], next: ['Send today'] }],
  ['layout/2', { cover: { title: 'Summer plans' }, names: ['Lee', '\u5c0f\u654f'], stops: [{ id: 'a', title: 'Old', says: 'What can we finish?' }] }],
]);
function read(records: Map<string, DocumentValue>): Board {
  const { content, title } = composeBoard(records);
  return { title, content: parseBoardContent(content) };
}

const words = (elements: BoardElement[]) => elements.flatMap(el => 'text' in el ? [el.text] : []);

describe('meeting sections', () => {
  it('applies numbered updates in order and stores editable boxes below existing items', () => {
    const records = example();
    const board = read(records);
    const items = board.content.elements;
    assert.equal(items[0]?.id, 'hand');
    assert.equal(items.filter(item => item.type === 'arrow').length, 2);
    assert.ok(items.some(el => el.type === 'container' && el.text === 'Scope' && el.y > 340));
    assert.ok(items.some(el => el.type === 'shape' && el.text === 'Review'));
    assert.match(words(items).join(' '), /Summer plans.*Lee.*\u5c0f\u654f.*Scope.*What can we finish.*Decisions.*Go ahead.*Next steps.*Send today/);
    const saved = decomposeBoard(board, records);
    assert.ok(saved.has('board/layout'));
    assert.strictEqual(saved.get('layout/2'), records.get('layout/2'));
    assert.deepEqual(read(saved), board);
  });
  it('protects a moved and edited card and a deleted one while refreshing the rest', () => {
    const records = example();
    const board = read(records);
    board.content.elements = board.content.elements.filter(el => !('text' in el) || el.text !== 'Send');
    const draft = board.content.elements.find(el => el.type === 'shape' && el.text === 'Draft');
    assert.ok(draft && draft.type === 'shape');
    draft.text = 'Owner text';
    draft.x = 1400;
    const saved = decomposeBoard(board, records);
    saved.set('layout/11', { stops: [{ id: 'a', blocks: [{ items: [{ id: 'p', text: 'Changed' }, { id: 'q', text: 'Approve' }] }] }] });
    const updated = read(saved);
    const items = updated.content.elements;
    assert.ok(items.some(el => el.type === 'shape' && el.text === 'Owner text' && el.x === 1400));
    assert.ok(words(items).includes('Approve'));
    assert.ok(!words(items).includes('Send'));
    assert.ok(!words(items).includes('Changed'));
    const reopened = decomposeBoard(updated, saved);
    reopened.set('layout/12', { open: ['Any questions?'] });
    assert.ok(!words(read(reopened).content.elements).includes('Send'));
  });
  it('parks and resumes a topic and applies exclusions before generating a recap', () => {
    const records = example();
    const saved = decomposeBoard(read(records), records);
    saved.set('layout/11', { park: ['a'], person: ['\u5c0f\u654f'], off: ['ahead'] });
    const held = read(saved);
    const text = words(held.content.elements).join(' ');
    assert.doesNotMatch(text, /Draft|Scope|\u5c0f\u654f|ahead/);
    const resumed = decomposeBoard(held, saved);
    resumed.set('layout/13', { unpark: ['a'], recap: { headline: 'Plan complete', open: ['Review deadline?'] } });
    const result = read(resumed);
    assert.match(words(result.content.elements).join(' '), /Plan complete.*Scope.*Draft.*Review deadline/);
    assert.equal(result.content.meeting?.finished, true);
  });
  it('supports grouped updates and isolates inactive inputs from regular documents', () => {
    const records = new Map<string, DocumentValue>([['layout/template', { title: 'Ignore' }]]);
    assert.equal(read(records).content.meeting, undefined);
    records.set('layout/1', { sections: [{ name: 'Delivery', groups: [{ name: 'Shipping', items: ['+ Train', '? Cost'] }] }] });
    const result = read(records);
    assert.match(words(result.content.elements).join(' '), /Delivery.*Shipping[\s\S]*Train[\s\S]*Cost/);
    assert.equal(result.content.elements.filter(el => el.id.startsWith('L1.')).length, result.content.elements.length);
  });
});
