import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { zoomKeysDescription } from '../src/lib/zoom-keys.ts';

describe('the zoom readout description', () => {
  it('says the board\u2019s zoom keys in words, with the fit keys when single keys are on', () => {
    assert.equal(zoomKeysDescription({ apple: true, singleKeys: false, browserZooms: false }), 'Zoom: Command 0 to 100%, Command + / Command \u2212 step');
    assert.equal(zoomKeysDescription({ apple: false, singleKeys: false, browserZooms: false }), 'Zoom: Ctrl+0 to 100%, Ctrl and + / \u2212 step');
    assert.equal(
      zoomKeysDescription({ apple: true, singleKeys: true, browserZooms: false }),
      'Zoom: Command 0 to 100%, Shift 1 fit, Shift 2 zoom to selection, Command + / Command \u2212 step',
    );
    assert.equal(
      zoomKeysDescription({ apple: false, singleKeys: true, browserZooms: false }),
      'Zoom: Ctrl+0 to 100%, Shift+1 fit, Shift+2 zoom to selection, Ctrl and + / \u2212 step',
    );
  });

  it('keeps only the fit keys while the browser zooms, and says nothing without them', () => {
    assert.equal(zoomKeysDescription({ apple: true, singleKeys: true, browserZooms: true }), 'Zoom: Shift 1 fit, Shift 2 zoom to selection');
    assert.equal(zoomKeysDescription({ apple: false, singleKeys: true, browserZooms: true }), 'Zoom: Shift+1 fit, Shift+2 zoom to selection');
    assert.equal(zoomKeysDescription({ apple: true, singleKeys: false, browserZooms: true }), undefined);
    assert.equal(zoomKeysDescription({ apple: false, singleKeys: false, browserZooms: true }), undefined);
  });
});
