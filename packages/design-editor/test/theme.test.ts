import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { readSystemLooks } from '../src/lib/theme/system.ts';
import { tokenColor } from '../src/lib/theme/css-color.ts';
import { MIXED, isRead, planChange, readArtboard, themeState, writeChange, writePlanned } from '../src/lib/theme/apply.ts';
import { keepsStatus } from '../src/lib/theme/plan.ts';
import { rowLabel, rowTitle } from '../src/lib/theme/rows.ts';
import type { Reading } from '../src/lib/theme/board.ts';

const both = (light: string, dark: string) => ({ light, dark });
const HARBOR = {
  color: {
    themes: [
      { id: 'light', name: 'Light' },
      { id: 'dark', name: 'Dark' },
    ],
    tokens: [
      { name: 'paper', value: both('#ffffff', '#101418'), usage: 'Page background' },
      { name: 'panel', value: both('#f3f4f6', '#1b2129') },
      { name: 'ink', value: both('#111111', '#f4f4f4') },
      { name: 'ink-muted', value: both('#6b7280', '#9aa4b2') },
      { name: 'line', value: both('#e5e7eb', '#2a313b') },
      { name: 'brand', value: both('#2255cc', '#7aa2ff') },
      { name: 'success', value: both('#16a34a', '#3fb950') },
      { name: 'success-soft', value: both('#dcfce7', '#0f2d1a') },
    ],
  },
  type: {
    families: { sans: 'Inter, system-ui, sans-serif' },
    groups: [{ name: 'Text', family: 'sans', styles: [{ name: 'body', fontSize: '16px', lineHeight: '24px', fontWeight: 400 }, { name: 'title', fontSize: '32px', lineHeight: '40px', fontWeight: 600 }] }],
  },
};
const looks = readSystemLooks([{ namespace: 'harbor', title: 'Harbor – Design System', text: JSON.stringify(HARBOR) }]);

const board = (template: string, props = '{}') =>
  `<!doctype html>\n<html><head><meta charset="utf-8"></head><body>\n<x-dc>\n${template}\n</x-dc>\n<script type="text/x-dc" data-dc-script data-props='${props}'>\nclass Component extends DCLogic {}\n</script>\n</body></html>\n`;
const markup = (source: string) => source.slice(source.indexOf('<x-dc>'), source.indexOf('</x-dc>'));
const read = (source: string): Reading => {
  const reading = readArtboard(source, looks);
  assert.ok(isRead(reading));
  return reading;
};

/** Harbor's light colors, by hand. */
const LIGHT = board(
  '<div style="background: #ffffff; color: #111111; padding: 24px; font-family: Inter, sans-serif"><p style="color: #6b7280">Muted words</p><a style="color: #2255cc">Link</a><div style="border: 1px solid #e5e7eb; background: #f3f4f6">Panel</div><span style="background: #dcfce7; color: #16a34a">Saved</span></div>',
);
/** Colors of its own (and the browser's serif). */
const OWN = board('<div style="background: #fafaf9; color: #292524; padding: 24px"><p>Words here</p><a style="color: #b45309">Link</a><p style="color: #78716c">quiet</p></div>');

describe('design systems as looks', () => {
  it('reads each theme’s colors by role, status colors by meaning and part', () => {
    assert.equal(looks.length, 1);
    const [look] = looks;
    assert.equal(look!.title, 'Harbor');
    const [light, dark] = look!.style.themes;
    assert.equal(light!.dark, false);
    assert.equal(dark!.dark, true);
    const roles = Object.fromEntries(light!.colors.map((color) => [color.name, color.status ? `${color.role}/${color.status.meaning}-${color.status.part}` : color.role]));
    assert.deepEqual(roles, {
      paper: 'background',
      panel: 'surface',
      ink: 'text',
      'ink-muted': 'muted',
      line: 'border',
      brand: 'accent',
      success: 'status/good-base',
      'success-soft': 'status/good-soft',
    });
    assert.equal(look!.style.families.body?.name, 'Inter');
  });

  it('skips a system that can’t be read, has no colors, or takes a reserved name', () => {
    const found = readSystemLooks([
      { namespace: 'original', title: 'Taken', text: JSON.stringify(HARBOR) },
      { namespace: 'broken', title: 'Broken', text: '{' },
      { namespace: 'bare', title: 'Bare', text: '{}' },
    ]);
    assert.deepEqual(found, []);
  });

  it('reads CSS colors as hex', () => {
    assert.equal(tokenColor('#abc'), '#aabbcc');
    assert.equal(tokenColor('#ffffffff'), '#ffffff');
    assert.equal(tokenColor('rgb(255 0 0 / 50%)'), '#ff000080');
    assert.equal(tokenColor('rgba(0, 128, 255, 1)'), '#0080ff');
    assert.equal(tokenColor('hsl(120, 100%, 25%)'), '#008000');
    assert.equal(tokenColor('oklch(62.8% 0.2577 29.23)'), '#ff0000');
    assert.equal(tokenColor('var(--x)'), undefined);
  });
});

