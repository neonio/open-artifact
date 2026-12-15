import assert from 'node:assert/strict';
import { it } from 'node:test';
import { fontResources } from '../src/render/recover-fonts.ts';

it('finds only matching web font files and preserves each range and style', () => {
  const css = `
    @font-face{font-family:"Other";src:url(https://fonts.gstatic.com/s/other.woff2)}
    @font-face{font-family:Sample;src:url(https://fonts.gstatic.com.e.invalid/one.woff2)}
    @font-face{font-family:'Sample';font-weight:200 800;font-style:italic;
      src:url('https://fonts.gstatic.com/s/one.woff2') format('woff2');unicode-range:U+0000-00FF}
    @font-face{font-family:sample;src:url(https://fonts.gstatic.com/s/two.woff2)}
  `;
  const result = fontResources(css, { url: 'https://fonts.googleapis.com/css2?family=Sample', family: 'Sample', sheet: true });
  assert.deepEqual(result.map(f => f.url), ['https://fonts.gstatic.com/s/one.woff2', 'https://fonts.gstatic.com/s/two.woff2']);
  assert.deepEqual(result[0]?.descriptors, { weight: '200 800', style: 'italic', unicodeRange: 'U+0000-00FF', display: 'swap' });
  assert.equal(result[1]?.descriptors?.weight, 'normal');
});
