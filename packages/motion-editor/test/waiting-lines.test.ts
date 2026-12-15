import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { lineAt, makingLine, nextLine, waitingLines, type LineStep } from '../src/player/waiting-lines.ts';

describe('what the pointer says while a film is made', () => {
  it('plans, then makes the first scene, then gives tips', () => {
    const before = waitingLines(null, 'Agent', { edits: true, mouse: true });
    assert.equal(before.first, 'Agent is working…');
    assert.deepEqual(before.doing, ['Planning your scenes…']);
    const lines = waitingLines({ of: 4, first: 'Morning bake' }, 'Agent', { edits: true, mouse: true });
    assert.equal(lines.first, 'Planned 4 scenes');
    assert.deepEqual(lines.doing, ['Making “\u2068Morning bake\u2069”…']);
    assert.deepEqual(lines.tips, ['Pause and double-click text to edit it.', 'Drag a scene\u2019s edge to change its length.', 'Ask the agent to change anything.', 'Edits save automatically.']);
    assert.deepEqual(waitingLines({ of: 1, first: 'Only' }, 'Agent', { edits: false, mouse: true }).tips, ['Ask the agent to change anything.']);
  });

  it('cuts a long scene name until the line fits', () => {
    const line = makingLine('A very long scene name that goes on and on', (text) => text.length <= 24);
    assert.equal(line, 'Making “\u2068A very long…\u2069”…');
  });

  it('steps through the lines, each tip once, and holds still with less motion', () => {
    const lines = waitingLines({ of: 3, first: 'One' }, 'Agent', { edits: false, mouse: false });
    let step: LineStep | null = { at: -1, shown: 0 };
    const said: string[] = [lineAt(step, lines)];
    while ((step = nextLine(step, lines, false)) !== null) said.push(lineAt(step, lines));
    assert.deepEqual(said, ['Planned 3 scenes', 'Making “\u2068One\u2069”…', 'Ask the agent to change anything.', 'Making “\u2068One\u2069”…']);
    assert.equal(nextLine({ at: 0, shown: 0 }, lines, true), null);
  });
});
