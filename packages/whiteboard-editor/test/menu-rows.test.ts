import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { rowsLeftOut, type LeftOutFacts } from '../src/lib/menu-rows.ts';

const plain: LeftOutFacts = { locked: false, readOnly: false, partPicked: false, groupTooDeep: false };
const refused = (...ids: string[]): Record<string, string> => Object.fromEntries(ids.map((id) => [id, 'no']));

describe('refused menu rows left out', () => {
  it('drops clipboard and tidying rows that cannot run, keeps the rest greyed', () => {
    const out = rowsLeftOut(refused('copy', 'copy-element-link', 'tidy', 'select-all', 'fit', 'front'), plain);
    assert.deepEqual([...out].sort(), ['copy', 'copy-element-link', 'tidy']);
  });

  it('keeps a Group refusal only when the groups would nest too deep', () => {
    assert.ok(rowsLeftOut(refused('group'), plain).has('group'));
    assert.ok(!rowsLeftOut(refused('group'), { ...plain, groupTooDeep: true }).has('group'));
  });

  it('drops both restacking rows when neither way works', () => {
    assert.ok(!rowsLeftOut(refused('front'), plain).has('front'));
    assert.deepEqual([...rowsLeftOut(refused('front', 'back'), plain)].sort(), ['back', 'front']);
  });

  it('drops editing rows on a read-only board and moving rows on locked items', () => {
    const edits = refused('paste', 'delete', 'move', 'lock', 'add-note', 'row-above', 'select-all');
    assert.deepEqual([...rowsLeftOut(edits, { ...plain, readOnly: true })].sort(), ['add-note', 'delete', 'lock', 'move', 'paste', 'row-above']);
    const locked = refused('delete', 'move', 'rename', 'lock', 'paste');
    assert.deepEqual([...rowsLeftOut(locked, { ...plain, locked: true })].sort(), ['delete', 'move', 'rename']);
  });

  it('drops what a picked layer cannot do on its own', () => {
    assert.deepEqual([...rowsLeftOut(refused('alt', 'resize', 'delete'), { ...plain, partPicked: true })].sort(), ['alt', 'resize']);
  });

  it('leaves out nothing that is not refused', () => {
    assert.equal(rowsLeftOut({}, { locked: true, readOnly: true, partPicked: true, groupTooDeep: false }).size, 0);
  });
});
