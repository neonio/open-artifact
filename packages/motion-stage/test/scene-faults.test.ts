import assert from 'node:assert/strict';
import { test } from 'node:test';
import { faultKind, sceneFault } from '../src/runtime/scenes/faults.ts';

const clues = { thrownLine: null, lines: () => 10, sceneNumber: (id: string) => (id === 'intro' ? 1 : id === 'end' ? 2 : 0) };
const thrown = <E extends Error>(error: E, stack: string): E => Object.assign(error, { stack });

test('what a scene threw is told by its kind, never its words', () => {
  assert.equal(faultKind(new ReferenceError('foo is not defined'), 'foo is not defined', false), 'name');
  assert.equal(faultKind(new ReferenceError("Cannot access 'x' before initialization"), "Cannot access 'x' before initialization", false), 'early');
  assert.equal(faultKind(new TypeError('x.map is not a function'), 'x.map is not a function', false), 'call');
  assert.equal(faultKind(new TypeError("Cannot read properties of null (reading 'x')"), "Cannot read properties of null (reading 'x')", false), 'nothing');
  assert.equal(faultKind(new TypeError('x is not iterable'), 'x is not iterable', false), 'loop');
  assert.equal(faultKind(new SyntaxError('Unexpected token'), 'Unexpected token', true), 'parse');
  assert.equal(faultKind(new SyntaxError('bad'), 'bad', false), 'selector');
  assert.equal(faultKind(new Error('init was cut off after 2.00 s'), 'init was cut off after 2.00 s', false), 'slow');
  assert.equal(faultKind('boom', 'boom', false), 'other');
});

test('a fault names the file and line it was thrown at, past the runner’s own line', () => {
  const own = { name: 'scene-end.js', in: 'scene' as const, n: 2 };
  const inShared = thrown(new TypeError('x is not a function'), 'TypeError: x\n    at f (module shared-2-tools.js:6:3)\n    at init (module scene-end.js:9:1)');
  assert.deepEqual(sceneFault(inShared, 'init', own, clues), { kind: 'call', when: 'init', in: 'shared', n: 2, line: 5 });
  const inScene = thrown(new ReferenceError('y is not defined'), 'ReferenceError: y\n    at render (module scene-intro.js:4:2)');
  assert.deepEqual(sceneFault(inScene, 'render', own, clues), { kind: 'name', when: 'render', in: 'scene', n: 1, line: 3 });
  assert.deepEqual(sceneFault(new TypeError('no frame'), 'later', own, clues), { kind: 'other', when: 'later' });
  // Code that does not parse: the line is where the page said it threw; past the end, something was left open.
  assert.deepEqual(sceneFault(new SyntaxError('Unexpected end'), 'read', own, { ...clues, thrownLine: 5 }), { kind: 'parse', in: 'scene', n: 2, line: 4 });
  assert.deepEqual(sceneFault(new SyntaxError('Unexpected end'), 'read', own, { ...clues, thrownLine: 12 }), { kind: 'open' });
  assert.deepEqual(sceneFault(new Error('Script error.'), 'read', own, clues), { when: 'read' });
});
