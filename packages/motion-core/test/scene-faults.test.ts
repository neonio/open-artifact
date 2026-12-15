import assert from 'node:assert/strict';
import { test } from 'node:test';
import { continueFaultsText, continueRequest, parseSceneFault, sceneFaultWords, sceneFaultsText, type ReportedScene } from '../src/index.ts';

const NOTE = ' That is how it stood when Continue was pressed. If the code no longer has the fault, change nothing.';

test('a fault reads as its kind, its moment and its line, in the scene’s own file or another', () => {
  assert.equal(sceneFaultWords({ kind: 'name', when: 'init', in: 'scene', n: 2, line: 14 }, true), ' failed to load: a name is not defined, in init, at line 14 of its file.');
  assert.equal(sceneFaultWords({ kind: 'call', when: 'render', in: 'shared', n: 1, line: 3 }, false), ' failed to load: something that is not a function was called, in the first render, at line 3 of shared-1-….js.');
  assert.equal(sceneFaultWords({ when: 'later' }, false), ' failed to load in a timer, a listener, or a promise.');
  assert.equal(sceneFaultWords(undefined, false), ' failed to load.');
});

test('a fault from the stage keeps only what makes sense', () => {
  assert.deepEqual(parseSceneFault({ kind: 'nope', when: 'init', in: 'scene', n: 0, line: 3 }), { when: 'init' });
  assert.deepEqual(parseSceneFault({ kind: 'parse', in: 'shared', line: 9 }), { kind: 'parse', in: 'shared', line: 9 });
  assert.deepEqual(parseSceneFault({ kind: 'other', in: 'scene', n: 3 }), { kind: 'other' });
  assert.deepEqual(parseSceneFault('x'), {});
});

test('Continue names the shared file that failed first, then the scenes, alike ones on one line, then a note', () => {
  const scenes = [
    { why: { kind: 'name' as const, when: 'init' as const, in: 'scene' as const, n: 1, line: 4 } },
    {},
    { why: { kind: 'slow' as const, when: 'init' as const }, first: { why: { kind: 'parse' as const, in: 'shared' as const, line: 2 } } },
    { why: { kind: 'slow' as const, when: 'init' as const } },
  ];
  assert.equal(
    sceneFaultsText(scenes, [1, 3, 4]),
    ' shared.js failed to load: the file does not parse, at line 2 of its file.' +
      ' Scene 1 failed to load: a name is not defined, in init, at line 4 of its file.' +
      ' Scenes 3, 4 failed to load: it took too long, in init.' +
      NOTE,
  );
  assert.equal(sceneFaultsText(scenes, []), '');
  assert.equal(continueRequest(['3'], ' Scene 3 failed to load.').text, 'Continue the animation. Scenes left: 3. Scene 3 failed to load.');
});

test('scenes not played are not counted, and a fault in one of their files loses its line', () => {
  const reports: ReportedScene[] = [
    { id: 'a', state: 'final' },
    { id: 'gone', state: 'final' },
    { id: 'b', state: 'failed', why: { kind: 'name', when: 'init', in: 'scene', n: 3, line: 7 } },
    { id: 'c', state: 'failed', why: { kind: 'call', when: 'render', in: 'scene', n: 2, line: 1 } },
    { id: 'd', state: 'todo' },
  ];
  const played = new Set(['a', 'b', 'c', 'd']);
  assert.equal(
    continueFaultsText(reports, played, [2, 3, 4]),
    ' Scene 2 failed to load: a name is not defined, in init, at line 7 of its file.' + ' Scene 3 failed to load: something that is not a function was called, in the first render.' + NOTE,
  );
  assert.equal(continueFaultsText(null, null, [1]), '');
});
