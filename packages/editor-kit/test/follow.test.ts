import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cameraFor, createFollower, directionOf, GLIDE_HOLD_MS, QUIET_MS, shownIn, viewOf, WORK_END_MS, type FollowCamera, type FollowHost, type FollowRect } from '../src/follow.ts';

/** A host with a fake clock; `go` jumps the camera. Keys starting with `~` are minor. */
function fakeHost() {
  let now = 0;
  let timers: { at: number; run: () => void; id: number }[] = [];
  let nextId = 0;
  const boxes = new Map<string, FollowRect>();
  let away = false;
  const host: FollowHost & { camera_: FollowCamera; gone: FollowCamera[]; halted: number; away(on: boolean): void } = {
    camera_: { x: 0, y: 0, zoom: 1 },
    gone: [],
    halted: 0,
    minZoom: 0.01,
    now: () => now,
    after(ms, run) {
      const id = nextId++;
      timers.push({ at: now + ms, run, id });
      return () => {
        timers = timers.filter((t) => t.id !== id);
      };
    },
    boxes: () => new Map(boxes),
    minor: (key) => key.startsWith('~'),
    held: () => away,
    away(on) {
      away = on;
    },
    screen: () => ({ w: 1000, h: 800 }),
    camera: () => host.camera_,
    go(camera) {
      host.gone.push(camera);
      host.camera_ = camera;
    },
    halt() {
      host.halted++;
    },
  };
  const advance = (ms: number) => {
    const end = now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers[0];
      if (!next || next.at > end) break;
      timers.shift();
      now = next.at;
      next.run();
    }
    now = end;
  };
  return { host, boxes, advance };
}

describe('follow geometry', () => {
  it('reads the view of a camera', () => {
    assert.deepEqual(viewOf({ x: -100, y: -50, zoom: 2 }, { w: 1000, h: 800 }), { x: 50, y: 25, w: 500, h: 400 });
  });

  it('counts a box as shown when it fits inside, or its centre is inside when bigger', () => {
    const view = { x: 0, y: 0, w: 100, h: 100 };
    assert.equal(shownIn({ x: 10, y: 10, w: 50, h: 50 }, view), true);
    assert.equal(shownIn({ x: 80, y: 10, w: 50, h: 50 }, view), false);
    assert.equal(shownIn({ x: -100, y: -100, w: 300, h: 300 }, view), true);
  });

  it('judges the side against the view shape', () => {
    const view = { x: 0, y: 0, w: 200, h: 100 };
    assert.equal(directionOf({ x: 300, y: 40, w: 10, h: 10 }, view), 'e');
    assert.equal(directionOf({ x: -300, y: 40, w: 10, h: 10 }, view), 'w');
    assert.equal(directionOf({ x: 95, y: 300, w: 10, h: 10 }, view), 's');
    assert.equal(directionOf({ x: 95, y: -300, w: 10, h: 10 }, view), 'n');
  });

  it('frames an area within the zoom range', () => {
    const camera = cameraFor({ x: 0, y: 0, w: 2000, h: 1600 }, { min: 0.5, max: 1 }, { w: 1000, h: 800 });
    assert.equal(camera.zoom, 0.5);
    assert.deepEqual(camera, { zoom: 0.5, x: 0, y: 0 });
  });
});

