import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { FULLSCREEN_MOVE_SETTLE_MS, FullscreenMoves } from '../src/transport/fullscreen-moves.ts';

describe('full screen while the window moves between screens', () => {
  beforeEach(() => mock.timers.enable({ apis: ['setTimeout'] }));
  afterEach(() => mock.timers.reset());

  it('waits for the move to settle, then leaves full screen when the window left the full-screen mode', async () => {
    let inMode = true;
    let exits = 0;
    const moves = new FullscreenMoves(() => inMode, async () => void (exits += 1));
    moves.modeChanged(true);
    assert.equal(moves.moving, false, 'a change into the mode is no move');
    inMode = false;
    moves.modeChanged(true);
    assert.equal(moves.moving, true);
    mock.timers.tick(FULLSCREEN_MOVE_SETTLE_MS - 1);
    assert.equal(exits, 0);
    mock.timers.tick(1);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(moves.moving, false);
    assert.equal(exits, 2, 'left again when the first exit did not bring the window back');
  });

  it('keeps full screen when the window comes back into the mode, and holds a leave asked meanwhile until it settles', async () => {
    let inMode = false;
    let exits = 0;
    const moves = new FullscreenMoves(() => inMode, async () => void (exits += 1));
    moves.modeChanged(true);
    inMode = true;
    moves.modeChanged(true);
    mock.timers.tick(FULLSCREEN_MOVE_SETTLE_MS);
    await Promise.resolve();
    assert.equal(exits, 0);
    inMode = false;
    moves.modeChanged(true);
    inMode = true;
    assert.equal(moves.askExit(), true);
    mock.timers.tick(FULLSCREEN_MOVE_SETTLE_MS);
    await Promise.resolve();
    assert.equal(exits, 1);
    assert.equal(moves.askExit(), false, 'with no move under way, a leave goes at once');
  });

  it('does nothing when the page is not in full screen', () => {
    const moves = new FullscreenMoves(() => false, async () => undefined);
    moves.modeChanged(false);
    assert.equal(moves.moving, false);
  });
});