describe('the Theme tab', () => {
  it('reads an artboard in a system’s colors as that look, with a row per role named by token', () => {
    const state = themeState([{ file: 'a', reading: read(LIGHT) }], looks);
    assert.equal(state.look, 'harbor');
    assert.equal(state.theme, 'light');
    assert.deepEqual(
      state.rows.map((row) => [rowLabel(row), row.value, row.token]),
      [
        ['Background', '#ffffff', 'paper'],
        ['Surface', '#f3f4f6', 'panel'],
        ['Text', '#111111', 'ink'],
        ['Muted text', '#6b7280', 'ink-muted'],
        ['Lines', '#e5e7eb', 'line'],
        ['Accent', '#2255cc', 'brand'],
        ['Success', '#16a34a', 'success'],
        ['Success tint', '#dcfce7', 'success-soft'],
      ],
    );
  });

  it('picks another theme: every role takes its color, the look is remembered, and picking back restores it', () => {
    const dark = writeChange(LIGHT, { kind: 'look', look: 'harbor', theme: 'dark' }, looks, false);
    assert.ok(dark);
    assert.match(dark, /background: #101418; color: #f4f4f4/);
    assert.match(dark, /<p style="color: #9aa4b2">/);
    assert.match(dark, /border: 1px solid #2a313b; background: #1b2129/);
    assert.match(dark, /background: #0f2d1a; color: #3fb950/);
    assert.match(dark, /<!--dc-theme \[\{"look":"harbor\/dark"/);
    assert.equal(themeState([{ file: 'a', reading: read(dark) }], looks).theme, 'dark');
    const back = writeChange(dark, { kind: 'look', look: 'harbor', theme: 'light' }, looks, false);
    assert.ok(back);
    assert.equal(markup(back).split('\n<!--dc-theme')[0], markup(LIGHT).trimEnd());
  });

  it('gives an artboard with colors of its own a look, and takes it back to its original colors', () => {
    assert.equal(themeState([{ file: 'a', reading: read(OWN) }], looks).look, 'original');
    const dark = writeChange(OWN, { kind: 'look', look: 'harbor', theme: 'dark' }, looks, false);
    assert.ok(dark);
    const state = themeState([{ file: 'a', reading: read(dark) }], looks);
    assert.equal(state.look, 'harbor');
    assert.equal(state.hasOriginal, true);
    const original = writeChange(dark, { kind: 'look', look: 'original' }, looks, false);
    assert.ok(original);
    assert.match(original, /background: #fafaf9; color: #292524/);
    assert.match(original, /<a style="color: #b45309[;"]/);
    assert.match(original, /<p style="color: #78716c[;"]/);
    assert.equal(writeChange(LIGHT, { kind: 'look', look: 'original' }, looks, false), null, 'nothing to go back to');
  });

  it('reads an artboard that leaves out </x-dc>, and a new look writes </x-dc> back', () => {
    const unclosed = LIGHT.replace('</x-dc>\n', '');
    assert.ok(isRead(readArtboard(unclosed, looks)));
    const dark = writeChange(unclosed, { kind: 'look', look: 'harbor', theme: 'dark' }, looks, false);
    assert.ok(dark);
    assert.equal(dark, writeChange(LIGHT, { kind: 'look', look: 'harbor', theme: 'dark' }, looks, false));
    assert.equal(dark.match(/<\/x-dc>/g)?.length, 1);
  });

  it('recolors every use of one row', () => {
    const edited = writeChange(OWN, { kind: 'color', row: 'text #292524', hex: '#000000' }, looks, false);
    assert.ok(edited);
    assert.match(edited, /background: #fafaf9; color: #000000/);
    assert.doesNotMatch(markup(edited), /#292524/);
    assert.match(edited, /<a style="color: #b45309[;"]/, 'other rows stay');
    assert.equal(writeChange(OWN, { kind: 'color', row: 'text #123456', hex: '#000000' }, looks, false), null, 'no such row');
  });

  it('leaves an artboard as it is when text colored in Tweaks would become hard to read', () => {
    const source = board(
      '<div style="background: #ffffff; color: #111111; padding: 24px"><p style="color: {{note}}">Words colored in tweaks</p><a style="color: #2255cc">Link</a></div>',
      '{"note":{"editor":"color","default":"#333333"}}',
    );
    const reading = read(source);
    const plan = planChange(reading, { kind: 'look', look: 'harbor', theme: 'dark' }, looks);
    assert.ok(plan);
    assert.equal(writePlanned(reading, plan, looks, false).unreadable, 1);
    assert.equal(writeChange(source, { kind: 'look', look: 'harbor', theme: 'dark' }, looks, false), null);
  });

  it('keeps status colors when another artboard’s change keeps its own', () => {
    const plan = planChange(read(LIGHT), { kind: 'look', look: 'harbor', theme: 'dark' }, looks);
    assert.ok(plan);
    assert.equal(keepsStatus([plan]), false);
    const held = writeChange(LIGHT, { kind: 'look', look: 'harbor', theme: 'dark' }, looks, true);
    assert.ok(held);
    assert.match(held, /background: #101418; color: #f4f4f4/);
    assert.match(held, /background: #dcfce7; color: #16a34a/);
  });

  it('lists the colors of a dark band on a light page as contrast areas', () => {
    const source = board(
      '<div style="background: #ffffff; color: #111111; padding: 24px"><p>Words on the page</p><a style="color: #2255cc">Link</a><section style="background: #111111; color: #ffffff; padding: 16px"><p>Words in a band</p><a style="color: #7aa2ff">Band link</a></section></div>',
    );
    const rows = themeState([{ file: 'a', reading: read(source) }], looks).rows;
    assert.deepEqual(
      rows.map((row) => [rowLabel(row), rowTitle(row), row.value]),
      [
        ['Background', 'Background', '#ffffff'],
        ['Text', 'Text', '#111111'],
        ['Accent', 'Accent', '#2255cc'],
        ['Background', 'Contrast areas, background', '#111111'],
        ['Text', 'Contrast areas, text', '#ffffff'],
        ['Accent', 'Contrast areas, accent', '#7aa2ff'],
      ],
    );
  });

  it('reads artboards in different themes or looks as mixed', () => {
    const dark = writeChange(LIGHT, { kind: 'look', look: 'harbor', theme: 'dark' }, looks, false)!;
    const themes = themeState(
      [
        { file: 'a', reading: read(dark) },
        { file: 'b', reading: read(LIGHT) },
      ],
      looks,
    );
    assert.deepEqual([themes.look, themes.theme], ['harbor', MIXED]);
    const kinds = themeState(
      [
        { file: 'a', reading: read(dark) },
        { file: 'b', reading: read(OWN) },
      ],
      looks,
    );
    assert.equal(kinds.look, MIXED);
  });

  it('counts artboards it could not read apart from the ones it read', () => {
    const state = themeState(
      [
        { file: 'a', reading: read(LIGHT) },
        { file: 'b', reading: 'large' },
        { file: 'c', reading: 'colors' },
        { file: 'd', reading: undefined },
      ],
      looks,
    );
    assert.deepEqual([state.boards, state.unread, state.colorful], [3, 1, 1]);
    assert.equal(readArtboard('<p>not an artboard</p>', looks), undefined);
  });
});
