/**
 * Files taken onto the board: HEIC and TIFF pictures, the edge long or wide
 * pictures keep, how an upload missed, and what is said when a picture is
 * kept as a small inline copy.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ArtifactError } from '@openartifactsai/runtime';
import {
  forgetInlineCopyNotes,
  inlineCopyMessage,
  inlineCopyReasonOf,
  isBoardMediaFile,
  isImageFile,
  MAX_STORED_IMAGE_EDGE,
  mediaRefusalMessage,
  noteInlineCopy,
  partlyOpenedFormat,
  storedImageEdge,
  undecodedRefusal,
  uploadMissLasts,
  uploadMissOf,
  type InlineCopyReason,
} from '../src/lib/media.ts';

const file = (name: string, type = ''): Pick<File, 'name' | 'type'> => ({ name, type });

describe('HEIC and TIFF pictures', () => {
  it('knows them by type or by name', () => {
    assert.equal(partlyOpenedFormat(file('IMG_1.HEIC')), 'HEIC');
    assert.equal(partlyOpenedFormat(file('a.heif')), 'HEIC');
    assert.equal(partlyOpenedFormat(file('scan', 'image/heic-sequence')), 'HEIC');
    assert.equal(partlyOpenedFormat(file('scan.tif')), 'TIFF');
    assert.equal(partlyOpenedFormat(file('scan', 'image/tiff')), 'TIFF');
    assert.equal(partlyOpenedFormat(file('photo.png', 'image/png')), undefined);
  });

  it('takes those the browser typed as pictures, and leaves the rest to be said', () => {
    assert.ok(isImageFile(file('IMG_1.heic', 'image/heic')));
    assert.ok(isImageFile(file('scan.tiff', 'image/tiff')));
    assert.ok(!isBoardMediaFile(file('IMG_1.heic')));
    assert.ok(!isBoardMediaFile(file('scan.tif', 'application/octet-stream')));
  });

  it('says it cannot open one it could not decode', () => {
    assert.equal(undecodedRefusal(file('IMG_1.heic', 'image/heic')), 'heic_unopened');
    assert.equal(undecodedRefusal(file('scan.tif', 'image/tiff')), 'tiff_unopened');
    assert.equal(undecodedRefusal(file('a.svg', 'image/svg+xml')), 'svg_unreadable');
    assert.equal(undecodedRefusal(file('a.png', 'image/png')), 'decode_failed');
    assert.equal(mediaRefusalMessage('heic_unopened', false), 'HEIC files can\u2019t be opened here. Save as JPEG or PNG and try again.');
    assert.equal(mediaRefusalMessage('tiff_unopened', false), 'TIFF files can\u2019t be opened here. Save as JPEG or PNG and try again.');
  });
});

describe('the edge a stored picture keeps', () => {
  it('stays at the usual edge for squarish pictures', () => {
    assert.equal(storedImageEdge({ w: 4000, h: 3000 }), MAX_STORED_IMAGE_EDGE);
    assert.equal(storedImageEdge({ w: 1000, h: 1000 }), MAX_STORED_IMAGE_EDGE);
  });

  it('keeps more of a long or wide one, up to 8192', () => {
    // As many pixels as three quarters of a 2560 square: 6000 × sqrt(0.75 × 2560² / (6000 × 1000)).
    assert.equal(storedImageEdge({ w: 6000, h: 1000 }), Math.floor(6000 * Math.sqrt((0.75 * 2560 * 2560) / 6_000_000)));
    assert.equal(storedImageEdge({ w: 1000, h: 60000 }), 8192);
  });
});

describe('uploads that miss', () => {
  it('tells a refusal that lasts from one that may pass', () => {
    assert.equal(uploadMissOf(new ArtifactError('not_granted', 'no')), 'turned_away');
    assert.equal(uploadMissOf(new ArtifactError('not_writer', 'no')), 'turned_away');
    assert.equal(uploadMissOf(new ArtifactError('invalid', 'too big')), 'file_refused');
    assert.equal(uploadMissOf(new ArtifactError('unavailable', 'offline')), 'failed');
    assert.equal(uploadMissOf(new Error('network')), 'failed');
    assert.ok(uploadMissLasts('no_uploads'));
    assert.ok(uploadMissLasts('file_refused'));
    assert.ok(!uploadMissLasts('failed'));
  });
});

describe('inline copies', () => {
  it('says why a picture was kept small', () => {
    assert.equal(inlineCopyReasonOf('turned_away'), 'no_uploads');
    assert.equal(inlineCopyReasonOf('file_refused'), 'not_as_is');
    assert.equal(inlineCopyReasonOf('failed'), 'upload_failed');
    assert.equal(inlineCopyMessage('no_uploads', 'image'), 'Stored a compressed copy of the image (uploads aren\u2019t available in this view).');
    assert.equal(inlineCopyMessage('gif_too_large', 'image'), 'GIFs over 2 MB are added as still images.');
    assert.equal(inlineCopyMessage('not_as_is', 'image'), 'Stored a compressed copy of the image (this file type or size can\u2019t be uploaded as-is).');
    assert.equal(inlineCopyMessage('upload_failed', 'cover'), 'Stored a compressed copy of the video\u2019s cover image (the upload didn\u2019t go through).');
  });

  it('says each reason once per add, and that uploads are unavailable once', () => {
    const said = new Set<InlineCopyReason>();
    assert.ok(noteInlineCopy(said, 'upload_failed'));
    assert.ok(!noteInlineCopy(said, 'upload_failed'));
    assert.ok(noteInlineCopy(said, 'no_uploads'));
    forgetInlineCopyNotes(said);
    assert.ok(noteInlineCopy(said, 'upload_failed'));
    assert.ok(!noteInlineCopy(said, 'no_uploads'));
  });
});
