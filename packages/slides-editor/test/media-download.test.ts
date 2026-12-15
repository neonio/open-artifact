import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { ImageNode } from '@openartifactsai/slides-core';
import { dataUrlBlob, downloadBase, downloadWords, mediaDownload, mediaExtension } from '../src/lib/media-download.ts';

const picture = (extra: Partial<ImageNode>): ImageNode => ({ kind: 'image', style: {}, ...extra });

describe('media download', () => {
  it('saves pictures and uploaded clips, not hosted clips, empty frames or AVIF', () => {
    assert.deepEqual(mediaDownload(picture({ src: '/_blob/a', alt: 'Barn' })), { kind: 'image', src: '/_blob/a', alt: 'Barn' });
    assert.equal(mediaDownload(picture({ src: '/_blob/p', video: { src: '/_blob/v' } }))?.kind, 'video');
    assert.equal(mediaDownload(picture({ video: { link: { provider: 'youtube', id: 'abc' } } })), undefined);
    assert.equal(mediaDownload(picture({})), undefined);
    assert.equal(mediaDownload(picture({ src: 'data:image/avif;base64,AAAA' })), undefined);
    assert.equal(downloadWords('video'), 'Download video');
  });

  it('names the file after the description', () => {
    assert.equal(downloadBase({ kind: 'image', src: '', alt: 'IMG_2041.JPG' }), 'IMG_2041');
    assert.equal(downloadBase({ kind: 'image', src: '', alt: 'A red barn' }), 'A red barn');
    assert.equal(downloadBase({ kind: 'video', src: '', alt: '' }), 'video');
  });

  it('knows the extension of each media type and reads data URLs', async () => {
    assert.equal(mediaExtension('image/jpeg; charset=binary'), 'jpg');
    assert.equal(mediaExtension('text/html'), undefined);
    const blob = dataUrlBlob('data:image/svg+xml,%3Csvg%2F%3E');
    assert.equal(blob.type, 'image/svg+xml');
    assert.equal(await blob.text(), '<svg/>');
  });
});
