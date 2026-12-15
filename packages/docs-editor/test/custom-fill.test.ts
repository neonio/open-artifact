import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { contrastRatio } from '@openartifactsai/ui/color';
import { READABLE, fillHex, readableFill, readsWell } from '../src/tables/custom-fill.ts';

describe('a cell fill of one’s own', () => {
  it('keeps a fill as #rrggbb, whatever it was written as', () => {
    assert.equal(fillHex('rgb(51, 140, 237)'), '#338ced');
    assert.equal(fillHex('#ABC'), '#aabbcc');
    assert.equal(fillHex('not a colour'), null);
  });

  it('says whether the text reads on the fill', () => {
    assert.equal(readsWell('#ffffff', '#111111'), true);
    assert.equal(readsWell('#333333', '#111111'), false);
  });

  it('lightens a fill under dark text and darkens one under light text until the text reads', () => {
    const lighter = readableFill('#1d3f8f', '#1f1f1f')!;
    assert.ok(contrastRatio('#1f1f1f', lighter)! >= READABLE, lighter);
    assert.ok(contrastRatio('#1f1f1f', '#1d3f8f')! < READABLE, 'the start is too dark');
    const darker = readableFill('#9cc4f5', '#ffffff')!;
    assert.ok(contrastRatio('#ffffff', darker)! >= READABLE, darker);
  });
});
