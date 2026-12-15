import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { exportStem, fileName, pngNames } from '../src/lib/export-names.ts';

describe('Design download names', () => {
  it('separates reserved characters and strips invisible text while preserving the project title elsewhere', () => {
    assert.equal(fileName('... Enter  /\n  Exit \u202e% \t Now ...', 'pdf'), 'Enter Exit Now.pdf');
    assert.equal(fileName(' /%.\u200b ', 'html', { fallback: 'Home' }), 'Home.html');
    assert.equal(exportStem('...'), 'Design');
    assert.equal(fileName('Board', 'figma.html'), 'Board.figma.html');
  });

  it('avoids device names and preserves both budgets when the first cluster is too large', () => {
    assert.equal(fileName('CON', 'html'), '_CON.html');
    assert.equal(fileName('aux.data', 'pdf'), '_aux.data.pdf');
    assert.equal(fileName('Port', 'zip', { fallback: 'prn' }), 'Port.zip');
    assert.equal(fileName('.', 'zip', { fallback: 'lpt1' }), '_lpt1.zip');
    assert.equal(fileName('CONsider', 'png'), 'CONsider.png');
    const giant = 'a' + '\u0302'.repeat(200);
    const result = exportStem(giant, { detail: 'A'.repeat(200) });
    assert.equal(result, 'Design - ' + 'A'.repeat(91));
    assert.ok(Buffer.byteLength(fileName(giant, 'html', { detail: '\u4e00'.repeat(120) })) <= 240);
  });

  it('respects both budgets, leaves a page name visible and stops at a grapheme boundary', () => {
    assert.equal(exportStem('a'.repeat(120)), 'a'.repeat(100));
    assert.equal(fileName('a'.repeat(190), 'pdf'), 'a'.repeat(120) + '.pdf');
    assert.equal(fileName('\u6e56\u{1f33f}'.repeat(60), 'html'), '\u6e56\u{1f33f}'.repeat(33) + '\u6e56.html');
    assert.equal(exportStem('\u754c'.repeat(80), { detail: 'Map' }), '\u754c'.repeat(68) + ' - Map');
    assert.equal(exportStem('A'.repeat(99) + '\u{1f1e8}\u{1f1e6}'), 'A'.repeat(99));
    assert.equal(exportStem('a'.repeat(99) + '\u0915\u0941'), 'a'.repeat(99));
    const page = fileName('\u7530'.repeat(100), 'html', { detail: '\u{1f3d5}'.repeat(50) });
    assert.ok(page.startsWith('\u7530'.repeat(39)) && page.endsWith('\u{1f3d5}.html'));
    assert.ok(Buffer.byteLength(page) <= 240);
  });

  it('allocates unique archive names after folding case, sanitizing and applying the byte limit', () => {
    const name = pngNames();
    assert.equal(name('Th\u00e8me', 'Part'), 'Th\u00e8me.png');
    assert.equal(name('the\u0300me', 'Part'), 'th\u00e8me (2).png');
    assert.equal(name('THE\u0300ME (2)', 'Other'), 'TH\u00c8ME (2) (2).png');
    assert.equal(name('%', 'THE\u0300ME'), 'TH\u00c8ME (3).png');
    const long = '\u6e56\u{1f33f}'.repeat(30);
    assert.equal(name(long + 'A', 'One'), long + '.png');
    assert.equal(name(long + 'B', 'Two'), long + ' (2).png');
  });
});
