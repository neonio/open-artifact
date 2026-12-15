import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
// @ts-expect-error: a plain .mjs build script, without type declarations.
import { buildCommentsCss, commentsCssModule } from '../scripts/build-comments-css.mjs';

const generated = readFileSync(new URL('../src/collab/cds/comments-css.ts', import.meta.url), 'utf8');

describe('comments stylesheet', () => {
  it('comments-css.ts is current with comments.css and the views’ classes', async () => {
    const expected = commentsCssModule(await buildCommentsCss());
    assert.ok(generated === expected, 'run node packages/editor-kit/scripts/build-comments-css.mjs');
  });

  it('defines the tokens and utilities the views use', () => {
    for (const rule of ['.bg-surface-2{', '.text-body{', '.h-control{', '.gap-xs{gap:var(--cds-gap-xs)}', '[data-mode=dark]']) {
      assert.ok(generated.includes(rule), rule);
    }
  });

  it('draws a pin’s sharp corner at the bottom left, and the focus ring over an open pin’s accent ring', () => {
    assert.ok(generated.includes('.rounded-bl-none{border-bottom-left-radius:0}'));
    const open = generated.indexOf('.aria-expanded\\\\:shadow-');
    const focused = generated.indexOf('.aria-expanded\\\\:focus-visible\\\\:shadow-focus');
    assert.ok(open > 0 && focused > open, 'the focus ring comes after the open ring');
  });
});