describe('createFollower', () => {
  it('glides to new work once the agent has been quiet, then counts nothing', () => {
    const { host, boxes, advance } = fakeHost();
    const follower = createFollower(host);
    follower.working(true);
    boxes.set('a', { x: 3000, y: 0, w: 400, h: 300 });
    follower.remoteChanged();
    assert.equal(host.gone.length, 0, 'waits for quiet');
    assert.equal(follower.state().following, true);
    advance(QUIET_MS);
    assert.equal(host.gone.length, 1);
    const view = viewOf(host.camera_, host.screen());
    assert.ok(shownIn(boxes.get('a')!, view));
    assert.equal(follower.state().unseen, 0);
  });

  it('never zooms in past the viewer zoom', () => {
    const { host, boxes, advance } = fakeHost();
    host.camera_ = { x: 0, y: 0, zoom: 0.5 };
    const follower = createFollower(host);
    follower.working(true);
    boxes.set('~n1', { x: 5000, y: 5000, w: 100, h: 50 });
    follower.remoteChanged();
    advance(QUIET_MS);
    assert.equal(host.gone[0]!.zoom, 0.5);
  });

  it('frames only the newest main item when everything would not fit at half zoom', () => {
    const { host, boxes, advance } = fakeHost();
    const follower = createFollower(host);
    follower.working(true);
    boxes.set('a', { x: 5000, y: 0, w: 1000, h: 800 });
    boxes.set('b', { x: 20000, y: 0, w: 1000, h: 800 });
    follower.remoteChanged();
    advance(QUIET_MS);
    const view = viewOf(host.camera_, host.screen());
    assert.ok(shownIn(boxes.get('b')!, view));
    assert.ok(!shownIn(boxes.get('a')!, view));
    advance(GLIDE_HOLD_MS);
    assert.deepEqual({ unseen: follower.state().unseen, heading: follower.state().heading }, { unseen: 1, heading: 'w' });
  });

  it('keeps the items of the run in the column of the newest one in view when the host keeps the column', () => {
    for (const keeps of [false, true]) {
      const { host, boxes, advance } = fakeHost();
      const follower = createFollower({ ...host, keepsColumn: () => keeps, go: (camera) => host.go(camera), camera: () => host.camera_ });
      follower.working(true);
      boxes.set('far', { x: 0, y: 0, w: 100, h: 100 });
      boxes.set('above', { x: 20000, y: -250, w: 200, h: 100 });
      boxes.set('newest', { x: 20000, y: 300, w: 200, h: 100 });
      follower.remoteChanged();
      advance(QUIET_MS);
      const view = viewOf(host.camera_, host.screen());
      assert.equal(host.camera_.zoom, 1);
      assert.ok(shownIn(boxes.get('newest')!, view));
      assert.equal(shownIn(boxes.get('above')!, view), keeps, `the item above is ${keeps ? 'not ' : ''}shown`);
    }
  });

  it('stops when the viewer touches the canvas and counts what lands out of view', () => {
    const { host, boxes, advance } = fakeHost();
    const follower = createFollower(host);
    follower.working(true);
    follower.touched();
    boxes.set('a', { x: 0, y: 3000, w: 400, h: 300 });
    follower.remoteChanged();
    advance(QUIET_MS * 2);
    assert.equal(host.gone.length, 0);
    assert.deepEqual(follower.state(), { following: false, unseen: 1, of: 'main', heading: 's', edge: 's' });

    follower.show();
    assert.equal(host.gone.length, 1, 'show goes at once');
    assert.equal(follower.state().unseen, 0);
  });

  it('counts minor items when no main one is new, and hides on dismiss', () => {
    const { host, boxes, advance } = fakeHost();
    const follower = createFollower(host);
    follower.working(true);
    follower.stop();
    boxes.set('~n1', { x: -4000, y: 0, w: 100, h: 50 });
    boxes.set('~n2', { x: -4200, y: 0, w: 100, h: 50 });
    follower.remoteChanged();
    advance(QUIET_MS);
    assert.deepEqual(follower.state(), { following: false, unseen: 2, of: 'minor', heading: 'w', edge: 'w' });
    follower.dismiss();
    assert.equal(follower.state().unseen, 0);
  });

  it('ignores changes while the agent is idle and lets following end', () => {
    const { host, boxes, advance } = fakeHost();
    const follower = createFollower(host);
    boxes.set('a', { x: 9000, y: 0, w: 400, h: 300 });
    follower.remoteChanged();
    advance(QUIET_MS);
    assert.equal(host.gone.length, 0);
    assert.equal(follower.state().unseen, 0);

    follower.working(true);
    boxes.set('b', { x: 200, y: 200, w: 100, h: 100 });
    follower.remoteChanged();
    advance(QUIET_MS);
    follower.working(false);
    assert.equal(follower.state().following, true, 'lingers after the agent stops');
    advance(WORK_END_MS);
    assert.equal(follower.state().following, false);
  });

  it('starts over on a page change', () => {
    const { host, boxes, advance } = fakeHost();
    const follower = createFollower(host);
    follower.working(true);
    follower.stop();
    boxes.set('a', { x: 9000, y: 0, w: 400, h: 300 });
    follower.remoteChanged();
    advance(QUIET_MS);
    assert.equal(follower.state().unseen, 1);
    boxes.clear();
    follower.paged();
    assert.equal(follower.state().unseen, 0);
  });
});

