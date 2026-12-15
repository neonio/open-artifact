import assert from 'node:assert/strict';
import { it } from 'node:test';
import { readSize } from '../src/page/loading-space.ts';

it('uses only measurements for the same page, width and fragment', () => {
  const size = { key: 'first', total: 352, boxes: [[1, 102], [3, 61]] };
  assert.deepEqual(readSize(JSON.stringify(size), 'first'), size);
  assert.equal(readSize(JSON.stringify(size), 'other'), null);
  assert.equal(readSize('{', 'first'), null);
  assert.equal(readSize(null, 'first'), null);
  const malformed = { ...size, boxes: [[1, -3], [4, 39], [2, null], [401, 3], [3, 10000], null, 9] };
  assert.deepEqual(readSize(JSON.stringify(malformed), 'first')?.boxes, [[4, 39]]);
});
