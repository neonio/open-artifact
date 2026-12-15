import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ARTIFACT_CLIPBOARD_ATTRIBUTE } from '@openartifactsai/whiteboard-core';
import { pastedPictureAlt, tidyPaste, type PastedFlavors } from '../src/lib/paste-tidy.ts';
import { isPasteKey, isPlatformPasteKey, notePasteKey, pastingPlainText } from '../src/lib/plain-paste.ts';

const png = (bytes: number, name = 'image.png'): File => new File([new Uint8Array(bytes)], name, { type: 'image/png' });
const dataPng = (bytes: number): string => `data:image/png;base64,${Buffer.from(new Uint8Array(bytes)).toString('base64')}`;
const paste = (flavors: Partial<PastedFlavors>): PastedFlavors => ({ text: '', html: '', files: [], ...flavors });

describe('tidying a paste from another app', () => {
  it('turns chat emoji pictures back into emoji, in the HTML and in the text, and drops placeholders', () => {
    const html = '<span>nice <img data-stringify-emoji=":thumbsup:" src="https://emoji.example/1f44d.png" alt=":thumbsup:"></span>\ufffc';
    const tidied = tidyPaste(paste({ text: 'nice :thumbsup:\ufffc', html }), false);
    assert.notEqual(tidied, 'nothing');
    if (tidied === 'nothing') return;
    assert.equal(tidied.text, 'nice \u{1f44d}');
    assert.equal(tidied.html, '<span>nice \u{1f44d}</span>');
  });

  it('reads emoji with a skin tone from a sized picture address', () => {
    const html = '<img data-stringify-emoji=":+1::skin-tone-2:" src="https://emoji.example/apple/1f44d-1f3fb@2x.png">';
    const tidied = tidyPaste(paste({ text: 'ok :+1::skin-tone-2:', html }), false);
    assert.ok(tidied !== 'nothing' && tidied.text === 'ok \u{1f44d}\u{1f3fb}' && tidied.html === '\u{1f44d}\u{1f3fb}');
  });

  it('keeps an emoji picture whose file name is not emoji', () => {
    const html = '<img data-stringify-emoji=":party:" src="https://emoji.example/party.png">';
    const tidied = tidyPaste(paste({ text: 'hi :party:', html }), false);
    assert.ok(tidied !== 'nothing' && tidied.html === html && tidied.text === 'hi :party:');
  });

  it('drops the embed label after a chat file embed', () => {
    const tidied = tidyPaste(paste({ text: 'see', html: '<div data-lfile-embed="F1">[embed: report.pdf]</div><p>see</p>' }), false);
    assert.ok(tidied !== 'nothing' && tidied.html === '<div data-lfile-embed="F1"></div><p>see</p>');
  });

  it('pastes only the words when an app adds a picture of them, unless the HTML shows pictures', () => {
    const picture = png(4000);
    const notes = tidyPaste(paste({ text: 'some words', html: '<p>some words</p>', files: [picture] }), false);
    assert.ok(notes !== 'nothing' && notes.files.length === 0);
    const page = tidyPaste(paste({ text: 'some words', html: '<p>some words</p><img src="https://x.dev/a.png">', files: [picture] }), false);
    assert.ok(page !== 'nothing' && page.files.length === 1);
    const office = tidyPaste(paste({ text: 'cells', html: '<html xmlns:o="urn:schemas-microsoft-com:office:office"><body><p>cells</p><img src="x"></body></html>', files: [picture] }), false);
    assert.ok(office !== 'nothing' && office.files.length === 0);
  });

  it('takes pictures written into the HTML as files, skipping hidden, lazy and tiny ones, and clears their addresses', () => {
    const html = `<p>words</p><img src="${dataPng(3000)}" alt="A chart"><img src="${dataPng(3000)}" style="display: none"><img src="${dataPng(3000)}" srcset="x 2x"><img src="${dataPng(500)}"><img src="${dataPng(3000)}" width="20">`;
    const tidied = tidyPaste(paste({ text: 'words', html }), false);
    assert.ok(tidied !== 'nothing');
    assert.equal(tidied.files.length, 1);
    assert.equal(tidied.files[0]?.type, 'image/png');
    assert.equal(pastedPictureAlt(tidied.files[0] as File), 'A chart');
    assert.ok(!tidied.html.includes('data:image'), tidied.html);
  });

  it('takes small inlined pictures when there are no words, but leaves them when pasting as plain text', () => {
    const html = `<img src="${dataPng(300)}">`;
    const alone = tidyPaste(paste({ html }), false);
    assert.ok(alone !== 'nothing' && alone.files.length === 1 && alone.html === '<img>');
    const plain = paste({ html });
    assert.equal(tidyPaste(plain, true), plain);
  });

  it('keeps the description of a picture copied from a page alone', () => {
    const picture = png(4000);
    const tidied = tidyPaste(paste({ text: 'https://x.dev/cat.png', html: '<meta charset="utf-8"><img src="https://x.dev/cat.png" alt="A &quot;cat&quot;">', files: [picture] }), false);
    assert.ok(tidied !== 'nothing');
    assert.equal(pastedPictureAlt(picture), 'A "cat"');
  });

  it('refuses clipboards that share nothing usable, or only pictures too small to take', () => {
    assert.equal(tidyPaste(paste({ html: '<b id="docs-internal-guid-ab12"><span>&nbsp;</span></b>' }), false), 'nothing');
    assert.equal(tidyPaste(paste({ html: '<div data-clipservice-id="1"></div>' }), false), 'nothing');
    assert.equal(tidyPaste(paste({ html: '<span>(figmeta)abc</span>' }), false), 'nothing');
    assert.equal(tidyPaste(paste({ html: `<img src="${dataPng(50)}">` }), false), 'nothing');
    const empty = paste({ html: '<p></p>' });
    assert.equal(tidyPaste(empty, false), empty);
  });

  it('leaves the open artifacts’ own clipboard alone', () => {
    const own = paste({ text: 'a', html: `<span ${ARTIFACT_CLIPBOARD_ATTRIBUTE}="x">a\ufffc</span>` });
    assert.equal(tidyPaste(own, false), own);
  });
});

