/**
 * What the board says around a Share → Export: the notice while it works,
 * and, for a file the host saved (no download shows in the browser), its
 * name and the folder it went to.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { exportingTitle, savedNotice } from '../src/services/export-formats.ts';

describe('export notices', () => {
  it('names the format being made, as the Export tab lists it', () => {
    assert.equal(exportingTitle('png'), 'Exporting PNG image…');
    assert.equal(exportingTitle('gif'), 'Exporting Animated GIF…');
    assert.equal(exportingTitle('mp4'), 'Exporting MP4 video…');
    assert.equal(exportingTitle('json'), 'Exporting Board file…');
  });

  it('says where the host saved the file', () => {
    assert.deepEqual(savedNotice('Floor plan.png', { to: 'host', savedTo: '/Users/me/Downloads/Floor plan.png' }), {
      title: 'Exported Floor plan.png',
      description: '/Users/me/Downloads/Floor plan.png',
    });
    assert.deepEqual(savedNotice('Floor plan.png', { to: 'host' }), { title: 'Exported Floor plan.png' });
  });

  it('says nothing about a browser download: the browser shows it', () => {
    assert.equal(savedNotice('Floor plan.png', { to: 'browser' }), undefined);
  });
});
