#!/usr/bin/env node
// node test-artifacts/design-system/tidepool.gen.mjs
// A small field guide with two themes, static previews and editable brand notes.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.join(import.meta.dirname, 'tidepool');
const cli = path.resolve(import.meta.dirname, '../../artifact-types/design-system/scripts/cli.mjs');
if (!existsSync(cli)) throw new Error('Build the editors with npm run build first.');
const project = path.join(root, 'project');
rmSync(project, { recursive: true, force: true });
const write = (name, content) => {
  const file = path.join(project, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, (typeof content === 'string' ? content.trim() : JSON.stringify(content, null, 2)) + '\n');
};

const title = 'Tidepool';
const colors = [
  ['paper', '#f7f3e7', '#122f34', 'Background of a field note.'],
  ['card', '#fffdf5', '#203e43', 'Specimen cards on paper.'],
  ['ink', '#123c41', '#fff8e8', 'Names, captions and tide times.'],
  ['sea', '#00665c', '#85dec0', 'Primary action and links on paper.'],
  ['foam', '#bceaca', '#295f54', 'Habitat tags and map keys.'],
  ['sun', '#ffc557', '#ffc557', 'The daylight disc in illustrations.'],
  ['coral', '#f6704c', '#fd8465', 'Starfish and specimen marks.'],
  ['action', '{sea}', '{sea}', 'Use for the single action on each card.'],
  ['on-action', '{card}', '{paper}', 'Text on the action button.'],
];
const scale = (prefix, rows) => rows.map(([step, px, usage]) => ({ name: prefix + '-' + step, value: px + 'px', usage }));
write('tokens.json', {
  name: title, version: 1,
  color: {
    themes: [{ id: 'light', name: 'Day' }, { id: 'dark', name: 'Dusk' }],
    tokens: colors.map(([name, light, dark, usage]) => ({ name, value: { light, dark }, usage })),
  },
  type: {
    fonts: [], families: { book: 'Georgia, serif', label: 'Arial, sans-serif' },
    groups: [
      { name: 'Guide', family: 'book', styles: [
        { name: 'species', fontSize: '30px', lineHeight: '36px', fontWeight: 400, letterSpacing: '-0.6px', sample: 'Ochre sea star', usage: 'Common names.' },
        { name: 'scientific', fontSize: '17px', lineHeight: '24px', fontStyle: 'italic', sample: 'Pisaster ochraceus', usage: 'Scientific names directly below.' },
      ] },
      { name: 'Field notes', family: 'label', styles: [
        { name: 'body', fontSize: '16px', lineHeight: '24px', sample: 'Look under the ledge.', usage: 'Short observations.' },
        { name: 'tag', fontSize: '12px', lineHeight: '16px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '1.4px', sample: 'Lower shore', usage: 'Habitat, location and season.' },
      ] },
    ],
  },
  spacing: { tokens: scale('space', [[1, 4, 'Between names.'], [2, 8, 'Inside a tag.'], [3, 12, 'Button padding.'], [4, 16, 'Between specimens.'], [6, 24, 'Inside a card.']]) },
  radius: { tokens: scale('radius', [['small', 8, 'Buttons.'], ['card', 20, 'Specimen cards.']]) },
  shadow: { tokens: [{
    name: 'lift', usage: 'One raised observation card.',
    value: { light: '0 2px 3px #123c4114, 0 8px 16px #123c411a', dark: '0 2px 4px #00000026, 0 8px 18px #00000040' },
  }] },
  motion: { note: 'Stay still when reduced motion is on.', tokens: [{ name: 'wave-time', value: '4s', usage: 'One gentle wave.' }] },
});

write('README.md', `
# Tidepool field notes

Tidepool is a pocket guide to the rocky shore. Give the reader one thing to look for before naming the species.

## The first observation

**Start with a shape.** A five-pointed outline is easier to spot than a Latin name. Put the common name above *Pisaster ochraceus* and use the same order in the [field key](field-key.md).

### Color in the field

Day pages use \`paper\` (#f7f3e7) and \`ink\` (#123c41). The \`action\` color follows \`sea\`. Switch to Dusk when the sky turns violet.

| Mark | Meaning |
| --- | --- |
| Coral star | Specimen |
| Mint circle | Habitat |
| Yellow disc | Daylight |

## The second observation

Give the next clue its own line. Leave 16px (\`space-4\`) between specimens and 24px (\`space-6\`) inside the card.

- Ask where the animal was found.
- Describe one detail the reader can check.
- Keep a link to the [shoreline notes](https://example.org/shoreline).

> The tide is low. Look for a violet star under the ledge.
`);
write('field-key.md', `
# A key to the shore

## Where the water settles

Look for a **violet star** where the waves run back. The color of the tube feet distinguishes this observation from the last one.

## Between the pools

1. Pick a sheltered ledge.
2. Notice how the sand changes near the pool.
3. Record the time beside the observation.

### Label order

Put the habitat first, then the common name and the scientific name. Keep the collection number in the margin.
`);

const star = (fill, dot) => `<path fill="${fill}" d="M0-95C15-96 17-45 32-33S91-42 96-26C102-10 50 2 46 16S73 72 58 82C45 90 18 51 0 51S-47 91-60 80C-72 69-40 34-45 15S-101-13-96-28C-91-44-46-24-31-34S-15-94 0-95Z"/>
  <g fill="${dot}">${Array.from({ length: 5 }, (_, i) => `<g transform="rotate(${i * 72})">
    <circle cy="-62" r="3"/><circle cx="-4" cy="-43" r="4.5"/><circle cx="6" cy="-29" r="3"/>
    <circle cy="-15" r="4"/><circle cx="-15" cy="-26" r="2.5"/>
  </g>`).join('')}</g>`;
const shell = (fill, line) => `<path d="M-15 72Q0 80 15 72L89-27Q95-50 72-48Q74-70 47-65Q39-88 16-75Q1-92-18-75Q-41-86-49-65Q-76-68-74-47Q-99-43-87-21Z" fill="${fill}"/>
  <path stroke="${line}" stroke-width="4" fill="none" d="M-12 62L-74-47M-6 62L-49-65M-2 62L-18-75M2 62L16-75M6 62L47-65M12 62L72-48"/>`;
const waves = `<path d="M-30 10q24-28 48 0t48 0t48 0t48 0t48 0t48 0t48 0t48 0t48 0" fill="none" stroke-width="9" stroke="currentColor"/>`;
const icon = (name, art) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" role="img" aria-label="${name}">
  <g transform="translate(120 120)">${art}</g>
</svg>`;
const artwork = {
  'Marks/sea-star.svg': icon('Coral sea star', star('#f6704c', '#fff5d7')),
  'Marks/scallop.svg': icon('Scallop', shell('#00665c', '#bceaca')),
  'Marks/tide.svg': icon('Rising tide', `<circle r="100" fill="#bceaca"/><circle cy="-29" r="39" fill="#ffc557"/>
    <g color="#00665c" transform="translate(-71 5) scale(.49)">
      <animateTransform attributeName="transform" additive="sum" type="translate" values="-24 0;0 0;-24 0" dur="4s" repeatCount="indefinite"/>
      ${waves}<g transform="translate(0 44)">${waves}</g>
    </g>`),
  'Badges/daylight.svg': icon('Daylight', '<circle r="92" fill="#ffc557"/><circle r="76" stroke="#fffdf5" fill="none" stroke-width="4"/>'),
};
for (const [name, svg] of Object.entries(artwork)) write('assets/' + name, svg);
write('assets/Marks/README.md', 'Use one specimen mark per card. Keep the tide symbol for changes of season.');

function component(name, group, height, css, body) {
  write('components/' + name + '/preview.html', `<!-- @dsCard group="${group}" height=${height} -->
<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><title>${name}</title>
<style>
* { box-sizing: border-box }
body { margin: 0; background: var(--paper); color: var(--ink) }
${css}
</style>
</head>
<body>${body}</body>
</html>`);
}

component('Cover', 'Guide', 300, `
body { width: 960px; height: 300px; display: flex; align-items: center; padding-left: 48px; overflow: hidden }
h1 { font: 106px/1 Georgia, serif; letter-spacing: -6px; margin: 15px 0 24px -4px }
header { width: 432px; flex-shrink: 0 }
header div { display: flex; align-items: center; gap: 12px }
header div:before { content: ''; display: inline-block; background: var(--coral); border-radius: 50%; width: 12px; height: 12px }`, `
<header><div class="tag">FIELD GUIDE &nbsp; / &nbsp; NO. 04</div><h1>Tidepool</h1>
<span class="body">A pocket guide to the rocky shore.</span></header>
<svg width="480" height="300" viewBox="0 0 480 300" aria-label="Sea star, scallop and waves" role="img">
  <rect width="300" height="300" fill="var(--sea)"/>
  <circle cx="150" cy="150" r="137" fill="var(--foam)"/>
  <g transform="translate(150 151) rotate(12) scale(1.22)">${star('var(--coral)', '#fff5d7')}</g>
  <rect x="300" width="180" height="180" fill="var(--sun)"/>
  <g transform="translate(390 92) scale(.75)">${shell('#123c41', 'var(--sun)')}</g>
  <rect x="300" y="180" width="180" height="120" fill="var(--coral)"/>
  <svg x="300" y="180" width="180" height="120" color="#123c41">
    ${[8, 35, 62, 89].map((y) => `<g transform="translate(0 ${y})">${waves}</g>`).join('')}
  </svg>
</svg>`);
component('Specimen', 'Records', 226, `
body { padding: var(--space-6) }
article { display: flex; align-items: center; gap: var(--space-4); max-width: 520px; min-height: 168px; margin: auto; background: var(--card); padding: var(--space-6); border-radius: var(--radius-card); box-shadow: var(--lift) }
svg { width: 112px; flex: none }
h2 { margin: var(--space-2) 0 var(--space-1) }
small { color: var(--sea) }
@media (max-width: 405px) { body { padding: 10px } article { padding: 12px; gap: 8px } svg { width: 52px } h2.species { font-size: 22px; line-height: 1.2 } }`, `
<article>
<svg viewBox="-110 -110 220 220" aria-hidden="true">${star('var(--coral)', '#fff5d7')}</svg>
<div><small class="tag">Lower shore</small><h2 class="species">Ochre sea star</h2><i class="scientific">Pisaster ochraceus</i></div>
</article>`);
write('components/Specimen/README.md', `
# Specimen

Pair a field mark with the name readers will look up. The habitat comes first.

Use \`space-6\` (24px) around the card contents. Keep \`radius-card\` at 20px for an illustration that bleeds to the edge.
`);
component('RecordButton', 'Actions', 110, `
body { padding: var(--space-6) }
button { background: var(--action); color: var(--on-action); border: 0; border-radius: var(--radius-small); padding: var(--space-3) var(--space-6); cursor: pointer }
button:focus-visible { outline: 2px solid var(--ink); outline-offset: 4px }`, '<button class="body" type="button">Record a sighting</button>');
write('components/RecordButton/README.md', 'Use one short action per observation. The label states what gets recorded.');

const groups = ['Marks', 'Badges'];
const at = '2026-12-12T09:00:00Z';
write('design-system.json', {
  v: 3, layout: 'files', createdOnFiles: { v: 1, at }, title, namespace: 'Tidepool', libraries: [],
  sections: {}, groups, assetGroups: Object.fromEntries(groups.map((name) => [name, {
    name, tile: 's', order: Object.keys(artwork).filter((file) => file.startsWith(name + '/')).map((file) => file.split('/')[1]), files: {},
  }])), blobs: {}, docs: { readme: 'project/README.md', sections: [] },
  lastChange: { by: 'Tidepool', at, via: 'Field guide' },
});
for (const action of ['generate', 'check']) execFileSync(process.execPath, [cli, action, root], { stdio: 'inherit' });
