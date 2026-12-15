import assert from 'node:assert/strict';
import { it } from 'node:test';
import { activityTargets, groupTargets } from '../src/lib/activity.ts';
import { serializeAnchor } from '../src/lib/comment-anchors.ts';

it('locates changes by family and row, ignoring generated copies', () => {
  const scale = (value: string) => JSON.stringify({ spacing: { tokens: [{ name: 'gap', value }] } });
  assert.deepEqual(activityTargets('tokens.json', scale('2px'), scale('3px')), [
    { section: 'spacing', item: serializeAnchor({ kind: 'token', name: 'gap', family: 'spacing' }) },
  ]);
  assert.deepEqual(activityTargets('tokens.css', undefined, ''), []);
  assert.deepEqual(activityTargets('api/tokens.md', undefined, ''), []);
  assert.deepEqual(activityTargets('tokens.json', scale('2px'), '{}'), [{ section: 'spacing' }]);
  assert.deepEqual(activityTargets('components/Cover/preview.html', undefined, ''), [{ section: 'overview' }]);
});

it('groups a large update by section but keeps small updates on individual items', () => {
  const changes = Array.from({ length: 5 }, (_, i) => ({ section: 'colors' as const, item: String(i) }));
  assert.deepEqual(groupTargets([...changes, { section: 'radius', item: 'pill' }]), [{ section: 'colors' }, { section: 'radius', item: 'pill' }]);
  assert.deepEqual(groupTargets([changes[0]!, changes[0]!]), [changes[0]]);
});
