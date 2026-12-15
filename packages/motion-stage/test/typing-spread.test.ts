import assert from 'node:assert/strict';
import { test } from 'node:test';
import { spreadTyped } from '../src/runtime/typing/spread.ts';

test('typed words keep the nodes of a line set word by word', () => {
  assert.deepEqual(spreadTyped(['Hello ', 'world'], 'Hello world', 'Hello there world').data, ['Hello there ', 'world']);
  // What follows a shared space is typed into the node that space is in.
  assert.deepEqual(spreadTyped(['Hello ', 'world'], 'Hello world', 'Hello earth').data, ['Hello earth', '']);
  assert.deepEqual(spreadTyped(['Hello', ' world'], 'Hello world', 'Hello earth').data, ['Hello', ' earth']);
});

test('spaces a browser would not draw become no-break spaces, and an empty line keeps a caret', () => {
  assert.deepEqual(spreadTyped(['Go'], 'Go', 'Go ').data, ['Go\u00a0']);
  assert.deepEqual(spreadTyped(['Go'], 'Go', '').data, ['\u200b']);
  assert.deepEqual(spreadTyped(['ab'], 'ab', ' ab').data, ['\u00a0ab']);
});

test('each unit of the typed words knows its node and offset', () => {
  const { at } = spreadTyped(['One ', 'two'], 'One two', 'One tw');
  assert.deepEqual(at[0], [0, 0]);
  assert.deepEqual(at[4], [1, 0]);
  assert.deepEqual(at[5], [1, 1]);
});
