import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { schema } from '../src/editor/schema.ts';
import { OutsideGuard, type ReadContext, lenientBrowser, readIsDropped, readShape } from '../src/editor/outside-changes.ts';

const p = (...content: unknown[]) => ({ type: 'paragraph', content });
const t = (text: string, marks: string[] = []) => ({ type: 'text', text, marks: marks.map(type => ({ type })) });
const docOf = (...paragraphs: string[]) => schema.nodeFromJSON({ type: 'doc', content: paragraphs.map(text => (text ? p(t(text)) : { type: 'paragraph' })) });

const typing: ReadContext = { quiet: false, scripted: false, untouched: false, personEver: true, lenient: false };
const idle: ReadContext = { ...typing, quiet: true };
const script: ReadContext = { ...typing, scripted: true };

describe('changes read off the page', () => {
  const before = docOf('First line here.', 'Second line here.');
  const caretInFirst = 3;

  it('words typed into the line with the cursor are kept, even with no one typing', () => {
    const shape = readShape(before, docOf('First line here, more.', 'Second line here.'), caretInFirst)!;
    assert.deepEqual([shape.inside, shape.outside, shape.removed], [1, 0, 0]);
    assert.equal(readIsDropped(shape, idle), false);
  });

  it('words taken out of another line while no one types are dropped, and so is any change before anyone has touched the page', () => {
    const shape = readShape(before, docOf('First line here.', 'Second here.'), caretInFirst)!;
    assert.deepEqual([shape.inside, shape.outside, shape.removed], [0, 1, 5]);
    assert.equal(readIsDropped(shape, idle), true);
    const added = readShape(before, docOf('First line here, more.', 'Second line here.'), caretInFirst)!;
    assert.equal(readIsDropped(added, { ...typing, untouched: true, personEver: false }), true);
  });

  it('typing that comes in one read with the cursor moving to its line counts as typing at the cursor', () => {
    const shape = readShape(before, docOf('First line here.', 'Second line here. More'), caretInFirst, 30)!;
    assert.deepEqual([shape.inside, shape.outside], [1, 0]);
    assert.equal(readIsDropped(shape, typing), false);
    assert.equal(readIsDropped(readShape(before, docOf('First line here.', 'Second here. More'), caretInFirst)!, typing), true);
  });

  it('a word replaced in the line with the cursor while typing is kept however often', () => {
    const shape = readShape(before, docOf('Frist line here.', 'Second line here.'), caretInFirst)!;
    assert.equal(readIsDropped(shape, typing), false);
  });

  it('formatting added to the same words is told apart, and a touch device only holds back large removals', () => {
    const after = schema.nodeFromJSON({ type: 'doc', content: [p(t('First '), t('line', ['bold']), t(' here.')), p(t('Second line here.'))] });
    const shape = readShape(before, after, 30)!;
    assert.equal(shape.marksOnly, true);
    assert.equal(readIsDropped(shape, idle), true);
    const small = readShape(before, docOf('First line here.', 'Second here.'), caretInFirst)!;
    assert.equal(readIsDropped(small, { ...typing, lenient: true }), false);
    assert.equal(lenientBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)', 5, 'iPhone'), true);
    assert.equal(lenientBrowser('Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/130.0 Safari/537.36', 0, 'MacIntel'), false);
  });
});

describe('the page\u2019s memory of dropped changes', () => {
  const before = docOf('First line here.', 'Second line here.');
  const outside = readShape(before, docOf('First line here.', 'Second here.'), 3)!;

  it('says the first drop later and counts it now; a third says a tool keeps changing the page; half a minute later it counts afresh', () => {
    let now = 0;
    const guard = new OutsideGuard(() => now);
    assert.deepEqual(guard.judge(outside, idle), { keep: false, count: 1, later: 'dropped' });
    now = 10_000;
    const other = readShape(before, docOf('First here.', 'Second line here.'), 30)!;
    assert.equal(guard.judge(other, idle).later, 'dropped');
    now = 20_000;
    assert.equal(guard.judge(readShape(before, docOf('Line here.', 'Second line here.'), 30)!, idle).later, 'rewriter');
    now = 60_000;
    assert.equal(guard.judge(readShape(before, docOf('First line.', 'Second line here.'), 30)!, idle).later, 'dropped');
  });

  it('the same line fought over three times in half a minute is let through, and that is said once', () => {
    let now = 0;
    const guard = new OutsideGuard(() => now);
    guard.judge(outside, idle);
    now = 1000;
    guard.judge(outside, idle);
    now = 2000;
    assert.equal(guard.judge(outside, idle).now, 'rewritten');
    now = 3000;
    assert.deepEqual(guard.judge(outside, idle), { keep: true });
  });

  it('a script rewriting another line gets two edits in two seconds, then waits and is told so once; on a page no one has typed on it gets none', () => {
    let now = 0;
    const guard = new OutsideGuard(() => now);
    const long = 'A whole new second line written by something on the page, long enough to be a rewrite.';
    const rewrite = readShape(before, docOf('First line here.', long), 3)!;
    assert.equal(readIsDropped(rewrite, script), true);
    assert.equal(guard.judge(rewrite, script).keep, true);
    now = 500;
    assert.equal(guard.judge(rewrite, script).keep, true);
    now = 1000;
    const third = guard.judge(rewrite, script);
    assert.equal(third.keep, false);
    assert.equal(third.now, 'toolPaused');
    now = 1500;
    assert.equal(guard.judge(rewrite, script).now, undefined);
    // The same rewrite with no input event behind it is not a tool's edit.
    assert.equal(new OutsideGuard(() => 0).judge(rewrite, typing).keep, false);
    assert.equal(new OutsideGuard(() => 0).judge(rewrite, { ...script, personEver: false, untouched: true }).keep, false);
  });
});
