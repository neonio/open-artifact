import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { DocState } from '@openartifactsai/docs-core';
import { ownAdded, partlyGone } from '../src/suggest/own-part.ts';

const char = (n: number, ch: string, id?: string) => ({ id: `s.${n}`, ch, ...(id ? { suggest: { id, op: 'ins' } } : {}) });
const docOf = (...inline: ReturnType<typeof char>[]) => ({ rev: 1, blocks: [{ id: 'b1', type: 'paragraph', inline }] }) as unknown as DocState;
const mine = (id: string) => id === 'sg_mine';

describe('the person\u2019s own suggested words, against a change from elsewhere', () => {
  const before = docOf(char(1, 'A'), char(2, 'x', 'sg_mine'), char(3, 'y', 'sg_mine'), char(4, 'z', 'sg_theirs'));

  it('remembers only the person\u2019s own added characters', () => {
    assert.deepEqual([...ownAdded(before, mine)].map(([id, chars]) => [id, [...chars]]), [['sg_mine', ['s.2', 's.3']]]);
  });

  it('tells when some of them went and the rest is still suggested; not when all went or none did', () => {
    const own = ownAdded(before, mine);
    assert.deepEqual(partlyGone(own, docOf(char(1, 'A'), char(3, 'y', 'sg_mine'))), ['sg_mine']);
    assert.deepEqual(partlyGone(own, docOf(char(1, 'A'))), []);
    assert.deepEqual(partlyGone(own, before), []);
    assert.deepEqual(partlyGone(own, docOf(char(1, 'A'), char(3, 'y', 'sg_mine'), char(5, 'w', 'sg_mine'))), ['sg_mine']);
  });
});
