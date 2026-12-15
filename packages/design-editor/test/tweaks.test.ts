import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { attributeValue, elementChildren, parseDcDocument, parseTemplate, type HtmlElement } from '@openartifactsai/dc';
import { applyOp } from '../src/lib/ops.ts';
import { budget, evaluate, fill, FormulaError } from '../src/lib/tweaks/formula.ts';
import { readOffers, readRecipe, readTools, recipeProblem } from '../src/lib/tweaks/check.ts';
import { BUILTIN_SOURCES, builtinTweaks, type TweakSubject } from '../src/lib/tweaks/builtins.ts';
import { attributeJson, settleValue, TWEAK_ATTRIBUTES } from '../src/lib/tweaks/recipe.ts';
import { combineStyles, mergeInline } from '../src/lib/tweaks/styles.ts';
import { canSplitLetters, canTakeTools, tweakSubject } from '../src/lib/tweaks/apply.ts';
import { TWEAK_FORMAT, tweakRequest, tweakWords } from '../src/lib/tweaks/request.ts';
import { sanitizeHtml } from '../src/lib/sanitize.ts';

const scope = { values: { a: 2, c: '#ff0000', s: 'x' }, kids: [[0, 10, 20, 30]] as const };
const run = (text: string) => evaluate(text, { values: scope.values, kids: [[0, 10, 20, 30]] }, budget(10_000));

const board = (template: string) => `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>Test</title><script src="./support.js"></script></head>
<body>
<x-dc>${template}</x-dc>
<script type="text/x-dc" data-dc-script data-props='{}'>
class Component extends DCLogic {}
</script>
</body>
</html>
`;
const templateOf = (source: string) => parseDcDocument(source).template!.text;
const first = (template: string, tag: string): HtmlElement => {
  const model = parseTemplate(template);
  return model.elements.find((element) => element.tag === tag)!;
};

const RAISE = {
  name: 'Raise',
  why: 'Casts a shadow.',
  controls: [{ id: 'size', label: 'Size', type: 'slider', min: 0, max: 40, step: 1, unit: 'px', default: 12 }],
  presets: [{ name: 'Soft', values: { size: 4 } }],
  vars: { k: 'size/40' },
  self: { 'box-shadow': '0 {size}px 9px {alpha(#000000,k)}' },
};

describe('the tweak formula language', () => {
  it('works out arithmetic, comparisons, choices and functions', () => {
    assert.equal(run('1 + 2 * 3'), 7);
    assert.equal(run('a > 1 ? \'big\' : \'small\''), 'big');
    assert.equal(run('clamp(a * 10, 0, 5)'), 5);
    assert.equal(run('mix(#000000, #ffffff, 0.5)'), '#808080');
    assert.equal(run('alpha(c, 0.5)'), 'rgba(255, 0, 0, 0.5)');
    assert.equal(run('readable(#ffffff)'), '#141413');
    assert.equal(run('h(0) + w(0)'), 50);
    assert.equal(run("s + '!'"), 'x!');
  });

  it('gives the same pick for the same numbers', () => {
    assert.equal(run('rand(3, 7)'), run('rand(3, 7)'));
    assert.notEqual(run('rand(3, 7)'), run('rand(4, 7)'));
  });

  it('refuses unknown names, functions and characters', () => {
    assert.throws(() => run('nope + 1'), FormulaError);
    assert.throws(() => run('eval(1)'), FormulaError);
    assert.throws(() => run('a; 1'), FormulaError);
    assert.throws(() => run('constructor'), FormulaError);
  });

  it('stops when the budget runs out', () => {
    assert.throws(() => evaluate('1+1+1+1', { values: {}, kids: [] }, budget(3)), FormulaError);
  });

  it('fills templates', () => {
    assert.equal(fill('0 {a}px {c}', { values: scope.values, kids: [] }, budget(1000)), '0 2px #ff0000');
  });
});

