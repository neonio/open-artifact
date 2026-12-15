/**
 * A key function given to `data()` that cannot read a leftover child (it has no data) keys it as having none instead
 * of stopping the page; other errors, and children outside a page element, still throw.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as d3Selection from 'd3-selection';
import { guardDataKeys } from '../src/page/d3.ts';

interface FakeNode {
  nodeType: number;
  parentNode: FakeNode | null;
  ownerDocument: { documentElement: FakeNode | null; body: FakeNode | null };
  __data__?: unknown;
}

const doc: FakeNode['ownerDocument'] = { documentElement: null, body: null };
const element = (parentNode: FakeNode | null, data?: unknown): FakeNode => ({ nodeType: 1, parentNode, ownerDocument: doc, ...(data === undefined ? {} : { __data__: data }) });

interface Row {
  id: string;
}

/** The parts of a d3 join the tests read. */
interface Joined {
  nodes(): unknown[];
  exit(): { nodes(): unknown[] };
  enter(): { size(): number };
}

/** Joins `rows` by `key` to the `children` of `parent`, as a page script would (`d3.select(g).selectAll(…).data(…)`). */
function join(parent: FakeNode, children: FakeNode[], key: (row: Row) => string): Joined {
  const picked: { selectAll(pick: () => FakeNode[]): { data(rows: Row[], key: (row: Row) => string): Joined } } = Reflect.apply(d3Selection.select, undefined, [parent]);
  return picked.selectAll(() => children).data(rows, key);
}
const byId = (row: Row): string => row.id;
const rows: Row[] = [{ id: 'a' }, { id: 'b' }];

describe('data() key functions', () => {
  guardDataKeys();

  it('keys a leftover child with no data as having none', () => {
    const group = element(null);
    const kept = element(group, { id: 'a' });
    const leftover = element(group);
    const joined = join(group, [kept, leftover], byId);
    assert.deepEqual(joined.nodes(), [kept]);
    assert.deepEqual(joined.exit().nodes(), [leftover]);
    assert.equal(joined.enter().size(), 1);
  });

  it('still throws errors other than a TypeError', () => {
    const group = element(null);
    const child = element(group);
    const failing = (): string => {
      throw new RangeError('no');
    };
    assert.throws(() => join(group, [child], failing), RangeError);
  });

  it('still throws for a child that is not directly under the page element', () => {
    const group = element(null);
    const inner = element(group);
    const deep = element(inner);
    assert.throws(() => join(group, [deep], byId), TypeError);
  });

  it('still throws under <body>', () => {
    const body = element(null);
    doc.body = body;
    try {
      const child = element(body);
      assert.throws(() => join(body, [child], byId), TypeError);
    } finally {
      doc.body = null;
    }
  });
});
