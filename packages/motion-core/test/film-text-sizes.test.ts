import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cssTextRules, filmTextSizes, textClassUses } from '../src/fonts/film-text-sizes.ts';

const css = `
/* sizes */
#stage { font-family: var(--sans), sans-serif; letter-spacing: normal }
.line { font-size: 64px; font-weight: 700; line-height: 1.1 }
.sub { font-size: 32px; line-height: 1.4 }
.tiny { font-size: 18px }
.mega { font-size: 120px; font-family: var(--display) }
.chip { font-size: 20px; padding: 4px }
@media (max-width: 10px) { .line { font-size: 2px } }
`;

const film = (script: string) => ({
  script,
  modules: [
    { name: 'base.css', kind: 'css', text: css },
    { name: 'scene-a.js', kind: 'js', text: `el('p', { class: 'tiny' }); el("h1", {class:"mega"}); const html = '<p class="sub">x</p>';` },
  ],
});

describe('a film’s own text sizes', () => {
  it('reads simple rules outside at-rules, with what makes them more than words', () => {
    const rules = cssTextRules(css);
    assert.equal(rules.get('.line')?.look['font-size'], '64px');
    assert.equal(rules.get('.chip')?.boxed, 'padding');
    assert.equal(rules.has('@media (max-width: 10px)'), false);
  });

  it('counts the classes paragraphs and headings wear, in markup and in code', () => {
    const uses = textClassUses([`<h2 class="line big">A</h2><p class="line">B</p><div class="tiny"></div>`, `el('p', { class: 'tiny sub' })`]);
    assert.deepEqual(uses.get('line'), { all: 2, headings: 1, line: 2, sub: 0 });
    assert.deepEqual(uses.get('tiny'), { all: 1, headings: 0, line: 0, sub: 1 });
  });

  it('names them small to huge around the line and sub classes', () => {
    const sizes = filmTextSizes(film(''));
    assert.deepEqual(
      sizes.map((size) => [size.name, size.px]),
      [
        ['small', 18],
        ['body', 32],
        ['large', 64],
        ['extra', 120],
      ],
    );
    assert.equal(sizes.find((size) => size.name === 'extra')?.face, 'display');
    assert.equal(sizes.find((size) => size.name === 'extra')?.weight, 700, 'a heading’s size is bold unless it says');
    assert.equal(sizes.find((size) => size.name === 'large')?.leading, 1.1);
  });

  it('has none with fewer than two, or no line class', () => {
    assert.deepEqual(filmTextSizes({ script: '', modules: [{ name: 'base.css', kind: 'css', text: '.sub { font-size: 20px }' }] }), []);
  });
});
