/** A doc exported as a plain .txt file: its words in order, with no styles, pictures or markup. */

import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { birth, type DocPerson } from '../src/docs/calls.ts';
import { formatOfFile } from '../src/docs/export.ts';
import { DocStore, docDirOf } from '../src/docs/store.ts';
import { exportDocFile } from '../src/docs/transfer.ts';

const person: DocPerson = { id: 'owner', name: 'Owner' };

describe('plain text export', () => {
  const roots: string[] = [];
  const storeOf = (markdown: string) => {
    const root = mkdtempSync(join(tmpdir(), 'open-artifacts-docs-text-'));
    roots.push(root);
    const made = birth(docDirOf(root), { name: 'Trip plan', doc: { markdown } }, person);
    assert.equal(made.status, 200, JSON.stringify(made.body));
    return DocStore.open(docDirOf(root));
  };
  after(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('writes headings, paragraphs, lists, tables and footnotes as plain words', async () => {
    const store = storeOf(
      [
        '# Trip plan',
        '',
        'Pack **light** and [book](https://example.com) early.[^1]',
        '',
        '- Tickets',
        '  - Train',
        '- Hotel',
        '',
        '3. Third',
        '4. Fourth',
        '',
        '- [x] Passport',
        '- [ ] Charger',
        '',
        '| Day | Place |',
        '| --- | --- |',
        '| 1 | Kyoto |',
        '',
        '```',
        'code  stays',
        '```',
        '',
        '[^1]: Before May.',
        '',
      ].join('\n'),
    );
    const file = await exportDocFile(store, person, new URLSearchParams({ format: 'text' }));
    assert.equal(file.mime, 'text/plain; charset=utf-8');
    assert.equal(file.name, 'Trip plan.txt');
    assert.equal(
      file.bytes.toString('utf8'),
      [
        'Trip plan',
        '',
        'Pack light and book early.[1]',
        '',
        '• Tickets',
        '  • Train',
        '• Hotel',
        '',
        '3. Third',
        '4. Fourth',
        '',
        '☑ Passport',
        '☐ Charger',
        '',
        'Day\tPlace',
        '1\tKyoto',
        '',
        'code  stays',
        '',
        '[1] Before May.',
        '',
      ].join('\n'),
    );
  });

  it('takes .txt as the plain text format', () => {
    assert.equal(formatOfFile('notes.txt'), 'text');
  });
});
