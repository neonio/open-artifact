#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const cli = resolve(import.meta.dirname, '../../artifact-types/docs/scripts/cli.mjs');
const destination = join(import.meta.dirname, 'review');
const scratch = mkdtempSync(join(tmpdir(), 'doc-review-'));
const root = join(scratch, 'report');
const run = (verb, ...words) => execFileSync(process.execPath, [cli, verb, root, ...words], {
  encoding: 'utf8',
  env: { ...process.env, OPEN_ARTIFACTS_TYPE_SERVER_HOME: join(scratch, 'home'), OPEN_ARTIFACTS_USER: 'Editor' },
});

const chart = {
  definition: {
    kind: 'chart', title: 'Friday trips doubled Monday’s count', source: 'trips',
    axes: { x: [{ type: 'band', column: 'day' }], y: [{ title: 'Trips' }] },
    marks: [{ type: 'bar', y: 'rides' }],
  },
  sources: { trips: { kind: 'data', data: [
    { day: 'Mon', rides: 40 }, { day: 'Tue', rides: 56 }, { day: 'Wed', rides: 48 },
    { day: 'Thu', rides: 62 }, { day: 'Fri', rides: 80 },
  ] } },
};
const flow = { svg: [
  '<svg viewBox="0 0 700 100" role="img" aria-label="Reserve, unlock and ride">',
  ...['Reserve', 'Unlock', 'Ride'].map((word, i) =>
    `<g data-anchor="stage-${i}"><rect x="${20 + i * 240}" y="18" width="180" height="64" rx="10" fill="#edf4fc"/>` +
    `<text data-text-id="step-${i}" x="${110 + i * 240}" y="56" font-size="18" fill="#163357" text-anchor="middle">${word}</text></g>`),
  '<path d="M200 50H260M250 42L260 50L250 58M440 50H500M490 42L500 50L490 58" fill="none" stroke="#335682" stroke-width="2"/>',
  '</svg>',
].join('') };
const widget = (name, visual) => ({ $lid: name, verb: 'create', object: 'node', engine: 'widget', payload: { parent: { object: 'file', id: '$lid:f' }, visual } });
const embed = (name, caption) => ({ type: 'embed', ref: 'node/$lid:' + name, caption });
const birth = {
  name: 'Bike library pilot',
  batch: [widget('rides', chart), widget('flow', flow)],
  doc: {
    markdown: [
      '# Bike library pilot', 'Keep two extra bikes at the station on Friday.[^1]', '## First week',
      '<?oa block rides?>', '<details><summary>How we counted</summary>\n\nEach checkout counts once.\n\n</details>',
      '## Borrowing a bike', '<?oa block flow?>', 'Review the return policy before opening.',
      '[^1]: The pilot used a single station.',
    ].join('\n\n'),
    blocks: { rides: embed('rides', 'Sample checkout log · five weekdays'), flow: embed('flow', 'Borrowing a bike in three steps') },
  },
};
try {
  const { f } = JSON.parse(run('create', JSON.stringify(birth))).lids;
  const edit = { op: 'replace', target: { kind: 'find', text: 'two extra bikes' }, source: { text: 'three extra bikes' } };
  run('update', JSON.stringify({ tab: f, suggest: true, ops: [edit] }));
  process.stdout.write(run('check'));
  rmSync(join(destination, 'doc'), { recursive: true, force: true });
  cpSync(join(root, 'doc'), join(destination, 'doc'), { recursive: true, filter: name => basename(name) !== 'history' });
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
