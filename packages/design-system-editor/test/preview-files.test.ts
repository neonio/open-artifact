import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { missingPreviewFiles } from '../src/lib/preview-files.ts';

describe('what a component preview needs', () => {
  const card = 'components/Panel/preview.html';
  const index = { namespace: 'Atlas', libraries: [] };
  const missing = (html: string) => missingPreviewFiles(new Map([[card, html]]), index);

  it('ignores text, remote URLs and similarly named variables', () => {
    for (const html of ['<p>Atlas</p>', '<script src="https://example.org/react.js"></script>',
      '<script src="//example.org/ui"></script>', '<script>const AtlasMap = {};</script>']) {
      assert.deepEqual(missing(html), []);
    }
  });

  it('recognizes custom elements, local scripts and actual namespace references', () => {
    for (const html of ['<site-panel/>', '<script src="../widget.js"></script>', '<script>Atlas.Panel()</script>']) {
      assert.deepEqual(missing(html), ['components/bundle.js']);
    }
    assert.deepEqual(missingPreviewFiles(new Map([[card, '<site-panel/>'], ['components/bundle.js', '']]), index), []);
  });

  it('lists missing library files before the bundle and clears notices after repair', () => {
    const file = 'components/lib/widgets.js';
    const libs = { ...index, libraries: [{ name: 'widgets', version: '1', file }] };
    const files = new Map([[card, '<strong>Only text</strong>']]);
    assert.deepEqual(missingPreviewFiles(files, libs), [file]);
    files.set(file, '');
    assert.deepEqual(missingPreviewFiles(files, libs), ['components/bundle.js']);
    files.set('components/bundle.js', '');
    assert.deepEqual(missingPreviewFiles(files, libs), []);
  });
});
