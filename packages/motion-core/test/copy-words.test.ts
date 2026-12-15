import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  copiesKeepingWords,
  copyLineWordId,
  copyLineWords,
  parseCopyLineWordId,
  readSays,
  withCopySays,
  withoutCopyNodes,
  type EditableWord,
  type RetouchedRecord,
  type ShownText,
} from '../src/index.ts';

const box = { x: 10, y: 10, w: 40, h: 10 };
const film: ShownText = { text: 'Hello', box, line: 10, seen: true, id: 's:0' };
const copied: ShownText = { text: 'Hello', box: { ...box, y: 40 }, line: 10, seen: true, id: 's:1', copy: { id: 'c1', key: '0', text: 'Hello' } };
const filmWord = (text: string): EditableWord => ({ id: text, text, boxes: [box], max: 300, changed: false, group: null, places: 1 });
const wordsOf = (nodes: readonly ShownText[]): EditableWord[] => nodes.map((node) => filmWord(node.text));

describe('a duplicate’s words', () => {
  it('names its lines apart from the film’s', () => {
    const id = copyLineWordId({ id: 'c1', key: '0.2' });
    assert.deepEqual(parseCopyLineWordId(id), { id: 'c1', key: '0.2' });
    assert.equal(parseCopyLineWordId('Hello'), null);
    assert.deepEqual(withoutCopyNodes([film, copied]), [film]);
  });

  it('lists a line of its own, with the words it keeps when it keeps some', () => {
    const none = copyLineWords({ nodes: [film, copied], keptLine: null, says: () => undefined, wordsOf });
    assert.deepEqual(
      none.map((word) => [word.id, word.text, word.changed, word.line]),
      [[' c1 0', 'Hello', false, 's:1']],
    );
    const own = copyLineWords({ nodes: [copied], keptLine: null, says: () => 'Hi there', wordsOf: () => [] });
    assert.deepEqual([own[0]?.text, own[0]?.changed], ['Hi there', true]);
    const off = copyLineWords({ nodes: [{ ...copied, seen: false }], keptLine: null, says: () => 'Hi', wordsOf });
    assert.equal(off.length, 0, 'a line not on the picture is listed only while it is edited');
    assert.equal(copyLineWords({ nodes: [{ ...copied, seen: false }], keptLine: 's:1', says: () => 'Hi', wordsOf }).length, 1);
  });

  it('keeps saying the film’s words when the film’s line is retyped', () => {
    assert.deepEqual(copiesKeepingWords({ nodes: [film, copied], says: () => undefined, wordsOf }, 'Hello'), [{ id: 'c1', key: '0', text: 'Hello' }]);
    assert.deepEqual(copiesKeepingWords({ nodes: [film, copied], says: () => 'Own', wordsOf }, 'Hello'), []);
    assert.deepEqual(copiesKeepingWords({ nodes: [film, copied], says: () => undefined, wordsOf }, 'Other'), []);
  });

  it('is kept with the duplicate in the record', () => {
    const record: RetouchedRecord = {
      layers: [
        { id: 'a1', cls: '', kin: 'div:1/1', at: 0 },
        { id: 'c1', cls: '', kin: 'div:1/1', at: 0, copy: { was: 0, v: 1 } },
      ],
    };
    const said = withCopySays(record, [{ id: 'c1', key: '0', text: 'Hi  there' }]);
    assert.ok(said);
    assert.deepEqual([...readSays(said.layers[1]!)], [['0', 'Hi there']]);
    const back = withCopySays(said, [{ id: 'c1', key: '0', text: '' }]);
    assert.equal(back?.layers[1]?.says, undefined);
    assert.equal(withCopySays(record, [{ id: 'a1', key: '0', text: 'x' }]), record, 'only a duplicate keeps words');
  });
});
