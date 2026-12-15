import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { COMPACT_ZOOM, compactCamera, compactLookAt, isCompactScreen } from '../src/lib/compact-view.ts';

const screen = { width: 400, height: 800, top: 60, bottom: 0 };

describe('the close-up opening view on a small screen', () => {
  it('counts narrow screens and touch screens as small', () => {
    assert.equal(isCompactScreen(900, false), true);
    assert.equal(isCompactScreen(901, false), false);
    assert.equal(isCompactScreen(1400, true), true);
  });

  it('looks from the content\'s top-left when enough shows from there', () => {
    const items = [{ x: 0, y: 0, w: 300, h: 300 }, { x: 5000, y: 5000, w: 300, h: 300 }];
    assert.deepEqual(compactLookAt(items, items, { w: 600, h: 1200 }), { x: 0, y: 0 });
  });

  it('looks at the nearest item that shows well when the corner is empty', () => {
    const frame = { x: 0, y: 0, w: 4000, h: 4000 };
    const note = { x: 2000, y: 2000, w: 200, h: 200 };
    const far = { x: 3500, y: 3500, w: 200, h: 200 };
    assert.deepEqual(compactLookAt([frame, note, far], [note, far], { w: 600, h: 1200 }), { x: 2000, y: 2000 });
  });

  it('opens at the close-up zoom with room at the edge, and centers short content top to bottom', () => {
    const wide = [{ x: 0, y: 0, w: 3000, h: 200 }];
    const camera = compactCamera(wide, wide, screen)!;
    assert.equal(camera.zoom, COMPACT_ZOOM);
    assert.equal(camera.x, -24);
    const top = screen.top / COMPACT_ZOOM;
    const shown = (screen.height - screen.bottom) / COMPACT_ZOOM - top;
    const above = 0 - (camera.y + top);
    const below = camera.y + top + shown - 200;
    assert.ok(Math.abs(above - below) < 1e-9, `content is not centered: ${above} above, ${below} below`);
  });

  it('starts tall content at its top, under the chrome', () => {
    const tall = [{ x: 0, y: 0, w: 300, h: 6000 }];
    const camera = compactCamera(tall, tall, screen)!;
    assert.equal(camera.y, -24 - screen.top / COMPACT_ZOOM);
  });
});
