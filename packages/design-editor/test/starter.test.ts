import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { emptyCanvas } from '@openartifactsai/design-core';
import { isUntouchedStarter, PLAIN_PAINT, STARTER_SIZES, starterContent, starterSource, systemPaint } from '../src/lib/starter.ts';
import type { LookStyle } from '../src/lib/theme/look.ts';

const desktop = STARTER_SIZES.find((size) => size.id === 'desktop')!;
const letter = STARTER_SIZES.find((size) => size.id === 'letter')!;
const path = 'Artboard.dc.html';
const placed = () => {
  const canvas = emptyCanvas();
  return { ...canvas, boards: { [path]: { x: 0, y: 0, w: desktop.w, h: desktop.h, title: desktop.title } }, order: [path] };
};

describe('the first artboard of an empty canvas', () => {
  it('comes in four sizes', () => {
    assert.deepEqual(
      STARTER_SIZES.map((size) => `${size.title} ${size.w}×${size.h}`),
      ['Desktop 1440×1024', 'Phone 390×844', 'Square 1080×1080', 'Letter 816×1056'],
    );
  });

  it('starts with a heading and a line, a button or body text by size', () => {
    const page = starterContent(desktop);
    assert.match(page, /<h1 style="[^"]*font-size: 112px;[^"]*">Heading<\/h1>/);
    assert.match(page, />A line of text</);
    assert.match(page, />Button</);
    assert.match(page, /justify-content: center;/);
    assert.match(page, /padding: 120px;/);
    const paper = starterContent(letter);
    assert.doesNotMatch(paper, />Button</);
    assert.match(paper, />Body text goes here\./);
    assert.match(starterSource(desktop), /width: 1440px; height: 1024px;/);
  });

  it('is untouched while it is the only thing on the canvas, as it was added', () => {
    const source = starterSource(desktop);
    const started = { path, size: desktop, source };
    assert.equal(isUntouchedStarter(placed(), source, started), true);
    assert.equal(isUntouchedStarter({ ...placed(), cover: path }, source, started), false, 'a chosen thumbnail');
    assert.equal(isUntouchedStarter(placed(), source.replace('>Heading<', '>Hello<'), started), false, 'its words changed');
    assert.equal(isUntouchedStarter({ ...placed(), boards: { [path]: { ...placed().boards[path]!, w: 1200 } } }, source, started), false, 'resized');
    assert.equal(isUntouchedStarter({ ...placed(), boards: { [path]: { ...placed().boards[path]!, title: 'Home' } } }, source, started), false, 'renamed');
    assert.equal(isUntouchedStarter({ ...placed(), notes: { n1: { x: 0, y: 0, text: 'hi' } } }, source, started), false, 'a note added');
    assert.equal(isUntouchedStarter({ ...placed(), boards: { ...placed().boards, 'B.dc.html': { x: 0, y: 0, w: 10, h: 10 } } }, source, started), false, 'another artboard');
  });
});

describe('a starter in a design system', () => {
  const style = {
    key: 'acme',
    title: 'Acme',
    themes: [
      {
        id: 'light',
        name: 'Light',
        dark: false,
        colors: [
          { name: 'Paper', value: '#fbf7f0', role: 'background', rank: 0 },
          { name: 'Ink', value: '#1d2a3a', role: 'text', rank: 0 },
          { name: 'Grey', value: '#5d6670', role: 'muted', rank: 0 },
          { name: 'Brand', value: '#0b6e4f', role: 'accent', rank: 0 },
          { name: 'Pale', value: '#d8f3e6', role: 'on-accent', rank: 1 },
          { name: 'Too pale', value: '#0f7353', role: 'on-accent', rank: 0 },
        ],
      },
    ],
    styles: [],
    headings: [{ name: 'Heading', fontSize: 48, lineHeight: 1.1, fontWeight: 700, letterSpacing: 0, italic: false }],
    ladder: {},
    families: { heading: { name: 'Fraunces', stack: 'Fraunces, serif' }, body: { name: 'Inter', stack: 'Inter, sans-serif' } },
  } as unknown as LookStyle;

  it('takes the first theme, the heading weight and both faces; words on the accent must read there', () => {
    const paint = systemPaint(style)!;
    assert.deepEqual(paint, {
      ground: '#fbf7f0',
      ink: '#1d2a3a',
      muted: '#5d6670',
      accent: '#0b6e4f',
      onAccent: '#d8f3e6',
      headingFace: 'Fraunces, serif',
      headingWeight: 700,
      face: 'Inter, sans-serif',
    });
    assert.equal(systemPaint(null), null);
  });

  it('draws the page in it, and the plain starter stays as it was', () => {
    const painted = starterContent(desktop, systemPaint(style)!);
    assert.match(painted, /background-color: #fbf7f0;/);
    const heading = /<h1 style="([^"]*)">/.exec(painted)?.[1] ?? '';
    for (const want of ['font-family: Fraunces, serif;', 'font-weight: 700;', 'color: #1d2a3a;']) assert.ok(heading.includes(want), `${want} in ${heading}`);
    assert.match(painted, /background-color: #0b6e4f; color: #d8f3e6;/);
    assert.equal(starterContent(desktop), starterContent(desktop, PLAIN_PAINT));
    assert.doesNotMatch(starterContent(desktop), /background-color: #fff/);
  });
});
