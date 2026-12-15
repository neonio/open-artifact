import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { ANNOTATE_WORDS, annotateWord } from '../src/annotate/words.ts';

const packages = join(import.meta.dirname, '..', '..');

/** Every language file of an editor that translates the annotation words, with its dictionary. */
function locales(): { file: string; words: Record<string, string> }[] {
  const out: { file: string; words: Record<string, string> }[] = [];
  for (const editor of readdirSync(packages).filter((name) => name.endsWith('-editor'))) {
    const dir = join(packages, editor, 'public', 'locales');
    let names: string[] = [];
    try {
      names = readdirSync(dir).filter((name) => name.endsWith('.json'));
    } catch {
      continue;
    }
    for (const name of names) out.push({ file: `${editor}/${name}`, words: JSON.parse(readFileSync(join(dir, name), 'utf8')) as Record<string, string> });
  }
  return out;
}

describe('the words of marks', () => {
  it('name the feature with one noun: the composer’s button says "Add marks", then "Marks · n"', () => {
    assert.equal(annotateWord('addMarks'), 'Add marks');
    assert.equal(annotateWord('markCount', 3), 'Marks · 3');
    assert.equal(annotateWord('toolbar'), 'Marking tools');
    assert.equal(annotateWord('tool'), 'Marking tool');
    for (const [key, word] of Object.entries(ANNOTATE_WORDS)) assert.doesNotMatch(word, /annotat/i, `${key}: ${word}`);
  });

  it('are translated in every editor that has them, with no words left from before', () => {
    const files = locales().filter((locale) => 'Marking tools' in locale.words);
    assert.ok(files.length > 100, `only ${files.length} language files have the words`);
    for (const { file, words } of files) {
      for (const key of ['Add marks', 'Marks · {1}', 'Marking tool']) assert.ok(words[key], `${file} has no "${key}"`);
      assert.ok(words['Marks · {1}'].includes('{1}'), `${file}: "Marks · {1}" drops the count`);
      for (const old of ['Mark', 'Keep marking', '1 mark', '{1} marks', 'Annotation tools', 'Annotation tool']) assert.equal(words[old], undefined, `${file} still has "${old}"`);
    }
  });
});
