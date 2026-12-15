import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { boardExportItems, boardPlay, playsInPrototype } from '../src/lib/board-actions.ts';

describe('artboard title controls', () => {
  it('offers Play on an interactive artboard, and Edit or Stop on the one playing', () => {
    assert.equal(boardPlay('a', { is_interactive: true }, null, true), 'play');
    assert.equal(boardPlay('a', {}, null, true), null, 'a still artboard opens full window instead');
    assert.equal(boardPlay('a', { is_interactive: true }, 'b', true), 'play');
    assert.equal(boardPlay('a', {}, 'a', true), 'edit', 'any artboard that plays can be stopped');
    assert.equal(boardPlay('a', { is_interactive: true }, 'a', false), 'stop', 'a viewer stops it');
  });

  it('plays full screen in Prototype view only for an editable, framed, interactive artboard', () => {
    assert.equal(playsInPrototype({ is_interactive: true }, true), true);
    assert.equal(playsInPrototype({ is_interactive: true }, false), false);
    assert.equal(playsInPrototype({ is_interactive: true, frameless: true }, true), false);
    assert.equal(playsInPrototype({}, true), false);
  });

  it('lists the artboard’s exports, then the page’s, the selection’s (two or more) and the project, the format in each description', () => {
    const png = [
      { scale: 1, width: 400, height: 300, fits: true },
      { scale: 2, width: 800, height: 600, fits: false },
    ];
    const items = boardExportItems({ png, paper: null, pageArtboards: 3, selectedArtboards: 1 });
    assert.deepEqual(items.map((i) => i.id), ['png1', 'png2', 'pdf', 'html', 'allPdf', 'allPng', 'project']);
    assert.deepEqual(items.map((i) => i.label), ['PNG 1×', 'PNG 2×', 'PDF', 'HTML', 'All artboards', 'All artboards', 'Entire project']);
    assert.equal(items[0]!.description, '400 × 300');
    assert.deepEqual([items[1]!.description, items[1]!.disabled], ['800 × 600 — too large', true]);
    assert.equal(items.find((i) => i.id === 'allPdf')!.separatorBefore, true);
    assert.equal(items.find((i) => i.id === 'allPdf')!.description, 'All 3 artboards in order of canvas position (.pdf)');
    assert.equal(items.find((i) => i.id === 'allPng')!.description, 'All 3 artboards on this page (.png in a .zip)');
    assert.equal(items.find((i) => i.id === 'project')!.description, 'The project’s source files and uploads (.zip)');
    const two = boardExportItems({ png, paper: 'a4', pageArtboards: 0, selectedArtboards: 2 });
    assert.equal(two.find((i) => i.id === 'selectedPdf')!.description, '2 artboards in order of canvas position (.pdf)');
    assert.deepEqual([two.find((i) => i.id === 'allPng')!.disabled, two.find((i) => i.id === 'allPng')!.description], [true, '.png in a .zip']);
    assert.equal(items.find((i) => i.id === 'pdf')!.description, 'One page at this artboard’s size (.pdf)');
    assert.equal(two.find((i) => i.id === 'pdf')!.description, 'Paginated onto A4 pages (.pdf)', 'a Flow artboard’s PDF is on paper pages');
    const one = boardExportItems({ png, paper: null, pageArtboards: 1, selectedArtboards: 0 });
    assert.equal(one.find((i) => i.id === 'allPdf')!.description, '1 artboard, one page (.pdf)');
  });
});
