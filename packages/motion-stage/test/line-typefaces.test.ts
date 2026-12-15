import assert from 'node:assert/strict';
import { before, describe, it } from 'node:test';
import { parseRetouchedRecord } from '@openartifactsai/motion-core';
import { familyList, fillStacks, pickedStack, wornFace } from '../src/runtime/fonts.ts';
import { entriesOf, rulesText } from '../src/runtime/retouch/state.ts';
import { typeRule } from '../src/runtime/retouch/type-style.ts';

const FILE = 'data:font/woff2;base64,AAAA';

describe('a typeface picked for a line', () => {
  before(() => {
    // Faces are loaded through the page's font set; here nothing loads.
    if (!('document' in globalThis)) Reflect.set(globalThis, 'document', { fonts: { load: () => Promise.resolve(null) } });
    fillStacks({
      slots: { sans: 'Film Sans', serif: 'Film Serif' },
      fonts: [
        { family: 'Film Sans', url: FILE, weight: '400', style: 'normal' },
        { family: 'Film Serif', url: FILE, weight: '400', style: 'normal' },
        { family: 'Film Pick 1', url: FILE, weight: '400 700', style: 'normal' },
      ],
      picks: { fraunces: 'Film Pick 1', lora: 'Film Pick 2', manrope: 'Film Sans' },
    });
  });

  it('wears a stack by its name, and a pick in front of what the line wore', () => {
    assert.match(pickedStack('serif', 'sans') ?? '', /^"Film Serif", /);
    assert.equal(pickedStack('fraunces', 'serif'), '"Film Pick 1", ' + pickedStack('serif', 'sans'));
    // A pick a slot also has goes by the slot's family.
    assert.match(pickedStack('manrope', 'mono') ?? '', /^"Film Sans", /);
    // A family the line wore by name stays behind the pick, then the sans stack.
    assert.equal(pickedStack('fraunces', 'Georgia'), '"Film Pick 1", "Georgia", ' + pickedStack('sans', 'sans'));
    assert.equal(pickedStack('fraunces', 'monospace'), '"Film Pick 1", monospace, ' + pickedStack('sans', 'sans'));
  });

  it('is left alone where this load brought no file for it', () => {
    assert.equal(pickedStack('lora', 'sans'), null);
    assert.equal(pickedStack('oswald', 'sans'), null);
    assert.equal(typeRule('face', 'lora', 'sans'), '');
    assert.match(typeRule('face', 'fraunces', 'sans'), /^font-family:"Film Pick 1", .*!important$/);
  });

  it('is read back as the stack the words wear, or their family', () => {
    assert.equal(wornFace(familyList(pickedStack('serif', 'sans') ?? '')), 'serif');
    assert.equal(wornFace(['Film Display', 'Film Sans']), 'display');
    assert.equal(wornFace(['ui-monospace', 'monospace']), 'mono');
    assert.equal(wornFace(['Georgia', 'serif']), 'Georgia');
    // The generic serif could be a stack's name in the record.
    assert.equal(wornFace(['serif']), null);
  });

  it('draws as a rule on the line where a pick is saved', () => {
    const record = parseRetouchedRecord({ v: 1, layers: [{ id: 'intro:1/h1', cls: 'title', kin: '0/1', at: 1, face: { was: 'sans', v: 'fraunces' } }] });
    const rules = rulesText(entriesOf(record));
    assert.match(rules, /\[data-film-laid~="face"\]\{font-family:"Film Pick 1", /);
    const lost = parseRetouchedRecord({ v: 1, layers: [{ id: 'intro:1/h1', cls: 'title', kin: '0/1', at: 1, face: { was: 'sans', v: 'lora' } }] });
    assert.doesNotMatch(rulesText(entriesOf(lost)), /font-family/);
  });
});
