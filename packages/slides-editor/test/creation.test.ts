import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { CREATION_TIPS, plannedIds, turnAnnouncement, workingLine, workingText } from '../src/services/creation-plan.ts';

describe('planned slides', () => {
  it('lists outline ids with no file, once, in outline order', () => {
    assert.deepEqual(plannedIds(['a', 'b', 'c', 'b', 'd'], { a: 1, c: 1 }), ['b', 'd']);
    assert.deepEqual(plannedIds(['a', 'b'], new Set(['a', 'b'])), []);
    assert.deepEqual(plannedIds([], {}), []);
  });

  it('does not take inherited keys for files', () => {
    assert.deepEqual(plannedIds(['toString', 'x'], {}), ['toString', 'x']);
  });
});

describe('working status lines', () => {
  const timing = { tipInitialDelay: 3000, tipRotation: 5000, lateAfter: 480_000 };
  it('shows the label, the usual time, each tip once, then the usual time until it is late', () => {
    assert.deepEqual(workingLine(0, 2, timing), { line: 'label', forMs: 3000 });
    assert.deepEqual(workingLine(3000, 2, timing), { line: 'usual', forMs: 5000 });
    assert.deepEqual(workingLine(9500, 2, timing), { line: 0, forMs: 3500 });
    assert.deepEqual(workingLine(13_000, 2, timing), { line: 1, forMs: 5000 });
    assert.deepEqual(workingLine(18_000, 2, timing), { line: 'usual', forMs: 462_000 });
    assert.equal(workingLine(480_000, 2, timing).line, 'late');
  });

  it('skips the tips with reduced motion', () => {
    assert.deepEqual(workingLine(9500, 0, timing), { line: 'usual', forMs: 470_500 });
  });

  it('words each line', () => {
    assert.equal(workingText('label', 'Agent'), 'Agent is working…');
    assert.equal(workingText('usual', 'Agent'), 'Usually a few minutes');
    assert.equal(workingText('late', 'Agent'), 'Taking longer than usual');
    assert.equal(workingText(0, 'Agent'), CREATION_TIPS[0]);
  });
});

describe('turn announcements', () => {
  it('announces a new deck as ready', () => {
    assert.equal(turnAnnouncement({ creating: true, touched: 8, before: 0, after: 8 }), 'Presentation ready, 8 slides');
    assert.equal(turnAnnouncement({ creating: true, touched: 1, before: 0, after: 1 }), 'Presentation ready, 1 slide');
  });

  it('counts updated slides', () => {
    assert.equal(turnAnnouncement({ creating: false, touched: 3, before: 10, after: 10 }), '3 slides updated');
    assert.equal(turnAnnouncement({ creating: false, touched: 1, before: 10, after: 11 }), '1 slide updated');
  });

  it('tells outline-only changes and silence', () => {
    assert.equal(turnAnnouncement({ creating: false, touched: 0, before: 10, after: 8 }), 'Presentation updated, 8 slides in all');
    assert.equal(turnAnnouncement({ creating: false, touched: 0, before: 2, after: 0 }), 'Presentation updated, no slides left');
    assert.equal(turnAnnouncement({ creating: false, touched: 0, before: 4, after: 4 }), null);
    assert.equal(turnAnnouncement({ creating: true, touched: 0, before: 0, after: 0 }), null);
  });
});
