import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HOST_ANSWER_MS, PanelKey, PRESS_GAP_MS } from '../src/keyboard/panel-key.ts';

describe('Mod+\\ with the host’s sidebar', () => {
  it('toggles only the panel where the host has no sidebar', () => {
    const key = new PanelKey();
    assert.deepEqual(key.press({ panel: true, sidebar: null }, 0), { panel: false, sidebar: null });
    assert.equal(key.waitFor(1), 0);
    assert.deepEqual(key.press({ panel: false, sidebar: null }, 1), { panel: true, sidebar: null });
  });

  it('hides the panel and the sidebar together, then brings back both', () => {
    const key = new PanelKey();
    key.heard(true);
    assert.deepEqual(key.press({ panel: true, sidebar: true }, 0), { panel: false, sidebar: false });
    assert.equal(key.waitFor(100), HOST_ANSWER_MS - 100, 'waits for the host to answer');
    key.heard(false);
    assert.equal(key.waitFor(100), PRESS_GAP_MS - 100);
    assert.equal(key.waitFor(PRESS_GAP_MS), 0);
    assert.deepEqual(key.press({ panel: false, sidebar: false }, PRESS_GAP_MS), { panel: true, sidebar: true });
  });

  it('brings back only what it hid', () => {
    const key = new PanelKey();
    key.heard(true);
    assert.deepEqual(key.press({ panel: false, sidebar: true }, 0), { panel: undefined, sidebar: false });
    key.heard(false);
    assert.deepEqual(key.press({ panel: false, sidebar: false }, 1000), { panel: undefined, sidebar: true }, 'the panel stays closed');
  });

  it('forgets what it hid once the person opens the sidebar themselves', () => {
    const key = new PanelKey();
    key.heard(true);
    key.press({ panel: true, sidebar: true }, 0);
    key.heard(false);
    key.heard(true);
    assert.deepEqual(key.press({ panel: false, sidebar: true }, 1000), { panel: undefined, sidebar: false }, 'hides the sidebar again');
    key.heard(false);
    assert.deepEqual(key.press({ panel: false, sidebar: false }, 2000), { panel: undefined, sidebar: true });
  });

  it('opens the panel instead of asking again when the host never hid its sidebar', () => {
    const key = new PanelKey();
    key.heard(true);
    key.press({ panel: true, sidebar: true }, 0);
    assert.equal(key.waitFor(HOST_ANSWER_MS), 0);
    assert.deepEqual(key.press({ panel: false, sidebar: true }, HOST_ANSWER_MS), { panel: true, sidebar: null });
  });
});
