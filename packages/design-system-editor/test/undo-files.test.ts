import assert from 'node:assert/strict';
import { it } from 'node:test';
import { dirtyPaths, fileMap, useFiles } from '../src/state/files.ts';

const file = 'notes.md';
function project(server: Record<string, string>) {
  const listing = Object.fromEntries(Object.entries(server).map(([path, text]) => [path, { hash: 'a', size: text.length }]));
  useFiles.setState({ undo: [], redo: [], preview: null, conflicts: [] });
  useFiles.getState().load({ title: 'Book', server, listing, readOnly: false });
  return useFiles.getState();
}

it('undo and redo keep changes from another editor even between two keystrokes', () => {
  const book = project({ [file]: 'start\nrest\n' });
  book.edit({ [file]: 'mine\nrest\n' }, 'type');
  book.acknowledge({ [file]: { hash: 'b', text: 'mine\nrest\n', adopt: true } });
  book.acknowledge({ [file]: { hash: 'c', text: 'mine\ntheirs\n', adopt: true } });
  book.edit({ [file]: 'more\ntheirs\n' }, 'type');
  book.undoStep();
  assert.equal(useFiles.getState().texts[file], 'mine\ntheirs\n');
  book.undoStep();
  assert.equal(useFiles.getState().texts[file], 'start\ntheirs\n');
  book.redoStep();
  assert.equal(useFiles.getState().texts[file], 'mine\ntheirs\n');
  book.redoStep();
  assert.equal(useFiles.getState().texts[file], 'more\ntheirs\n');
});

it('undo of a new section removes it after a receipt arrived, and redo creates it again', () => {
  const book = project({});
  book.edit({ [file]: 'first' });
  book.acknowledge({ [file]: { hash: 'b', text: 'first', adopt: true } });
  book.undoStep();
  assert.equal(fileMap(useFiles.getState()).has(file), false);
  assert.deepEqual(dirtyPaths(useFiles.getState()), [file]);
  book.acknowledge({ [file]: { hash: null, adopt: true } });
  book.redoStep();
  assert.equal(useFiles.getState().texts[file], 'first');
  assert.deepEqual(dirtyPaths(useFiles.getState()), [file]);
});

it('undo of a new file awaiting its first receipt keeps a pending deletion', () => {
  const book = project({});
  book.edit({ [file]: 'first' });
  book.undoStep();
  assert.deepEqual(dirtyPaths(useFiles.getState()), []);
  book.acknowledge({ [file]: { hash: 'b', text: 'first', keep: true } });
  assert.deepEqual(dirtyPaths(useFiles.getState()), [file]);
  assert.equal(fileMap(useFiles.getState()).has(file), false);
});

it('a conflicting change leaves every part of a multi-file command alone', () => {
  const book = project({ [file]: 'A', 'README.md': 'B' });
  book.edit({ [file]: 'C', 'README.md': 'D' });
  book.acknowledge({ [file]: { hash: 'b', text: 'E', adopt: true } });
  book.undoStep();
  assert.deepEqual(useFiles.getState().texts, { [file]: 'E', 'README.md': 'D' });
  assert.equal(useFiles.getState().redo.length, 0);
});

it('undo keeps later changes to other tokens and the last save receipt', () => {
  const name = 'tokens.json';
  const index = 'design-system.json';
  const tokens = (ink: string, paper: string) => JSON.stringify({ colors: [{ name: 'ink', value: ink }, { name: 'paper', value: paper }] });
  const book = project({ [name]: tokens('black', 'white'), [index]: '{"title":"Book"}' });
  book.edit({ [name]: tokens('blue', 'white'), [index]: '{"title":"Blue book"}' });
  book.acknowledge({
    [name]: { hash: 'b', text: tokens('blue', 'cream'), adopt: true },
    [index]: { hash: 'c', text: '{"title":"Blue book","lastChange":{"by":"Ali"}}', adopt: true },
  });
  book.undoStep();
  assert.deepEqual(JSON.parse(useFiles.getState().texts[name]!), JSON.parse(tokens('black', 'cream')));
  assert.deepEqual(JSON.parse(useFiles.getState().texts[index]!), { title: 'Book', lastChange: { by: 'Ali' } });
  book.redoStep();
  assert.deepEqual(JSON.parse(useFiles.getState().texts[name]!), JSON.parse(tokens('blue', 'cream')));
  assert.deepEqual(JSON.parse(useFiles.getState().texts[index]!), { title: 'Blue book', lastChange: { by: 'Ali' } });
});