describe('reading a tweak', () => {
  it('keeps a good one in its safe form', () => {
    const recipe = readRecipe(RAISE);
    assert.ok(recipe);
    assert.equal(recipe.name, 'Raise');
    assert.deepEqual(recipe.presets[0]!.values, { size: 4 });
  });

  it('refuses properties it may not set, script text, unknown shapes and failing formulas', () => {
    assert.ok(recipeProblem({ ...RAISE, self: { 'box-shadow': '{nope}' } }));
    assert.ok(recipeProblem({ ...RAISE, self: {}, layers: [{ draw: [{ tag: 'foreignObject' }] }] }));
    assert.ok(recipeProblem({ ...RAISE, name: '' }));
    assert.ok(recipeProblem({ ...RAISE, controls: [] }));
    assert.ok(recipeProblem({ ...RAISE, why: '<script>alert(1)</script>' }));
    // A property off the list is dropped; with nothing left the tweak changes nothing.
    assert.ok(recipeProblem({ ...RAISE, self: { position: 'fixed' } }));
  });

  it('refuses a style that could leave its declaration', () => {
    assert.ok(recipeProblem({ ...RAISE, self: { color: 'red; position: fixed' } }));
    assert.ok(recipeProblem({ ...RAISE, self: { 'background-image': 'url(https://example.com/x.png)' } }));
    assert.ok(recipeProblem({ ...RAISE, self: { color: 'var(--x)' } }));
  });

  it('settles values into what each control can hold', () => {
    const slider = { id: 's', label: 'S', type: 'slider' as const, min: 0, max: 10, default: 0 };
    assert.equal(settleValue(slider, 99), 10);
    assert.equal(settleValue({ id: 'c', label: 'C', type: 'color', default: '#000000' }, 'red'), '#d97757');
    assert.deepEqual(settleValue({ id: 'p', label: 'P', type: 'point', default: [0.5, 0.5] }, [2, -1]), [1, 0]);
  });

  it('reads the agent’s ideas, a single tweak counting as a list', () => {
    assert.equal(readOffers(JSON.stringify(RAISE), 3).length, 1);
    assert.equal(readOffers(JSON.stringify([RAISE, { name: '' }, RAISE]), 3).length, 2);
    assert.deepEqual(readOffers('not json', 3), []);
  });

  it('reads the tweaks on an element and says whether all of them could be used', () => {
    const text = JSON.stringify([{ recipe: RAISE, values: { size: 80 } }, { recipe: { name: '' } }]);
    const read = readTools(text);
    assert.equal(read.tools.length, 1);
    assert.equal(read.whole, false);
    assert.equal(read.tools[0]!.values.size, 40);
  });

  it('writes attribute JSON that can’t close the tag or open a template hole', () => {
    const text = attributeJson({ a: '<b>&{{x}}' });
    assert.ok(!/[<>&]|\{\{/.test(text));
    assert.deepEqual(JSON.parse(text), { a: '<b>&{{x}}' });
  });
});

describe('the built-in tweaks', () => {
  for (const subject of Object.keys(BUILTIN_SOURCES) as TweakSubject[]) {
    it(`all read for ${subject}`, () => {
      for (const raw of BUILTIN_SOURCES[subject]) assert.equal(recipeProblem(raw), null, `${subject}: ${String(raw.name)}`);
      assert.equal(builtinTweaks(subject).length, 3);
    });
  }
});

describe('writing tweak styles into an inline style', () => {
  it('replaces what it wrote and keeps what the person changed since', () => {
    assert.equal(mergeInline('color: red; box-shadow: 0 1px red', { 'box-shadow': '0 1px red' }, { 'box-shadow': '0 2px red' }), 'color: red; box-shadow: 0 2px red');
    assert.equal(mergeInline('box-shadow: none', { 'box-shadow': '0 1px red' }, { 'box-shadow': '0 2px red' }), 'box-shadow: none; box-shadow: 0 2px red');
    assert.equal(mergeInline('color: red; box-shadow: 0 1px red', { 'box-shadow': '0 1px red' }, {}), 'color: red');
  });

  it('adds filters to the person’s own', () => {
    assert.equal(mergeInline('filter: blur(2px)', {}, { filter: 'grayscale(1)' }), 'filter: blur(2px) grayscale(1)');
    assert.equal(mergeInline('filter: blur(2px) grayscale(1)', { filter: 'grayscale(1)' }, {}), 'filter: blur(2px)');
    assert.deepEqual(combineStyles([{ filter: 'blur(1px)' }, { filter: 'none' }, { filter: 'sepia(1)' }]), { filter: 'blur(1px) sepia(1)' });
  });
});

describe('which elements take tweaks', () => {
  it('names the kind of element', () => {
    assert.equal(tweakSubject(first('<img src="a.png">', 'img')), 'picture');
    assert.equal(tweakSubject(first('<h1>Hello</h1>', 'h1')), 'text');
    assert.equal(tweakSubject(first('<div><i>1</i><i>2</i><i>3</i></div>', 'div')), 'chart');
    assert.equal(tweakSubject(first('<div><p>One long line</p><p>Another long line</p></div>', 'div')), 'group');
    assert.equal(tweakSubject(first('<div><h2>A</h2><p>B</p></div>', 'div')), 'surface');
  });

  it('refuses locked elements and styles written by code', () => {
    assert.equal(canTakeTools(first('<div data-locked="true">x</div>', 'div')), false);
    assert.equal(canTakeTools(first('<div style="{{s}}">x</div>', 'div')), false);
    assert.equal(canTakeTools(first('<div>x</div>', 'div')), true);
    assert.equal(canTakeTools(first('<h1 style="margin: 0; color: {{accent}}">x</h1>', 'h1')), true);
  });

  it('splits plain words, not links or holes', () => {
    assert.equal(canSplitLetters(first('<h1>Hello <em>there</em></h1>', 'h1')), true);
    assert.equal(canSplitLetters(first('<h1>Hello <a href="#">there</a></h1>', 'h1')), false);
    assert.equal(canSplitLetters(first('<h1>Hello {{name}}</h1>', 'h1')), false);
  });
});

describe('applying tweaks to an artboard', () => {
  const recipe = readRecipe(RAISE)!;

  it('sets the styles and the list, then takes them off again', () => {
    const source = board('<div><div class="card" style="color: red">Hi</div></div>');
    const on = applyOp(source, { kind: 'tools', target: { tid: 1, path: [0, 0] }, plan: { tools: [{ recipe, values: { size: 20 } }], box: { w: 80, h: 20, unplaced: false, kids: [] }, anchor: '00000000' } });
    assert.ok(on);
    const card = first(templateOf(on.source), 'div').children.find((n): n is HtmlElement => n.type === 'element')!;
    assert.match(attributeValue(card, 'style')!, /^color: red; box-shadow: 0 20px 9px rgba\(0, 0, 0, 0\.5\)$/);
    assert.equal(readTools(attributeValue(card, TWEAK_ATTRIBUTES.tools)).tools[0]!.values.size, 20);
    assert.ok(attributeValue(card, TWEAK_ATTRIBUTES.box), 'the measured box is kept with the tweaks');
    // The last one going takes the box along, even when a new measure comes with it.
    const off = applyOp(on.source, { kind: 'tools', target: { tid: 1, path: [0, 0] }, plan: { tools: [], box: { w: 80, h: 20, unplaced: false, kids: [] }, anchor: '00000000' } });
    assert.ok(off);
    assert.equal(templateOf(off.source), templateOf(source));
  });

  it('splits letters and joins them back', () => {
    const wave = builtinTweaks('text').find((r) => r.name === 'Wave')!;
    const source = board('<div><h1>Hi you</h1></div>');
    const on = applyOp(source, { kind: 'tools', target: { tid: 1, path: [0, 0] }, plan: { tools: [{ recipe: wave, values: {} }], anchor: '00000000' } });
    assert.ok(on);
    const h1 = first(templateOf(on.source), 'h1');
    const words = elementChildren(h1).filter((child) => attributeValue(child, TWEAK_ATTRIBUTES.word) !== undefined);
    assert.equal(words.length, 2);
    assert.equal(elementChildren(words[0]!).length, 2);
    assert.match(attributeValue(elementChildren(words[0]!)[0]!, 'style')!, /rotate: .*deg/);
    const off = applyOp(on.source, { kind: 'tools', target: { tid: 1, path: [0, 0] }, plan: { tools: [], anchor: '00000000' } });
    assert.ok(off);
    assert.equal(templateOf(off.source), templateOf(source));
  });

  it('leaves the letters whole, and joins split ones, while the element as drawn can\u2019t take them', () => {
    const wave = builtinTweaks('text').find((r) => r.name === 'Wave')!;
    const source = board('<div><h1>Hi you</h1></div>');
    const target = { tid: 1, path: [0, 0] };
    const whole = applyOp(source, { kind: 'tools', target, plan: { tools: [{ recipe: wave, values: {} }], anchor: '00000000', letters: false } });
    assert.ok(whole);
    assert.equal(elementChildren(first(templateOf(whole.source), 'h1')).length, 0);
    assert.ok(attributeValue(first(templateOf(whole.source), 'h1'), TWEAK_ATTRIBUTES.tools));
    const split = applyOp(source, { kind: 'tools', target, plan: { tools: [{ recipe: wave, values: {} }], anchor: '00000000' } });
    assert.ok(split);
    const joined = applyOp(split.source, { kind: 'tools', target, plan: { anchor: '00000000', letters: false } });
    assert.ok(joined);
    assert.equal(elementChildren(first(templateOf(joined.source), 'h1')).length, 0);
  });

  it('draws layers after a picture, anchored to it, and removes them again', () => {
    const spotlight = builtinTweaks('picture').find((r) => r.name === 'Spotlight')!;
    const source = board('<div><img src="a.png" style="width: 100px"></div>');
    const on = applyOp(source, { kind: 'tools', target: { tid: 1, path: [0, 0] }, plan: { tools: [{ recipe: spotlight, values: {} }], anchor: 'abcdef12' } });
    assert.ok(on);
    const template = templateOf(on.source);
    assert.match(template, /anchor-name: --tool-abcdef12/);
    assert.match(template, /<img data-tool-layer="--tool-abcdef12"[^>]*position-anchor: --tool-abcdef12/);
    assert.match(template, /anchor-scope: all/);
    const off = applyOp(on.source, { kind: 'tools', target: { tid: 1, path: [0, 0] }, plan: { tools: [], anchor: 'abcdef12' } });
    assert.ok(off);
    assert.equal(templateOf(off.source), templateOf(source));
  });

  it('draws layers inside a box', () => {
    const target = builtinTweaks('chart').find((r) => r.name === 'Target line')!;
    const source = board('<div><div><i>1</i><i>2</i><i>3</i></div></div>');
    const on = applyOp(source, { kind: 'tools', target: { tid: 1, path: [0, 0] }, plan: { tools: [{ recipe: target, values: {} }], box: { w: 300, h: 200, unplaced: true, still: true, kids: [[0, 100, 40, 100], [50, 50, 40, 150], [100, 150, 40, 50]] }, anchor: '00000000' } });
    assert.ok(on);
    const template = templateOf(on.source);
    assert.match(template, /<img data-tool-layer="inside"[^>]*alt="Target"/);
    assert.match(template, /position: relative/);
    // The bar under the target is quieted.
    assert.match(template, /<i style="opacity: 0\.4" data-tool-each=/);
  });

  it('sets and clears the request mark without touching the tweaks', () => {
    const source = board('<div><p>Hi</p></div>');
    const asked = applyOp(source, { kind: 'tools', target: { tid: 1, path: [0, 0] }, plan: { ask: '1234abcd', anchor: '00000000' } });
    assert.ok(asked);
    assert.match(templateOf(asked.source), /<p data-tool-ask="1234abcd">Hi<\/p>/);
  });
});

describe('pasting from elsewhere', () => {
  it('drops the tweak list and the request marks, keeping the look', () => {
    const html = sanitizeHtml('<div style="color: red" data-tools="[]" data-tool-new="[]" data-tool-ask="1234abcd" data-tool-styles="{}">x</div>');
    assert.doesNotMatch(html, /data-tools=|data-tool-new|data-tool-ask/);
    assert.match(html, /color: red/);
  });
});

describe('the request to the agent', () => {
  it('carries an example recipe that the page accepts as it is', () => {
    const example = TWEAK_FORMAT.split('\n').find((line) => line.startsWith('{'));
    assert.ok(example, 'the format has an example');
    const parsed: unknown = JSON.parse(example);
    assert.equal(recipeProblem(parsed), null);
    const recipe = readRecipe(parsed);
    assert.equal(recipe?.name, 'Soft lift');
    assert.equal(recipe?.presets.length, 3);
    assert.equal(readOffers(attributeJson([parsed]), 3).length, 1, 'written as the answer asks, it is offered');
  });

  it('names the mark, asks for the right count and keeps the person’s words short', () => {
    const ideas = tweakRequest('0a1b2c3d', { ideas: true });
    assert.match(ideas, /data-tool-ask="0a1b2c3d"/);
    assert.match(ideas, /Write 3 different tweaks/);
    assert.match(ideas, /data-tool-new/);
    assert.ok(!ideas.includes('What I want:'));
    const again = tweakRequest('0a1b2c3d', { words: 'bolder', change: 1 });
    assert.match(again, /Write tweak 2 of its data-tools list again/);
    assert.match(again, /What I want: bolder/);
    assert.equal(tweakWords('x'.repeat(500)).length, 240);
    assert.ok(new TextEncoder().encode(tweakWords('字'.repeat(240))).length <= 440);
  });
});
