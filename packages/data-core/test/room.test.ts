import assert from 'node:assert/strict';
import { it } from 'node:test';
import { readDashboardPosition } from '../src/room.ts';

it('accepts only a relative location, optional tab visibility and bounded follow references', () => {
  const pose = { progress: 0.51, panel: 0, hidden: true, follows: 'tab.27', leading: 45 };
  assert.deepEqual(readDashboardPosition({ ...pose, name: 'x', at: 'card', rows: [1] }), pose);
  const base = { panel: -1, progress: 1 };
  assert.deepEqual(readDashboardPosition({ ...base, hidden: false, follows: 'a/b', leading: 1e15 }, true, 9), base);
  assert.deepEqual(readDashboardPosition({ ...base, leading: 31 }, false), base);
  for (const invalid of [null, [pose], {}, { panel: 0 }, ...[-2, 1.25, '2'].map(panel => ({ ...pose, panel })),
    ...[-0.1, 1.01, NaN, Infinity, '0', null].map(progress => ({ ...pose, progress }))]) {
    assert.equal(readDashboardPosition(invalid), null);
  }
});
