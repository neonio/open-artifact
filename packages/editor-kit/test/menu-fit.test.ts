import assert from 'node:assert/strict';
import { it } from 'node:test';
import { PLAN_FLOOR, menuFit, plannedSide } from '../src/menu-fit.ts';

it('limits a menu to the free height unless its classes set their own limit', () => {
  assert.deepEqual(menuFit(), { maxHeight: 'var(--available-height)', overflowY: 'auto' });
  assert.deepEqual(menuFit('min-w-[220px]'), { maxHeight: 'var(--available-height)', overflowY: 'auto' });
  assert.equal(menuFit('max-h-[360px] w-[240px] overflow-y-auto'), undefined);
});

it('opens a planned panel on the side asked for when it has the room, or more room than the other', () => {
  // A trigger 300px from the top of an 800px window: 284 above, 464 below (less a 16px margin each way).
  const trigger = { top: 300, bottom: 336 };
  assert.deepEqual(plannedSide(trigger, 800, 250, 'top'), { side: 'top', maxHeight: undefined });
  assert.deepEqual(plannedSide(trigger, 800, 400, 'top'), { side: 'bottom', maxHeight: undefined });
  assert.deepEqual(plannedSide(trigger, 800, 400, 'bottom'), { side: 'bottom', maxHeight: undefined });
});

it('keeps a planned panel on the roomier side and caps it to that room, never under the floor', () => {
  const trigger = { top: 300, bottom: 336 };
  assert.deepEqual(plannedSide(trigger, 800, 600, 'top'), { side: 'bottom', maxHeight: 448 });
  assert.deepEqual(plannedSide({ top: 100, bottom: 130 }, 240, 300, 'bottom'), { side: 'bottom', maxHeight: PLAN_FLOOR });
});
