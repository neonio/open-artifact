import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { NoteElement } from '@openartifactsai/whiteboard-core';
import { fieldStepFits, fieldStepOf, withFields } from '../src/lib/edit-field-steps.ts';

const note = (patch: Partial<Omit<NoteElement, 'type'>> = {}): NoteElement => ({ type: 'note', id: 'n', x: 0, y: 0, w: 180, h: 180, color: 'yellow', text: 'Plan', tilt: 0, ...patch }) as NoteElement;

describe('fieldStepOf', () => {
  it('records the fields a change set, before and after', () => {
    const step = fieldStepOf(note(), note({ size: 'large', h: 220 }));
    assert.deepEqual(step, { words: 'Plan', fields: ['h', 'size'], was: { h: 180, size: undefined }, now: { h: 220, size: 'large' } });
  });

  it('leaves changes to the words (typing) and no-ops alone', () => {
    assert.equal(fieldStepOf(note(), note({ text: 'Plans' })), undefined);
    assert.equal(fieldStepOf(note(), note()), undefined);
  });
});

describe('fieldStepFits', () => {
  const step = fieldStepOf(note(), note({ color: 'blue' }))!;

  it('fits while the words and the fields are as the change left them', () => {
    assert.equal(fieldStepFits(step, note({ color: 'blue' }), 'undo'), true);
    assert.equal(fieldStepFits(step, note(), 'redo'), true);
  });

  it('does not fit once the words or the fields moved on', () => {
    assert.equal(fieldStepFits(step, note({ color: 'blue', text: 'Planned' }), 'undo'), false);
    assert.equal(fieldStepFits(step, note({ color: 'green' }), 'undo'), false);
    assert.equal(fieldStepFits(step, note({ color: 'blue' }), 'redo'), false);
  });
});

describe('withFields', () => {
  it('sets fields and takes off the ones set to nothing', () => {
    const big = note({ size: 'large', h: 220 });
    assert.deepEqual(withFields(big, { size: undefined, h: 180 }), note());
    assert.equal('size' in withFields(big, { size: undefined }), false);
  });
});
