import assert from 'node:assert/strict';
import { describe, it, mock } from 'node:test';
import { PRESS_HOLD_MS, PRESS_SETTLE_MS, holdWhilePressed } from '../src/notice-corner.ts';
import { clearOfPopups, cornerFoot, noticeColumn, noticeFloor, planCorner, sameFoot, type CornerBox, type CornerMeasure, type CornerNotice, type CornerPlan, type CornerScene } from '../src/notice-layout.ts';

const view = { width: 1200, height: 800, safeTop: 0, safeSide: 0 };
/** A box from its left, top, right and bottom in a 1200 by 800 left-to-right window. */
const box = (left: number, top: number, right: number, bottom: number): CornerBox => ({ start: left, end: 1200 - right, top, bottom });

describe('the notice column', () => {
  it('sits 16px into the end corner, 360px wide, with nothing around', () => {
    assert.deepEqual(noticeColumn(view, [], []), { top: 16, end: 16, width: 360 });
  });

  it('lines up with a view bar in the corner, 12px under it', () => {
    assert.deepEqual(noticeColumn(view, [], [box(1025, 12, 1188, 48)]), { top: 60, end: 12, width: 360 });
  });

  it('goes under the lowest bar reaching into it, 16px under one that does not end in the corner', () => {
    const pill = box(1025, 12, 1188, 48);
    const find = box(864, 60, 1184, 98);
    assert.deepEqual(noticeColumn(view, [], [pill, find]), { top: 110, end: 16, width: 360 });
    assert.deepEqual(noticeColumn(view, [], [box(700, 10, 1100, 50)]), { top: 66, end: 16, width: 360 });
    // A tab in the middle of the top edge is not in the way.
    assert.deepEqual(noticeColumn(view, [], [box(500, 0, 700, 24)]), { top: 16, end: 16, width: 360 });
    // A bar in the bottom half is not either.
    assert.deepEqual(noticeColumn(view, [], [box(900, 500, 1190, 560)]), { top: 16, end: 16, width: 360 });
  });

  it('moves beside a tall panel against the end edge, but not beside a short one or one leaving too little room', () => {
    const history = box(852, 60, 1188, 724);
    assert.deepEqual(noticeColumn(view, [history], []), { top: 16, end: 364, width: 360 });
    assert.deepEqual(noticeColumn(view, [box(852, 60, 1188, 300)], []), { top: 16, end: 16, width: 360 });
    assert.deepEqual(noticeColumn(view, [box(200, 0, 1200, 800)], []), { top: 16, end: 16, width: 360 });
  });

  it('narrows on a small window down to 160px, and keeps inside the safe area', () => {
    assert.equal(noticeColumn({ ...view, width: 300 }, [], []).width, 268);
    assert.equal(noticeColumn({ ...view, width: 150 }, [], []).width, 160);
    assert.deepEqual(noticeColumn({ ...view, safeTop: 44, safeSide: 20 }, [], []), { top: 60, end: 36, width: 360 });
  });
});

describe('the toasts beside popups', () => {
  const column = { top: 60, end: 12, width: 360 };

  it('stay put with no popup across their top', () => {
    assert.deepEqual(clearOfPopups(view, column, []), column);
    assert.deepEqual(clearOfPopups(view, column, [box(100, 60, 400, 300)]), column);
    assert.deepEqual(clearOfPopups(view, column, [box(900, 200, 1100, 300)]), column);
  });

  it('move under a popup across their top', () => {
    assert.deepEqual(clearOfPopups(view, column, [box(950, 50, 1180, 240)]), { ...column, top: 252 });
  });

  it('move beside a popup reaching past the middle when there is room toward the start', () => {
    assert.deepEqual(clearOfPopups(view, column, [box(900, 50, 1180, 600)]), { top: 60, end: 312, width: 360 });
  });

  it('stay put when neither under nor beside has room', () => {
    assert.deepEqual(clearOfPopups(view, column, [box(200, 50, 1180, 750)]), column);
  });
});

