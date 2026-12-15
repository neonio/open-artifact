import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { followReducedMotion, PREVIEW_STILL_DRAWINGS } from '../src/lib/preview-motion.ts';

describe('the preview script for reduced motion', () => {
  it('can observe a preview in the interval before a replacement document element exists', () => {
    let refresh: (() => void) | undefined;
    let target: unknown;
    const doc = {
      defaultView: {
        matchMedia: () => ({ matches: true, addEventListener() {} }),
        requestAnimationFrame: (callback: () => void) => { refresh = callback; return 1; },
        MutationObserver: class {
          disconnect() {}
          observe(node: Node) { target = node; }
        },
      },
      documentElement: null, readyState: 'complete', querySelectorAll: () => [], addEventListener() {},
    };
    followReducedMotion(doc as unknown as Document);
    assert.ok(refresh);
    refresh();
    assert.equal(target, doc);
  });

  it('is plain JavaScript that stands on its own', () => {
    const body = /^<script>([\s\S]*)<\/script>$/.exec(PREVIEW_STILL_DRAWINGS)?.[1];
    assert.ok(body);
    assert.doesNotMatch(body, /<\/script/i);
    // Compiles, and asks nothing of the page it runs in until it is called with a document.
    assert.doesNotThrow(() => new Function('document', body.replace(/\(document\);$/, ';')));
  });
});
