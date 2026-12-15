import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pastedStickyLines, stickyNotesFromPaste } from '../src/index.ts';

const described = (description: unknown): string => `<meta charset="utf-8"><span data-metadata="<!--(figmeta)${btoa(JSON.stringify(description))}(/figmeta)-->"></span>`;

describe('stickies copied from a whiteboard app', () => {
  it('reads one sticky per line when the clipboard says only stickies were copied, as many as the lines', () => {
    const html = described({ editorType: 'figjam', selectedNodeData: '1:2|7,1:3|7,1:4|7' });
    assert.deepEqual(pastedStickyLines('One\nTwo\r\nThree\n', html), ['One', 'Two', 'Three']);
    assert.deepEqual(pastedStickyLines('One\nTwo', described({ editorType: 'figjam', selectedNodeData: ['1:2|7', '1:3|7'] })), ['One', 'Two']);
  });

  it('reads nothing for other nodes, other editors, other counts or a broken description', () => {
    assert.equal(pastedStickyLines('One\nTwo', described({ editorType: 'figjam', selectedNodeData: '1:2|7,1:3|4' })), undefined);
    assert.equal(pastedStickyLines('One\nTwo', described({ editorType: 'figma', selectedNodeData: '1:2|7,1:3|7' })), undefined);
    assert.equal(pastedStickyLines('One\nTwo\nThree', described({ editorType: 'figjam', selectedNodeData: '1:2|7,1:3|7' })), undefined);
    assert.equal(pastedStickyLines('One', described({ editorType: 'figjam' })), undefined);
    assert.equal(pastedStickyLines('One', '<span>(figmeta)not base64!(/figmeta)</span>'), undefined);
    assert.equal(pastedStickyLines('One', `(figmeta)${btoa('null')}(/figmeta)`), undefined);
    assert.equal(pastedStickyLines('One', `(figmeta)${btoa('{oops')}(/figmeta)`), undefined);
    assert.equal(pastedStickyLines('One', '<p>One</p>'), undefined);
  });

  it('takes the first pair of marks with only base64 between them, up to its longest', () => {
    const good = btoa(JSON.stringify({ editorType: 'figjam', selectedNodeData: '1:2|7' }));
    assert.deepEqual(pastedStickyLines('One', `(figmeta)??(/figmeta) (figmeta)${good}(/figmeta)`), ['One']);
    assert.equal(pastedStickyLines('One', `(figmeta)${good}${'='.repeat(20_000 - good.length + 1)}(/figmeta)`), undefined);
  });

  it('lays the stickies out as straight yellow notes in rows of at least four, a gap apart', () => {
    const { els, cut } = stickyNotesFromPaste(['One', '**Two**', 'Three', 'Four', 'Five'], [], { x: 0, y: 0 }, 24, 180);
    assert.equal(cut, false);
    assert.deepEqual(
      els.map((note) => [note.text, note.color, note.size, note.tilt, note.w, note.h]),
      [
        ['One', 'yellow', 'body', 0, 180, 180],
        ['\\*\\*Two\\*\\*', 'yellow', 'body', 0, 180, 180],
        ['Three', 'yellow', 'body', 0, 180, 180],
        ['Four', 'yellow', 'body', 0, 180, 180],
        ['Five', 'yellow', 'body', 0, 180, 180],
      ],
    );
    const left = els[0]!.x;
    const top = els[0]!.y;
    assert.deepEqual(
      els.map((note) => [note.x - left, note.y - top]),
      [
        [0, 0],
        [204, 0],
        [408, 0],
        [612, 0],
        [0, 204],
      ],
    );
    const many = stickyNotesFromPaste(Array.from({ length: 30 }, (_, at) => String(at)), [], { x: 0, y: 0 }, 24, 180).els;
    assert.equal(new Set(many.map((note) => note.y)).size, 5);
  });
});
