import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { extensionOf, renamedFileName } from '../src/lib/file-name.ts';

describe('renamedFileName', () => {
  it('keeps the file’s extension when the typed name has none', () => {
    assert.equal(renamedFileName('logo.png', 'brand mark'), 'brand mark.png');
  });

  it('takes the typed name as it is when it ends in the same extension', () => {
    assert.equal(renamedFileName('logo.png', 'mark.PNG'), 'mark.PNG');
  });

  it('keeps the old extension when another known one is typed', () => {
    assert.equal(renamedFileName('logo.png', 'mark.pdf'), 'mark.png');
  });

  it('takes another extension of the same picture format', () => {
    assert.equal(renamedFileName('photo.jpg', 'cover.jpeg'), 'cover.jpeg');
  });

  it('keeps a dotted word that is not an extension as part of the name', () => {
    assert.equal(renamedFileName('logo.png', 'v1.2'), 'v1.2.png');
    assert.equal(renamedFileName('logo.png', 'acme.inc'), 'acme.inc.png');
  });

  it('lets a file of an unknown kind take a known extension', () => {
    assert.equal(renamedFileName('scan.raw', 'scan.png'), 'scan.png');
  });

  it('keeps the old name for an unchanged name or one with nothing but an extension', () => {
    assert.equal(renamedFileName('logo.png', 'logo.png'), 'logo.png');
    assert.equal(renamedFileName('logo.png', '.png'), 'logo.png');
    assert.equal(renamedFileName('logo.png', '  '), 'logo.png');
  });

  it('makes slashes and other unsafe characters into dashes', () => {
    assert.equal(renamedFileName('logo.png', 'a/b:c'), 'a-b-c.png');
  });

  it('cuts a long name so it still ends in the extension', () => {
    const name = renamedFileName('logo.png', 'x'.repeat(300));
    assert.equal(name.length, 120);
    assert.ok(name.endsWith('.png'));
  });
});

describe('extensionOf', () => {
  it('finds an extension of letters and digits, not digits alone', () => {
    assert.equal(extensionOf('model.3mf'), '.3mf');
    assert.equal(extensionOf('version 1.20'), '');
    assert.equal(extensionOf('archive.tar.gz'), '.gz');
    assert.equal(extensionOf('README'), '');
  });
});
