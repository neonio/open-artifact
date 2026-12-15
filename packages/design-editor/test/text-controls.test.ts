import assert from 'node:assert/strict';
import { it } from 'node:test';
import { parseTemplate } from '@openartifactsai/dc';
import { hasTextControls } from '../src/lib/text-controls.ts';

it('keeps formatting on a rich text box and on a heading that uses flex', () => {
  const rich = parseTemplate('<div>Hello <strong>one</strong> and <em>two</em></div>').elements[0]!;
  const heading = parseTemplate('<h1><span>One</span> <span>Two</span></h1>').elements[0]!;
  assert.ok(hasTextControls(rich, 'block'));
  assert.ok(hasTextControls(heading, 'flex'));
});

it('treats a flex or grid container of inline labels as a layout group', () => {
  const row = parseTemplate('<div><span>One</span><span>Two</span></div>').elements[0]!;
  for (const display of ['grid', 'inline-grid', 'flex', 'inline-flex']) {
    assert.equal(hasTextControls(row, display), false);
  }
});
