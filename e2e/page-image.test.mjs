// The standalone copy of a live page that pictures are painted from (`packages/export-kit/src/page-image.ts`), in
// Chrome, with no artifact type and no daemon. The copy carries no stylesheet, so each element must compute in it as on
// the page: a page that set a heading, a cell, a link or a control to match its parent (`h2 { font-weight: 400 }`) must
// not get the browser's own bold heading, centred cell, blue link or control font back in the picture.
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, describe, it } from 'node:test';
import { findChrome, launch } from './lib/browser.mjs';
import { browserOff, fixtures, repoRoot } from './lib/target.mjs';

const T = { timeout: 60000 };
const skip = browserOff || !findChrome() ? 'no browser (E2E_BROWSER=0 or no Chrome)' : false;

/** Tags the browser styles, each set by the page to what its parent has (and, under `.under`, to other values). */
const CASES = `<style>
 body { font: 400 15px/1.5 Georgia, serif; color: rgb(30, 30, 30); }
 h2 { font-weight: 400; font-size: 15px; margin: 0; }
 th { font-weight: inherit; text-align: inherit; }
 a { color: inherit; text-decoration: none; }
 b, strong { font-weight: inherit; }
 em, i { font-style: inherit; }
 small { font-size: inherit; }
 code, pre { font-family: inherit; white-space: inherit; }
 button, input, select, textarea { font: inherit; color: inherit; letter-spacing: inherit; }
 center { text-align: inherit; }
 address { font-style: inherit; }
 ul.flat { list-style-type: inherit; }
 .under { font-weight: 700; color: rgb(200, 0, 0); letter-spacing: 2px; }
</style>
<div><h2>Plain heading</h2><table><tr><th>Head</th><td>cell</td></tr></table>
<p><a href="#x">link</a> <strong>strong</strong> <b>b</b> <em>em</em> <i>i</i> <small>small</small> <code>code</code></p>
<pre>pre text</pre><button>Button</button><input value="input"><select><option>opt</option></select><textarea>area</textarea>
<center>centre</center><address>addr</address><ul class="flat" style="list-style-type: square"><li>li</li></ul>
<div class="under"><h2 style="font-weight: 700">bold under bold</h2><button>red button</button><a href="#">red link</a>
<h2 style="font-weight: 400">light under bold</h2></div>
<a href="#" style="text-decoration: underline">underlined link</a></div>`;

const PROPS = ['font-weight', 'font-style', 'font-size', 'font-family', 'color', 'text-align', 'white-space-collapse', 'text-wrap-mode', 'letter-spacing', 'list-style-type', 'text-decoration-line'];

/** Every element of the page against its copy, laid out alone in a frame with no stylesheet: what differs. */
const COMPARE = `(async () => {
  const all = [...document.body.querySelectorAll('*')].filter((e) => !/^(style|script|option)$/.test(e.localName));
  all.forEach((e, i) => { if (!e.id) e.id = 'el' + i; });
  const html = await kit.captureHtml(document.body, 'raster');
  const frame = document.createElement('iframe');
  frame.style.cssText = 'width:1000px;height:800px;border:0';
  document.body.append(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write('<!doctype html><html><head></head><body style="margin:0">' + html + '</body></html>');
  doc.close();
  const diffs = [];
  let compared = 0;
  for (const e of all) {
    const twin = doc.getElementById(e.id);
    if (!twin) continue;
    compared++;
    const a = getComputedStyle(e), b = frame.contentWindow.getComputedStyle(twin);
    for (const p of ${JSON.stringify(PROPS)}) if (a.getPropertyValue(p) !== b.getPropertyValue(p)) diffs.push(e.localName + '#' + e.id + ' ' + p + ': page ' + a.getPropertyValue(p) + ', copy ' + b.getPropertyValue(p));
  }
  frame.remove();
  return { compared, diffs, bytes: html.length };
})()`;

describe('the copy of a page that pictures are painted from', { skip }, () => {
  let browser, kit;

  before(async () => {
    const { build } = await import('esbuild');
    const bundled = await build({
      stdin: { contents: `export { captureHtml } from './packages/export-kit/src/page-image.ts';`, resolveDir: repoRoot, loader: 'ts' },
      bundle: true,
      format: 'iife',
      globalName: 'kit',
      write: false,
      logLevel: 'error',
    });
    kit = bundled.outputFiles[0].text;
    browser = await launch({ width: 1000, height: 800 });
  });

  after(async () => {
    await browser?.close();
  });

  it('keeps headings, cells, links, strong text, code and controls as the page set them to match their parent', T, async () => {
    const page = await browser.load('about:blank');
    try {
      await page.evaluate(`document.body.innerHTML = ${JSON.stringify(CASES)}; document.head.append(...document.body.querySelectorAll('style')); 1`);
      await page.evaluate(`${kit}; 1`);
      const { compared, diffs } = await page.evaluate(COMPARE);
      assert.ok(compared >= 25, `compared ${compared} elements`);
      assert.deepEqual(diffs, []);
    } finally {
      await page.close();
    }
  });

  it('keeps the buttons of a page whose controls inherit the page’s font and colour', T, async () => {
    const page = await browser.load(pathToFileURL(path.join(fixtures, 'page-sample', 'index.html')).href);
    try {
      await page.evaluate(`${kit}; 1`);
      const { compared, diffs } = await page.evaluate(COMPARE);
      assert.ok(compared >= 10, `compared ${compared} elements`);
      assert.deepEqual(diffs, []);
    } finally {
      await page.close();
    }
  });
});
