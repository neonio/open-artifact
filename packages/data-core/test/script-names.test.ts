import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readMentionedNames, readTopLevelNames } from '../src/script-names.ts';

describe('page script names', () => {
  it('lists the names a script declares at its top level', () => {
    const script = `
      const palette = ['#000', '#fff'], size = 3;
      let { total, rows: list = [], ...rest } = summary(), [first, , third = 2] = pairs;
      var counter = 0
      function draw(at) { const inner = at; return inner; }
      async function* stream() {}
      class Chart extends Base {}
      if (ready) { const hidden = 1; }
      for (const item of items) {}
      const late = (function () { var deep = 1; return deep; })()
      let after = 1
    `;
    assert.deepEqual(readTopLevelNames(script), ['palette', 'size', 'total', 'list', 'rest', 'first', 'third', 'counter', 'draw', 'stream', 'Chart', 'late', 'after']);
  });

  it('lists the names a script reads, leaving out property names', () => {
    const names = readMentionedNames('drawChart(palette.primary, data?.rows); const label = `${title.text}`;');
    assert.equal(names.has('drawChart'), true);
    assert.equal(names.has('palette'), true);
    assert.equal(names.has('title'), true);
    assert.equal(names.has('primary'), false);
    assert.equal(names.has('rows'), false);
    assert.equal(names.has('text'), false);
  });
});
