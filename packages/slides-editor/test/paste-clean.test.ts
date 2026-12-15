import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cleanPaste, NOTHING_TO_PASTE, ONLY_TEXT_PASTED, pasteNote, type PasteContent } from '../src/lib/paste-clean.ts';

const png = (size: number): string => `data:image/png;base64,${Buffer.alloc(size, 7).toString('base64')}`;
const file = (name: string, type = 'image/png'): File => new File([new Uint8Array(4)], name, { type });
const paste = (over: Partial<PasteContent>): PasteContent => ({ text: '', html: '', files: [], ...over });

describe('tidying pastes from other apps', () => {
  it('drops the picture a word processor adds beside copied text', () => {
    const before = paste({ text: 'Quarterly plan', html: '<html xmlns:o="urn:schemas-microsoft-com:office:office"><p>Quarterly plan</p></html>', files: [file('image.png')] });
    const after = cleanPaste(before);
    assert.notEqual(after, 'nothing');
    assert.equal(after !== 'nothing' && after.files.length, 0);
  });

  it('keeps picture files when the text only names them', () => {
    const before = paste({ text: 'photo.png', html: '<p>photo.png</p>', files: [file('photo.png')] });
    const after = cleanPaste(before);
    assert.equal(after !== 'nothing' && after.files.length, 1);
  });

  it('takes inline pictures out as files and says only the words went into text', () => {
    const before = paste({ text: 'Look', html: `<p>Look</p><img width="300" src="${png(4000)}">` });
    const after = cleanPaste(before);
    assert.ok(after !== 'nothing');
    assert.equal(after.files.length, 1);
    assert.doesNotMatch(after.html, /base64/);
    assert.equal(pasteNote(before, after, true), ONLY_TEXT_PASTED);
    assert.equal(pasteNote(before, after, false), undefined);
  });

  it('pastes a lone inline picture with its alt text', () => {
    const after = cleanPaste(paste({ html: `<img alt="A cat" src="${png(500)}">` }));
    assert.ok(after !== 'nothing');
    assert.equal(after.html, '<img alt="A cat">');
    assert.equal(after.files[0]?.type, 'image/png');
  });

  it('refuses a paste that shares nothing', () => {
    const before = paste({ html: '<b id="docs-internal-guid-ab12"><span>&nbsp;</span></b>' });
    assert.equal(cleanPaste(before), 'nothing');
    assert.equal(pasteNote(before, 'nothing', false), NOTHING_TO_PASTE);
  });

  it('turns chat emoji pictures back into emoji and drops placeholders', () => {
    const after = cleanPaste(paste({ text: 'hi :wave:￼', html: '<p>hi <img data-stringify-emoji=":wave:" src="https://example.com/emoji/1f44b.png"></p>' }));
    assert.ok(after !== 'nothing');
    assert.equal(after.text, 'hi 👋');
    assert.match(after.html, /hi 👋/);
  });
});