describe('laying out the corner', () => {
  const column = { top: 60, end: 12, width: 360 };
  const floor = noticeFloor(view, 88);
  /** Notices of these heights; records the widths and rooms each was measured at. */
  const measuring = (heights: number[], toasts = 0) => {
    const asked: { index: number; width: number; room: number }[] = [];
    const placed: number[] = [];
    const measure: CornerMeasure = {
      notice: (index, width, room) => {
        asked.push({ index, width, room });
        return heights[index]!;
      },
      toasts: (spot) => {
        placed.push(spot.top);
        return toasts;
      },
    };
    return { measure, asked, placed };
  };
  const scene = (notices: CornerNotice[], extra: Partial<CornerScene> = {}): CornerScene => ({ view, column, floor, notices, popups: [], focus: null, ...extra });
  const plain = { brief: false, focused: false };
  const brief = { brief: true, focused: false };

  it('keeps the window foot clear of the tool bar and a gap', () => {
    assert.equal(floor, 700);
  });

  it('stacks the notices 12px apart, the brief ones last, and the toasts under them', () => {
    const { measure, asked } = measuring([40, 50, 30], 80);
    const plan = planCorner(scene([brief, plain, plain]), measure);
    assert.deepEqual(plan.notices, [
      { top: 60 + 50 + 12 + 30 + 12, hidden: false },
      { top: 60, hidden: false },
      { top: 60 + 50 + 12, hidden: false },
    ]);
    assert.deepEqual(plan.toasts, { top: 216, end: 12, width: 360, room: 700 - 216 });
    assert.equal(plan.bottom, 216 + 80 + 12);
    assert.ok(asked.every((each) => each.width === 360 && each.room === 640));
  });

  it('skips a notice that shows nothing', () => {
    const { measure } = measuring([0, 50]);
    const plan = planCorner(scene([plain, plain]), measure);
    assert.deepEqual(plan.notices, [null, { top: 60, hidden: false }]);
    assert.equal(plan.toasts.top, 122);
    assert.equal(plan.bottom, 122);
  });

  it('leaves out a brief notice that no longer fits, but not one alone at the top', () => {
    const { measure } = measuring([600, 60]);
    const plan = planCorner(scene([plain, brief]), measure);
    assert.deepEqual(plan.notices[1], { top: 672, hidden: true });
    const alone = planCorner(scene([brief]), measuring([900]).measure);
    assert.deepEqual(alone.notices[0], { top: 60, hidden: false });
  });

  it('puts the notice holding the focus first when they overflow, the toasts under it', () => {
    const { measure } = measuring([300, 300, 200]);
    const plan = planCorner(scene([plain, plain, { brief: false, focused: true }]), measure);
    assert.deepEqual(plan.notices[2], { top: 60, hidden: false });
    assert.deepEqual(plan.notices[0], { top: 272, hidden: false });
    assert.equal(plan.toasts.top, 652);
  });

  it('keeps the toasts from going lower than the least room above the foot', () => {
    const plan = planCorner(scene([plain, plain]), measuring([400, 400]).measure);
    assert.equal(plan.toasts.top, 700 - 48);
    assert.equal(plan.toasts.room, 48);
  });

  it('moves everything under a control with the focus that the notices cover', () => {
    const focus = box(900, 70, 1150, 100);
    const plan = planCorner(scene([plain], { focus }), measuring([50], 40).measure);
    assert.deepEqual(plan.notices[0], { top: 112, hidden: false });
    assert.equal(plan.toasts.top, 174);
    // A control outside the column, or below everything, does not.
    assert.deepEqual(planCorner(scene([plain], { focus: box(100, 70, 300, 100) }), measuring([50], 40).measure).notices[0], { top: 60, hidden: false });
    assert.deepEqual(planCorner(scene([plain], { focus: box(900, 400, 1150, 430) }), measuring([50], 40).measure).notices[0], { top: 60, hidden: false });
  });

  it('places the toasts clear of an open popup', () => {
    const plan = planCorner(scene([], { popups: [box(950, 50, 1180, 240)] }), measuring([]).measure);
    assert.equal(plan.toasts.top, 252);
    assert.equal(plan.toasts.room, 700 - 252);
  });

  describe('its foot, where more toasts would go', () => {
    it('is a gap under the last toast, at the toasts\' end', () => {
      const plan = planCorner(scene([plain]), measuring([50], 80).measure);
      assert.deepEqual(cornerFoot(plan, 9999), { top: 60 + 50 + 12 + 80 + 12, end: 12 });
    });

    it('is the toasts\' top while there are none, under the notices or at the column\'s top', () => {
      assert.deepEqual(cornerFoot(planCorner(scene([plain]), measuring([50]).measure), 9999), { top: 122, end: 12 });
      assert.deepEqual(cornerFoot(planCorner(scene([]), measuring([]).measure), 9999), { top: 60, end: 12 });
    });

    it('goes where the toasts go clear of a popup: under it, or beside it toward the start', () => {
      assert.deepEqual(cornerFoot(planCorner(scene([], { popups: [box(950, 50, 1180, 240)] }), measuring([]).measure), 9999), { top: 252, end: 12 });
      assert.deepEqual(cornerFoot(planCorner(scene([], { popups: [box(900, 50, 1180, 600)] }), measuring([]).measure), 9999), { top: 60, end: 312 });
    });

    it('goes under a control with the focus that the notices cover', () => {
      const plan = planCorner(scene([plain], { focus: box(900, 70, 1150, 100) }), measuring([50], 40).measure);
      assert.deepEqual(cornerFoot(plan, 9999), { top: 174 + 40 + 12, end: 12 });
    });

    it('is rounded and held between 0 and the limit', () => {
      const plan = (bottom: number, end: number): CornerPlan => ({ notices: [], toasts: { top: 0, end, width: 360, room: 0 }, bottom });
      assert.deepEqual(cornerFoot(plan(120.4, 11.6), 9999), { top: 120, end: 12 });
      assert.deepEqual(cornerFoot(plan(-3, -0.4), 9999), { top: 0, end: 0 });
      assert.deepEqual(cornerFoot(plan(20000, 12), 9999), { top: 9999, end: 12 });
    });

    it('tells the same place from a new one', () => {
      assert.equal(sameFoot({ top: 60, end: 12 }, { top: 60, end: 12 }), true);
      assert.equal(sameFoot(null, null), true);
      assert.equal(sameFoot({ top: 60, end: 12 }, { top: 61, end: 12 }), false);
      assert.equal(sameFoot({ top: 60, end: 12 }, { top: 60, end: 16 }), false);
      assert.equal(sameFoot({ top: 60, end: 12 }, null), false);
    });
  });
});

