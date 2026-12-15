import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setSectionFolded, unfoldSection, useFolds } from '../src/panels/folds.ts';

test('a folded section stays folded by name until it is unfolded or asked for', () => {
  setSectionFolded('titles', true);
  setSectionFolded('look', true);
  const before = useFolds.getState().folded;
  setSectionFolded('look', true);
  assert.equal(useFolds.getState().folded, before, 'folding again changes nothing');
  unfoldSection('titles');
  assert.deepEqual([...useFolds.getState().folded], ['look']);
});
