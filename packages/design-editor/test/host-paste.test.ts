import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { htmlPictures, MAX_PLACED_IMAGES, pasteVerdict, placedFirstNotice, unopenableFormat, unopenableNotice } from '../src/lib/host-paste.ts';

const png = (bytes: number) => `data:image/png;base64,${Buffer.alloc(bytes, 7).toString('base64')}`;

describe('pastes from other apps', () => {
  it('says nothing was shared when an app marks the clipboard with nothing behind it', () => {
    assert.deepEqual(pasteVerdict({ html: '<meta charset="utf-8"><b id="docs-internal-guid-1a2b"><span>&nbsp;</span></b>', text: '' }), { kind: 'nothing' });
    assert.deepEqual(pasteVerdict({ html: '<div data-clipservice-type="x"></div>', text: '' }), { kind: 'nothing' });
    assert.deepEqual(pasteVerdict({ html: '<span>(figmeta)abc</span>', text: '' }), { kind: 'nothing' });
    assert.deepEqual(pasteVerdict({ html: `<img src="${png(20)}">`, text: '' }), { kind: 'nothing' }, 'a picture too small to keep');
    assert.equal(pasteVerdict({ html: '<p>Hello</p>', text: 'Hello' }), null);
    assert.equal(pasteVerdict({ html: '', text: '' }), null);
  });

  it('places pictures that come only in the HTML, and says the words went alone beside large ones', () => {
    const alone = pasteVerdict({ html: `<img alt="Chart" src="${png(400)}"><img src="${png(400)}" style="display: none">`, text: '￼' });
    assert.equal(alone?.kind, 'pictures');
    assert.deepEqual(alone?.kind === 'pictures' ? alone.pictures.map((p) => [p.type, p.name, p.bytes.length, p.alt]) : [], [['image/png', 'image.png', 400, 'Chart']]);
    assert.deepEqual(pasteVerdict({ html: `<p>Report</p><img width="600" src="${png(4000)}">`, text: 'Report' }), { kind: 'text-only' });
    // Beside words, icons and emoji are not pictures.
    assert.equal(pasteVerdict({ html: `<p>Hi</p><img width="20" src="${png(4000)}"><img src="${png(1000)}">`, text: 'Hi' }), null);
    assert.equal(htmlPictures(`<img srcset="a 1x" src="${png(400)}"><img data-src="x" src="${png(400)}">`, false).length, 0);
  });

  it('names how many images it places', () => {
    assert.equal(MAX_PLACED_IMAGES, 6);
    assert.equal(placedFirstNotice(6), 'Placing the first 6 images. Add the rest separately.');
    assert.equal(placedFirstNotice(1), 'Placing only the first image. Add the rest separately.');
  });
});

describe('pictures a browser cannot draw', () => {
  it('names HEIC and TIFF by type or file name', () => {
    assert.equal(unopenableFormat({ type: 'image/heic', name: 'IMG_1.HEIC' }), 'HEIC');
    assert.equal(unopenableFormat({ type: '', name: 'scan.tif' }), 'TIFF');
    assert.equal(unopenableFormat({ type: 'image/png', name: 'a.png' }), undefined);
    assert.equal(unopenableNotice('HEIC'), 'HEIC files can’t be opened here. Save as JPEG or PNG and try again.');
  });
});