describe('holding the layout while a notice is pressed', () => {
  /** An event target whose events carry a target that says whether it is a notice. */
  const page = () => {
    const target = new EventTarget();
    const notice = new EventTarget();
    const board = new EventTarget();
    const fire = (type: string, onNotice: boolean) => {
      const event = new Event(type);
      Object.defineProperty(event, 'target', { value: onNotice ? notice : board });
      target.dispatchEvent(event);
    };
    const held = (pressed: EventTarget | null): boolean => pressed === notice;
    return { target, fire, held };
  };

  it('lays out at once with nothing pressed', () => {
    const { target, held } = page();
    let runs = 0;
    const hold = holdWhilePressed(target, held, () => (runs += 1));
    hold.place();
    assert.equal(runs, 1);
    hold.stop();
  });

  it('waits while a notice is pressed and lays out a moment after the press ends', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const { target, fire, held } = page();
      let runs = 0;
      const hold = holdWhilePressed(target, held, () => (runs += 1));
      fire('pointerdown', true);
      hold.place();
      assert.equal(runs, 0);
      fire('pointerup', false);
      mock.timers.tick(PRESS_SETTLE_MS - 1);
      assert.equal(runs, 0);
      mock.timers.tick(1);
      assert.equal(runs, 1);
      hold.place();
      assert.equal(runs, 2);
      hold.stop();
    } finally {
      mock.timers.reset();
    }
  });

  it('gives up waiting after a long press, and at once when the next press lands elsewhere', () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      const { target, fire, held } = page();
      let runs = 0;
      const hold = holdWhilePressed(target, held, () => (runs += 1));
      fire('pointerdown', true);
      mock.timers.tick(PRESS_HOLD_MS);
      assert.equal(runs, 1);
      fire('pointerdown', true);
      fire('pointerdown', false);
      assert.equal(runs, 2);
      hold.stop();
    } finally {
      mock.timers.reset();
    }
  });
});
