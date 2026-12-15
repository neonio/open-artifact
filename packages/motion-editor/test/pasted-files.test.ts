import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { onlyPastedFiles, pastedFileName } from '../src/clips/media-kinds.ts';

describe('files pasted on their own', () => {
  const files = [{ name: 'beach.mp4' }, { name: 'sky.png' }];
  test('takes no words, a link, a lone picture or the files’ own names', () => {
    assert.equal(onlyPastedFiles(files, ''), true);
    assert.equal(onlyPastedFiles(files, ' https://example.com/beach.mp4 '), true);
    assert.equal(onlyPastedFiles(files, 'copied', '<html><body><!--StartFragment--><img src="x.png"><!--EndFragment--></body></html>'), true);
    assert.equal(onlyPastedFiles(files, '/Users/me/Movies/beach.mp4\nC:\\Pictures\\sky.png'), true);
    assert.equal(onlyPastedFiles(files, 'file:///Users/me/My%20Movies/beach.mp4'), true);
  });
  test('leaves text that says more to where it was pasted', () => {
    assert.equal(onlyPastedFiles(files, 'look at this'), false);
    assert.equal(onlyPastedFiles(files, 'beach.mp4\nand more'), false);
    assert.equal(onlyPastedFiles(files, 'x', '<p>words</p><img src="x.png">'), false);
  });
  test('reads a file’s name off its path or link', () => {
    assert.equal(pastedFileName('"/tmp/a b.mov"'), 'a b.mov');
    assert.equal(pastedFileName('file:///tmp/a%20b.mov'), 'a b.mov');
    assert.equal(pastedFileName('plain words'), 'plain words');
  });
});
