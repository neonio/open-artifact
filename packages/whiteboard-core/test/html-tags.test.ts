import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ARTIFACT_CLIPBOARD_ATTRIBUTE, clipboardTextIsFileNames, lonePictureHtml, ownClipboardHtml } from '../src/clipboard.ts';
import { decodeHtmlEntities, htmlPieces, readHtmlText, type HtmlPiece } from '../src/html-tags.ts';

const pieces = (html: string): (HtmlPiece | undefined)[] => [...htmlPieces(html)];

describe('reading clipboard HTML', () => {
  it('gives tags with their attributes, comments and the text between, in order', () => {
    const read = pieces('<p class="a" data-x=\'1\' hidden>hi &amp; bye</p><!--note--><br/>');
    assert.equal(read.length, 5);
    const [open, text, close, comment, br] = read;
    assert.ok(open && 'tag' in open && open.tag.name === 'p' && !open.tag.closing);
    assert.deepEqual([...open.tag.attributes], [['class', 'a'], ['data-x', '1'], ['hidden', '']]);
    assert.ok(text && 'text' in text && text.text === 'hi &amp; bye');
    assert.ok(close && 'tag' in close && close.tag.closing && close.tag.name === 'p');
    assert.ok(comment && 'comment' in comment && comment.comment === 'note');
    assert.ok(br && 'tag' in br && br.tag.name === 'br');
  });

  it('reads character references in attribute values, and stops at a tag it cannot read', () => {
    const [img] = pieces('<IMG ALT="a &quot;b&quot; &#x1F44D;">');
    assert.ok(img && 'tag' in img && img.tag.name === 'img');
    assert.equal(img.tag.attributes.get('alt'), 'a "b" \u{1f44d}');
    assert.deepEqual(pieces('<p class="open>text'), [undefined]);
    assert.equal(decodeHtmlEntities('&lt;&nbsp;&bogus;&#0;'), '<\u00a0&bogus;&#0;');
  });

  it('passes a lone angle bracket through as text and skips doctype lines', () => {
    const read = pieces('<!DOCTYPE html>a < b');
    assert.deepEqual(
      read.map((piece) => (piece && 'text' in piece ? piece.text : '?')),
      ['a ', '<', ' b'],
    );
  });

  it('leaves out scripts, styles and drawings with what they hold', () => {
    const read = pieces('<style>p > b { color: red }</style><p>a<script>if (x < 1) y();</script>b</p><SVG><text>c</text></svg>d');
    assert.deepEqual(
      read.map((piece) => (piece === undefined ? '?' : 'text' in piece ? piece.text : 'tag' in piece ? `${piece.tag.closing ? '/' : ''}${piece.tag.name}` : '#')),
      ['p', 'a', 'b', '/p', 'd'],
    );
    assert.deepEqual(pieces('<p>a<style>never closed'), [{ tag: { name: 'p', closing: false, attributes: new Map(), from: 0, to: 3 } }, { text: 'a', from: 3, to: 4 }]);
  });

  it('stops at a comment or declaration that never closes', () => {
    assert.deepEqual(pieces('a<!-- open'), [{ text: 'a', from: 0, to: 1 }, undefined]);
    assert.deepEqual(pieces('<!DOCTYPE html'), [undefined]);
  });
});

describe('reading pasted text strictly', () => {
  it('reads the references clipboard text uses', () => {
    assert.equal(readHtmlText('Tom &amp; Jerry &mdash; &ldquo;hi&rdquo;&hellip; &#169; &#x1F600; AT&T'), 'Tom & Jerry \u2014 \u201chi\u201d\u2026 \u00a9 \u{1f600} AT&T');
  });

  it('gives up on a reference it does not know', () => {
    assert.equal(readHtmlText('a &copy; b'), undefined);
    assert.equal(readHtmlText('&AMP;'), undefined);
    assert.equal(readHtmlText('&#0;'), undefined);
    assert.equal(readHtmlText('&#xD800;'), undefined);
    assert.equal(readHtmlText('&#x110000;'), undefined);
  });
});

describe('a copied picture alone', () => {
  it('is one picture inside page wrappers and fragment marks', () => {
    assert.equal(lonePictureHtml('<img src="https://x.dev/a.png">'), true);
    assert.equal(lonePictureHtml('<html><head><meta charset="utf-8"></head><body><!--StartFragment--><img src="a.png" alt="A"><!--EndFragment--></body></html>\0'), true);
    assert.equal(lonePictureHtml('<p><img src="a.png"></p>'), false);
    assert.equal(lonePictureHtml('<img src="a.png"> caption'), false);
    assert.equal(lonePictureHtml('<img src="a.png"><img src="b.png">'), false);
    assert.equal(lonePictureHtml(''), false);
  });

  it('makes a picture’s address in the text count as its file name', () => {
    const files = [{ name: 'image.png' }];
    assert.equal(clipboardTextIsFileNames(files, 'cat pictures', '<meta charset="utf-8"><img src="https://x.dev/cat.png">'), true);
    assert.equal(clipboardTextIsFileNames(files, 'cat pictures', '<p>cat pictures</p>'), false);
    assert.equal(clipboardTextIsFileNames(files, 'cat pictures'), false);
  });

  it('knows the open artifacts’ own clipboard', () => {
    assert.equal(ownClipboardHtml(`<span ${ARTIFACT_CLIPBOARD_ATTRIBUTE}="x">a</span>`), true);
    assert.equal(ownClipboardHtml('<span data-open-artifacts-object="x">a</span>'), true);
    assert.equal(ownClipboardHtml('<span>a</span>'), false);
  });
});
