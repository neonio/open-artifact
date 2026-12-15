import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FRAME_REFUSED, LINK_REFUSED, markupRefusal, nameRefusal } from '../src/runtime/markup-guard.ts';

test('frames and links are refused by name, any part between colons', () => {
  assert.equal(nameRefusal('iframe'), FRAME_REFUSED);
  assert.equal(nameRefusal('IFRAME'), FRAME_REFUSED);
  assert.equal(nameRefusal('a:link:b'), LINK_REFUSED);
  assert.equal(nameRefusal('svg:fencedframe'), FRAME_REFUSED);
  assert.equal(nameRefusal('div'), null);
  assert.equal(nameRefusal('linkage'), null);
  assert.equal(nameRefusal('framed'), null);
});

test('markup holding a frame or a link start tag is refused', () => {
  assert.equal(markupRefusal('<p>hi</p><iframe src="x">'), FRAME_REFUSED);
  assert.equal(markupRefusal('<x:link rel="preconnect" href="//a">'), LINK_REFUSED);
  assert.equal(markupRefusal('<object/>'), FRAME_REFUSED);
  assert.equal(markupRefusal('<p>a <linked> b</p>'), null);
  assert.equal(markupRefusal('<div class="frame">x</div>'), null);
});
