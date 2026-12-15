import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { SlideNode } from '@openartifactsai/slides-core';
import { scaleNode } from '../src/lib/scale.ts';

describe('scaling words with their own look', () => {
  it('scales a word look’s size and tracking with the text, within the size range', () => {
    const node: SlideNode = {
      kind: 'text',
      tag: 'p',
      style: { 'font-size': '40px' },
      runs: [
        { text: 'plain ' },
        { text: 'set apart', marks: { look: { 'font-size': '48px', 'letter-spacing': '2px', 'font-family': 'Georgia' } } },
        { text: ' huge', marks: { look: { 'font-size': '300px' } } },
      ],
    };
    const scaled = scaleNode(node, 2, [0], new Map(), true);
    assert.ok(scaled.kind === 'text');
    assert.equal(scaled.style['font-size'], '80px');
    assert.deepEqual(scaled.runs[1]!.marks?.look, { 'font-size': '96px', 'letter-spacing': '4px', 'font-family': 'Georgia' });
    assert.equal(scaled.runs[2]!.marks?.look?.['font-size'], '400px');
    assert.equal(scaled.runs[0]!.marks, undefined);
  });
});
