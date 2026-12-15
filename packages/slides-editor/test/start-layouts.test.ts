import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { makeLayout, nodeText, walkNodes, type Slide } from '@openartifactsai/slides-core';
import { changeLayoutChoices, hasTypedStarterText, slideInLayout } from '../src/lib/start-layouts.ts';

function firstText(slide: Slide): string {
  let text = '';
  walkNodes(slide, (node) => {
    if (node.kind !== 'text') return;
    text = nodeText(node);
    return false;
  });
  return text;
}

function typed(slide: Slide, words: string): Slide {
  const children = slide.children.map((node, i) => (i === 0 && node.kind === 'text' ? { ...node, runs: [{ text: words }] } : node));
  return { ...slide, children };
}

describe('changing the started slide’s layout', () => {
  it('offers Blank only until the first text box is typed in', () => {
    const slide = makeLayout('title', 's1');
    assert.ok(changeLayoutChoices(slide, { slideId: 's1', layout: 'title' }).includes('blank'));
    const edited = typed(slide, 'Quarterly review');
    assert.equal(hasTypedStarterText(edited, 'title'), true);
    assert.equal(changeLayoutChoices(edited, { slideId: 's1', layout: 'title' }).includes('blank'), false);
  });

  it('carries the typed title into the new layout and keeps the slide id', () => {
    const edited = typed(makeLayout('title', 's1'), 'Quarterly review');
    const next = slideInLayout(edited, 'title', 'bullets');
    assert.equal(next.id, 's1');
    assert.equal(firstText(next), 'Quarterly review');
    assert.equal(firstText(slideInLayout(makeLayout('title', 's1'), 'title', 'bullets')), firstText(makeLayout('bullets', 's1')));
  });
});