describe('paste as plain text', () => {
  it('counts a paste within a second of ⇧⌘V or Ctrl+Shift+V, and forgets it on a plain ⌘V', () => {
    const key = { key: 'v', code: 'KeyV', metaKey: true, ctrlKey: false, altKey: false, shiftKey: true };
    notePasteKey(key, 1000);
    assert.equal(pastingPlainText(1500), true);
    assert.equal(pastingPlainText(2100), false);
    notePasteKey(key, 3000);
    notePasteKey({ ...key, shiftKey: false }, 3100);
    assert.equal(pastingPlainText(3200), false);
  });

  it('takes only the platform\'s plain paste key as the one that closes menus', () => {
    const key = { key: 'v', code: 'KeyV', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false };
    assert.equal(isPlatformPasteKey(key, true), true);
    assert.equal(isPlatformPasteKey(key, false), false, 'Cmd on a platform that pastes with Ctrl');
    assert.equal(isPlatformPasteKey({ ...key, metaKey: false, ctrlKey: true }, false), true);
    assert.equal(isPlatformPasteKey({ ...key, shiftKey: true }, true), false);
    assert.equal(isPlatformPasteKey({ ...key, altKey: true }, true), false);
    assert.equal(isPlatformPasteKey({ ...key, ctrlKey: true }, true), false);
  });

  it('reads the key by position with ⌥ and on other layouts', () => {
    assert.equal(isPasteKey({ key: '√', code: 'KeyV', metaKey: true, ctrlKey: false, altKey: true, shiftKey: true }), true);
    assert.equal(isPasteKey({ key: 'м', code: 'KeyV', metaKey: false, ctrlKey: true, altKey: false, shiftKey: false }), true);
    assert.equal(isPasteKey({ key: 'v', code: 'KeyV', metaKey: false, ctrlKey: false, altKey: false, shiftKey: true }), false);
  });
});
