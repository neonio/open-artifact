import assert from 'node:assert/strict';
import { it } from 'node:test';
import { assetKey, type AssetGroup, type AssetItem } from '@openartifactsai/design-system-core';
import { planSelectionMove } from '../src/lib/asset-move.ts';

const record = { name: 'one.png', blob: '17'.repeat(16), size: 210, type: 'image/png' };
const a = { name: record.name, group: 'A', blob: record.blob };
const b = { name: 'icons/two.png', group: 'B', path: 'assets/B/icons/two.png' };
const c = { name: 'three.png', group: 'L\u2019\u00e9t\u00e9', path: 'assets/L\u2019\u00e9t\u00e9/three.png' };

function move(selection: AssetItem[], destination = c.group, create = false, second: AssetItem = b) {
  const groups: Record<string, AssetGroup> = {
    A: { name: 'A', files: { 'one.png': record }, order: ['one.png'], tile: 'xl' },
    [assetKey(c.group)]: { name: c.group, order: [c.name], files: {}, caption: 'Keep me.' },
  };
  const current = [a, second, c].map((item) => ({ name: item.group, items: [item] }));
  const original = structuredClone(groups);
  const result = planSelectionMove(groups, Object.keys(groups), current, selection, destination, create);
  assert.deepEqual(groups, original);
  return result;
}

it('moves an uploaded record and a nested file in order, keeping other metadata and any tiles already there', () => {
  const plan = move([b, c, a]);
  assert.ok('moves' in plan);
  assert.deepEqual([...plan.moves], [[b.path, 'assets/L\u2019\u00e9t\u00e9/icons/two.png']]);
  const key = assetKey(c.group);
  assert.deepEqual(plan.groups, ['A', key]);
  assert.deepEqual(plan.assetGroups[key]!.order, [c.name, b.name, a.name]);
  assert.deepEqual(plan.assetGroups[key]!.files, { 'one.png': record });
  assert.equal(plan.assetGroups[key]!.caption, 'Keep me.');
  assert.deepEqual(plan.assetGroups.A, { name: 'A', files: {}, order: [], tile: 'xl' });
});

it('refuses a stale selection, a missing destination or an existing new group', () => {
  assert.deepEqual(move([{ ...a, blob: '20'.repeat(16) }, b]), { error: 'stale' });
  assert.deepEqual(move([a], 'Gone'), { error: 'stale' });
  assert.deepEqual(move([a], c.group, true), { error: 'collision' });
  assert.deepEqual(move([a], '../B', true), { error: 'name' });
});

it('does not let identically named uploads and files replace each other in a new group', () => {
  const sameName = { group: 'B', name: a.name, path: 'assets/B/one.png' };
  assert.deepEqual(move([a, sameName], 'Mixed', true, sameName), { error: 'collision' });
});