describe('a place the agent shows', () => {
  it('follows even while the agent is idle, until the viewer touches the canvas', () => {
    const { host } = fakeHost();
    const follower = createFollower(host);
    follower.showing(true);
    assert.equal(follower.state().following, true);
    assert.equal(follower.goShown({ x: 10, y: 20, zoom: 2 }), true);
    assert.deepEqual(host.camera_, { x: 10, y: 20, zoom: 2 });
    follower.touched();
    assert.equal(follower.mayShow(), false);
    assert.equal(follower.goShown({ x: 0, y: 0, zoom: 1 }), false, 'nothing moves once the viewer took over');
    assert.deepEqual(host.camera_, { x: 10, y: 20, zoom: 2 });
    follower.showing(true);
    assert.equal(follower.mayShow(), false, 'nor for another request in the same run');
    follower.working(true);
    assert.equal(follower.mayShow(), true, 'the agent’s next run follows again');
  });

  it('keeps the framing of fresh work aside while a place is shown', () => {
    const { host, boxes, advance } = fakeHost();
    const follower = createFollower(host);
    follower.working(true);
    follower.showing(true);
    boxes.set('a', { x: 3000, y: 0, w: 400, h: 300 });
    follower.remoteChanged();
    advance(QUIET_MS * 3);
    assert.equal(host.gone.length, 0);
    follower.showing(false);
    assert.equal(host.gone.length, 1, 'the fresh work is framed once the place is let go');
  });

  it('stays on a page it turned to for the place, and stops when the viewer switches page', () => {
    const { host } = fakeHost();
    const follower = createFollower(host);
    follower.showing(true);
    follower.turned();
    assert.equal(follower.mayShow(), true);
    follower.paged();
    assert.equal(follower.mayShow(), false);
  });
});

describe('the chip and other camera owners', () => {
  it('keeps the chip on its side while the count lasts', () => {
    const { host, boxes, advance } = fakeHost();
    const follower = createFollower(host);
    follower.working(true);
    follower.stop();
    boxes.set('a', { x: 0, y: 3000, w: 100, h: 100 });
    follower.remoteChanged();
    advance(QUIET_MS);
    assert.equal(follower.state().edge, 's');
    boxes.set('b', { x: 9000, y: 3000, w: 100, h: 100 });
    follower.remoteChanged();
    assert.deepEqual({ unseen: follower.state().unseen, heading: follower.state().heading, edge: follower.state().edge }, { unseen: 2, heading: 'e', edge: 's' });
  });

  it('frames and counts nothing while something else drives the camera', () => {
    const { host, boxes, advance } = fakeHost();
    const follower = createFollower(host);
    host.away(true);
    follower.working(true);
    boxes.set('a', { x: 3000, y: 0, w: 400, h: 300 });
    follower.remoteChanged();
    advance(QUIET_MS * 3);
    assert.equal(host.gone.length, 0);
    assert.deepEqual(follower.state(), { following: false, unseen: 0, of: 'main', heading: 's', edge: 's' });
    host.away(false);
    follower.heldChanged();
    advance(QUIET_MS);
    assert.equal(host.gone.length, 1, 'framed once the camera is free again');
  });
});

describe('when the run ends', () => {
  it('frames the items of the run once when they are not all in view, never zooming in', () => {
    const { host, boxes, advance } = fakeHost();
    const follower = createFollower(host);
    follower.working(true);
    boxes.set('a', { x: 3000, y: 0, w: 400, h: 300 });
    follower.remoteChanged();
    advance(QUIET_MS);
    boxes.set('b', { x: -3000, y: 0, w: 400, h: 300 });
    boxes.set('b\r1', { x: 9000, y: 0, w: 400, h: 300 });
    follower.remoteChanged();
    follower.working(false);
    const before = host.gone.length;
    follower.end({ only: (key) => !key.includes('\r'), minZoom: 0.05 });
    assert.equal(host.gone.length, before + 1);
    const view = viewOf(host.camera_, host.screen());
    assert.ok(shownIn(boxes.get('a')!, view) && shownIn(boxes.get('b')!, view));
    assert.ok(host.camera_.zoom <= 1);
    follower.end({ minZoom: 0.05 });
    assert.equal(host.gone.length, before + 1, 'only once');
  });

  it('does nothing while the agent still works or when not following', () => {
    const { host, boxes } = fakeHost();
    const follower = createFollower(host);
    follower.working(true);
    boxes.set('a', { x: 3000, y: 0, w: 400, h: 300 });
    follower.remoteChanged();
    follower.end();
    assert.equal(host.gone.length, 0);
    follower.stop();
    follower.working(false);
    follower.end();
    assert.equal(host.gone.length, 0);
  });
});
